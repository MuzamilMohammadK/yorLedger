// Bill PDF, generated on the device (no server). Standard PDF fonts have no
// rupee glyph, so amounts print as "Rs." to stay readable everywhere.
import QRCode from 'qrcode';
import {
  buildDetailedReturnRows,
  computeHeaderGeometry,
  computeInvoiceBalanceLine,
  computeInvoiceStatusStamp,
  computeSignatureBox,
  computeWatermarkLayout,
  getBankDetailsBoxGeometry,
  getInvoiceTitle,
  getMoneySectionHeading,
  getReturnsSectionHeading,
  shouldShowBankDetailsOnBill,
  type InvoiceSettings,
  type Party,
  type Shop,
  type Transaction
} from '@yorbalance/shared';
import { cache } from './data/cache';
import { isAndroidApp, shareFile, ShareFileOutcome } from './platform';
import { billMessage, openWhatsApp } from './whatsapp';
import { openPdf, type PdfFallbackState } from './openPdf';
import { api, getPublicAppOrigin } from './api';
import { formatDate } from '../i18n';

function money(paise: number): string {
  const neg = paise < 0;
  const s = (Math.abs(paise) / 100).toFixed(2);
  const [w, f] = s.split('.');
  // Indian grouping: 12,34,567.00
  const last3 = w.slice(-3);
  const rest = w.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return `${neg ? '-' : ''}Rs. ${rest ? `${rest},${last3}` : last3}.${f}`;
}

const INVOICE_DATE_FORMATS = ['DD/MM/YYYY', 'DD-MMM-YYYY', 'YYYY-MM-DD'] as const;

type Inv = InvoiceSettings | undefined;

interface LoadedImage {
  dataUrl: string;
  width: number;
  height: number;
}

async function loadImageFromSrc(src: string | null | undefined, label: string): Promise<{ img: LoadedImage | null; warning?: string }> {
  if (!src) return { img: null };
  try {
    const loaded = await new Promise<LoadedImage>((resolve, reject) => {
      const im = new Image();
      if (!src.startsWith('data:')) im.crossOrigin = 'anonymous';
      im.onload = () => {
        const w = im.naturalWidth || im.width || 200;
        const h = im.naturalHeight || im.height || 200;
        if (src.startsWith('data:image/png') || src.startsWith('data:image/jpeg')) {
          resolve({ dataUrl: src, width: w, height: h });
          return;
        }
        try {
          const maxDim = 600;
          const scale = Math.min(1, maxDim / Math.max(w, h));
          const cw = Math.max(1, Math.round(w * scale));
          const ch = Math.max(1, Math.round(h * scale));
          const canvas = document.createElement('canvas');
          canvas.width = cw;
          canvas.height = ch;
          const ctx = canvas.getContext('2d');
          ctx?.drawImage(im, 0, 0, cw, ch);
          resolve({ dataUrl: canvas.toDataURL('image/png'), width: cw, height: ch });
        } catch {
          resolve({ dataUrl: src, width: w, height: h });
        }
      };
      im.onerror = () => reject(new Error(`${label} failed to load`));
      im.src = src;
    });
    return { img: loaded };
  } catch {
    return { img: null, warning: `${label} could not be loaded; PDF generated without it.` };
  }
}

async function generateQrDataUrl(url: string): Promise<string | null> {
  try {
    return await QRCode.toDataURL(url, { width: 220, margin: 1, errorCorrectionLevel: 'M' });
  } catch {
    return null;
  }
}

function paintWatermarkOnPage(doc: any, wm: LoadedImage | null, inv: Inv) {
  if (!wm || !inv?.watermark_enabled) return;
  const layout = computeWatermarkLayout({
    imgWidth: wm.width,
    imgHeight: wm.height,
    size: inv.watermark_size ?? 'MEDIUM',
    position: inv.watermark_position ?? 'CENTER',
    opacity: inv.watermark_opacity ?? 0.1
  });
  try {
    doc.saveGraphicsState();
    if (typeof doc.GState === 'function') {
      doc.setGState(new doc.GState({ opacity: layout.opacity }));
    }
    doc.addImage(wm.dataUrl, 'PNG', layout.x, layout.y, layout.width, layout.height, undefined, 'FAST', layout.angle);
    doc.restoreGraphicsState();
  } catch {
    try { doc.restoreGraphicsState(); } catch { /* ignore */ }
  }
}

export interface BuildPdfOptions {
  invoiceSettings?: InvoiceSettings;
  party?: Party | null;
  qrUrl?: string | null;
  onWarning?: (msg: string) => void;
}

export async function buildBillPdf(
  shop: Shop,
  bill: Transaction,
  onWarning?: (msg: string) => void,
  options?: BuildPdfOptions
): Promise<Blob> {
  return buildBillsPdf(shop, [bill], onWarning, options);
}

/** §14.7 one, many or all bills in a single PDF (one or more pages per bill). */
export async function buildBillsPdf(
  shop: Shop,
  bills: Transaction[],
  onWarning?: (msg: string) => void,
  options?: BuildPdfOptions
): Promise<Blob> {
  const { jsPDF } = await import('jspdf');
  const inv = options?.invoiceSettings ?? (await api.getShopSettings(true).catch(() => null))?.invoice_settings;
  const [{ img: wm, warning: wmWarn }, { img: sigImg, warning: sigWarn }] = await Promise.all([
    inv?.watermark_enabled ? loadImageFromSrc(inv.watermark_data_url || inv.watermark_url, 'Watermark logo') : Promise.resolve({ img: null as LoadedImage | null, warning: undefined as string | undefined }),
    inv?.signature_enabled ? loadImageFromSrc(inv.signature_data_url || inv.signature_url, 'Signature image') : Promise.resolve({ img: null as LoadedImage | null, warning: undefined as string | undefined })
  ]);
  const warn = wmWarn || sigWarn;
  if (warn) {
    console.warn(warn);
    (options?.onWarning ?? onWarning)?.(warn);
  }

  const qrEnabled = inv?.qr_enabled ?? true;
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const billPageRanges: Array<{ start: number; end: number }> = [];

  for (let i = 0; i < bills.length; i++) {
    const b = bills[i];
    if (i > 0) doc.addPage();
    const startPage = doc.getNumberOfPages();
    let qrDataUrl: string | null = null;
    if (qrEnabled) {
      let targetUrl = options?.qrUrl ?? null;
      if (!targetUrl && b.id && !b.id.startsWith('sample-')) {
        try {
          targetUrl = await api.ensureInvoiceLink(b.id);
        } catch {
          targetUrl = `${getPublicAppOrigin()}/i/${encodeURIComponent(b.id)}`;
        }
      }
      if (targetUrl) {
        qrDataUrl = await generateQrDataUrl(targetUrl);
      }
    }
    drawBill(doc, shop, b, inv, wm, sigImg, qrDataUrl, options?.party);
    const endPage = doc.getNumberOfPages();
    billPageRanges.push({ start: startPage, end: endPage });
  }

  // Stamp "Page x of y" on every page (per-bill page numbering)
  for (const range of billPageRanges) {
    const total = range.end - range.start + 1;
    for (let p = range.start; p <= range.end; p++) {
      doc.setPage(p);
      doc.setFont('helvetica', 'normal').setFontSize(8).setTextColor(120);
      doc.text(`Page ${p - range.start + 1} of ${total}`, 196, 290, { align: 'right' });
    }
  }

  return doc.output('blob');
}

function drawBill(
  doc: any,
  shop: Shop,
  bill: Transaction,
  inv: Inv,
  wm: LoadedImage | null = null,
  sigImg: LoadedImage | null = null,
  qrDataUrl: string | null = null,
  partyOverride?: Party | null
) {
  const PAGE_BOTTOM = 276;
  const addPageWithWatermark = () => {
    doc.addPage();
    paintWatermarkOnPage(doc, wm, inv);
    doc.setTextColor(0);
  };
  paintWatermarkOnPage(doc, wm, inv);
  doc.setTextColor(0);

  const fmt = INVOICE_DATE_FORMATS.includes(inv?.date_format as any)
    ? (inv!.date_format as typeof INVOICE_DATE_FORMATS[number])
    : 'DD/MM/YYYY';
  const dmy = (iso: string) => formatDate(iso, fmt);
  const showGstin = inv?.show_gstin ?? true;
  const invoiceNo = bill.invoice_number.includes(bill.invoice_prefix ?? '') && bill.invoice_prefix
    ? bill.invoice_number
    : `${bill.type === 'SALE' ? (bill.invoice_prefix ?? inv?.invoice_prefix ?? '') : (bill.invoice_prefix ?? '')}${bill.invoice_number}`;
  const hasLogo = Boolean(inv?.show_logo && inv.logo_data_url);
  const geom = computeHeaderGeometry({ hasLogo });
  const { L, R, titleX, titleY, contentStartY, logoSize, nameX } = geom;
  const hasQr = Boolean((inv?.qr_enabled ?? true) && qrDataUrl);
  const leftMaxWidth = hasQr ? Math.max(60, R - 62 - nameX) : geom.leftMaxWidth;
  const party = partyOverride ?? cache.rawParty(bill.party_id);

  // 1. Centered document title
  const hasGst = bill.cgst_paise + bill.sgst_paise + bill.igst_paise > 0 || (bill.items?.[0]?.gst_rate_bp ?? 0) > 0;
  const docTitle = getInvoiceTitle(bill.type, hasGst);
  doc.setFont('helvetica', 'bold').setFontSize(13).setTextColor(15, 23, 42);
  doc.text(docTitle, titleX, titleY, { align: 'center' });
  doc.setTextColor(0);

  // 2. Top-left shop block & Top-right QR + Invoice No / Date
  let y = contentStartY;
  if (hasLogo && inv?.logo_data_url) {
    try {
      doc.addImage(inv.logo_data_url, L, contentStartY - 4, logoSize, logoSize);
    } catch { /* ignore unreadable logo */ }
  }
  doc.setFont('helvetica', 'bold').setFontSize(14);
  const shopNameLines: string[] = doc.splitTextToSize(shop.name || '', leftMaxWidth);
  shopNameLines.forEach((line: string) => {
    doc.text(line, nameX, y);
    y += 5.5;
  });

  doc.setFont('helvetica', 'normal').setFontSize(9);
  doc.splitTextToSize(shop.address || '', leftMaxWidth).forEach((line: string) => {
    doc.text(line, nameX, y);
    y += 4.3;
  });
  doc.text(showGstin && shop.gstin ? `GSTIN: ${shop.gstin}   Ph: ${shop.phone}` : `Ph: ${shop.phone}`, nameX, y);

  let rightY = contentStartY;
  if (hasQr && qrDataUrl) {
    const qrSize = 22;
    const qrX = R - qrSize;
    const qrY = contentStartY - 3;
    try {
      doc.addImage(qrDataUrl, 'PNG', qrX, qrY, qrSize, qrSize);
    } catch { /* ignore QR failure */ }
    doc.setFont('helvetica', 'normal').setFontSize(6.8).setTextColor(90);
    doc.text('Scan to view invoice', qrX + qrSize / 2, qrY + qrSize + 2.8, { align: 'center' });
    doc.setTextColor(0);
    rightY = qrY + qrSize + 7.5;
  }
  doc.setFont('helvetica', 'bold').setFontSize(9);
  doc.text(`Invoice No: ${invoiceNo}`, R, rightY, { align: 'right' });
  doc.setFont('helvetica', 'normal').setFontSize(9);
  doc.text(`Date: ${dmy(bill.invoice_date)}`, R, rightY + 4.8, { align: 'right' });
  rightY += 9;

  y = Math.max(y + 5, hasLogo ? contentStartY + logoSize + 2 : contentStartY + 12, rightY + 2);
  doc.setDrawColor(180).line(L, y, R, y);
  y += 6;

  // 3. Bill To block
  doc.setFont('helvetica', 'bold').setFontSize(10).text(bill.type === 'SALE' ? 'Bill To' : bill.type === 'PURCHASE' ? 'Supplier' : 'Customer', L, y);
  doc.setFont('helvetica', 'normal').setFontSize(10);
  y += 5;
  doc.text(bill.party_name, L, y);
  y += 4.5;
  doc.setFontSize(9);
  if (party?.address) {
    doc.splitTextToSize(String(party.address), 120).forEach((line: string) => {
      doc.text(line, L, y);
      y += 4.5;
    });
  }
  const phone = (bill as any).customer_phone || (bill as any).party_phone || party?.phone;
  const contact = [showGstin && party?.gstin ? `GSTIN: ${party.gstin}` : '', phone ? `Ph: ${phone}` : ''].filter(Boolean).join('   ');
  if (contact) { doc.text(contact, L, y); y += 4.5; }
  y += 4;

  // Items table (#, Item, HSN/SAC, Qty, Rate, Amount) with repeating headers
  const cols = [L, L + 9, 98, 135, 166, R];
  const itemHead = () => {
    doc.setFillColor(238, 240, 250).rect(L, y - 4.5, R - L, 7, 'F');
    doc.setFont('helvetica', 'bold').setFontSize(9).setTextColor(0);
    doc.text('#', cols[0] + 1, y);
    doc.text('Item', cols[1], y);
    doc.text('HSN/SAC', cols[2], y);
    doc.text('Qty', cols[3], y, { align: 'right' });
    doc.text('Rate', cols[4], y, { align: 'right' });
    doc.text('Amount', cols[5] - 1, y, { align: 'right' });
    doc.setFont('helvetica', 'normal');
    y += 7;
  };
  itemHead();
  (bill.items ?? []).forEach((it, i) => {
    const itemMaxW = cols[2] - cols[1] - 3;
    const itemLines: string[] = doc.splitTextToSize(it.item_name, itemMaxW);
    if (y + itemLines.length * 4.5 > PAGE_BOTTOM - 16) {
      addPageWithWatermark();
      y = 20;
      itemHead();
    }
    doc.text(String(i + 1), cols[0] + 1, y);
    doc.text(itemLines, cols[1], y);
    doc.text(it.hsn_code || '-', cols[2], y);
    doc.text(String(it.quantity), cols[3], y, { align: 'right' });
    doc.text(money(it.rate_paise), cols[4], y, { align: 'right' });
    doc.text(money(it.amount_paise), cols[5] - 1, y, { align: 'right' });
    y += Math.max(1, itemLines.length) * 4.5 + 2;
  });
  doc.setDrawColor(180).line(L, y - 2, R, y - 2);
  y += 3;

  // Tax lines & Bill total
  const pct = ((bill.items?.[0]?.gst_rate_bp ?? 0) / 100).toString();
  const taxRows: [string, string, boolean?][] = [['Taxable value', money(bill.subtotal_paise)]];
  if (inv && !inv.show_tax_breakdown) {
    taxRows.push([`GST @ ${pct}%`, money(bill.cgst_paise + bill.sgst_paise + bill.igst_paise)]);
  } else if (bill.igst_paise > 0) {
    taxRows.push([`IGST @ ${pct}%`, money(bill.igst_paise)]);
  } else {
    taxRows.push([`CGST @ ${Number(pct) / 2}%`, money(bill.cgst_paise)], [`SGST @ ${Number(pct) / 2}%`, money(bill.sgst_paise)]);
  }
  taxRows.push(['Bill total', money(bill.grand_total_paise), true]);
  for (const [label, value, bold] of taxRows) {
    if (y > PAGE_BOTTOM - 6) { addPageWithWatermark(); y = 20; }
    doc.setFont('helvetica', bold ? 'bold' : 'normal').setFontSize(bold ? 10.5 : 9.5);
    doc.text(label, 148, y, { align: 'right' });
    doc.text(value, R - 1, y, { align: 'right' });
    y += bold ? 6.5 : 5.2;
  }

  // 4. Returns section (hidden when no returns or toggled off)
  const returnTotalPaise = bill.return_paise ?? 0;
  const returnsList = bill.returns ?? [];
  const showReturns = (inv?.show_returns_on_pdf ?? true) && (returnTotalPaise > 0 || returnsList.length > 0);
  if (showReturns) {
    const detailed = buildDetailedReturnRows({
      returns: returnsList.length > 0
        ? returnsList
        : [{ return_date: bill.invoice_date, amount_paise: returnTotalPaise }],
      billItems: (bill.items ?? []).map(it => ({
        item_name: it.item_name,
        hsn_code: it.hsn_code,
        rate_paise: it.rate_paise,
        gst_rate_bp: it.gst_rate_bp
      })),
      isInterState: bill.igst_paise > 0,
      defaultGstBp: bill.items?.[0]?.gst_rate_bp ?? 0,
      kind: bill.type,
      formatDateFn: dmy
    });

    y += 3;
    // Keep heading + reference + table header + first row together
    if (y + 26 > PAGE_BOTTOM) { addPageWithWatermark(); y = 20; }
    doc.setFont('helvetica', 'bold').setFontSize(9.5).setTextColor(15, 23, 42);
    doc.text(getReturnsSectionHeading(bill.type), L, y);
    y += 4.2;
    doc.setFont('helvetica', 'normal').setFontSize(8).setTextColor(71, 85, 105);
    doc.text(`Against invoice ${invoiceNo} dated ${dmy(bill.invoice_date)}`, L, y);
    y += 4.5;
    doc.setTextColor(0);

    // S.No | Return no. | Date | Item | HSN | Qty | Rate | Amount
    const rCols = [L, L + 9, L + 38, L + 57, L + 104, L + 122, L + 139, R];
    const retHead = () => {
      doc.setFillColor(254, 242, 242).rect(L, y - 4, R - L, 6.2, 'F');
      doc.setFont('helvetica', 'bold').setFontSize(7.6).setTextColor(60);
      doc.text('S.No', rCols[0] + 1, y);
      doc.text('Return no.', rCols[1], y);
      doc.text('Date', rCols[2], y);
      doc.text('Item', rCols[3], y);
      doc.text('HSN', rCols[4], y);
      doc.text('Qty', rCols[5] + 8, y, { align: 'right' });
      doc.text('Rate', rCols[6] + 18, y, { align: 'right' });
      doc.text('Amount', rCols[7] - 1, y, { align: 'right' });
      doc.setFont('helvetica', 'normal').setTextColor(0);
      y += 6;
    };
    retHead();

    detailed.rows.forEach(r => {
      const itemLines: string[] = doc.splitTextToSize(r.itemName, rCols[4] - rCols[3] - 3);
      const rowH = Math.max(1, itemLines.length) * 4 + 2;
      if (y + rowH > PAGE_BOTTOM - 16) {
        addPageWithWatermark();
        y = 20;
        retHead();
      }
      doc.setFontSize(7.8);
      doc.text(String(r.sno), rCols[0] + 1, y);
      doc.text(r.returnNo, rCols[1], y);
      doc.text(r.returnDate, rCols[2], y);
      doc.text(itemLines, rCols[3], y);
      doc.text(r.hsn, rCols[4], y);
      doc.text(String(r.qtyReturned), rCols[5] + 8, y, { align: 'right' });
      doc.text(money(r.ratePaise), rCols[6] + 18, y, { align: 'right' });
      doc.text(money(r.taxablePaise), rCols[7] - 1, y, { align: 'right' });
      y += rowH;
    });

    doc.setDrawColor(200).line(L, y - 1.2, R, y - 1.2);
    y += 3.5;

    const retTaxPct = ((bill.items?.[0]?.gst_rate_bp ?? 0) / 100).toString();
    const retSummaryRows: [string, string, boolean?][] = [['Taxable value', money(detailed.totalTaxable)]];
    if (bill.igst_paise > 0) {
      retSummaryRows.push([`IGST @ ${retTaxPct}%`, money(detailed.totalIgst)]);
    } else if (detailed.totalTax > 0 || Number(retTaxPct) > 0) {
      retSummaryRows.push(
        [`CGST @ ${Number(retTaxPct) / 2}%`, money(detailed.totalCgst)],
        [`SGST @ ${Number(retTaxPct) / 2}%`, money(detailed.totalSgst)]
      );
    }
    retSummaryRows.push(['Total returned', money(detailed.totalAmount), true]);
    for (const [label, value, bold] of retSummaryRows) {
      if (y > PAGE_BOTTOM - 6) { addPageWithWatermark(); y = 20; }
      doc.setFont('helvetica', bold ? 'bold' : 'normal').setFontSize(bold ? 9.2 : 8.5);
      doc.text(label, 148, y, { align: 'right' });
      doc.text(value, R - 1, y, { align: 'right' });
      y += bold ? 5.8 : 4.8;
    }
    y += 1.5;
  }

  // 5. Net bill value
  const netBillPaise = Math.max(0, bill.grand_total_paise - returnTotalPaise);
  if (y > PAGE_BOTTOM - 10) { addPageWithWatermark(); y = 20; }
  doc.setFont('helvetica', 'bold').setFontSize(10);
  doc.text('Net bill value', 148, y, { align: 'right' });
  doc.text(money(netBillPaise), R - 1, y, { align: 'right' });
  y += 6.5;

  // 6. MONEY RECEIVED / MONEY PAID table
  const payments = bill.payments ?? [];
  const showPayments = (inv?.show_payments_on_pdf ?? true) && payments.length > 0;
  if (showPayments) {
    y += 2;
    if (y + 22 > PAGE_BOTTOM) { addPageWithWatermark(); y = 20; }
    doc.setFont('helvetica', 'bold').setFontSize(9.5).setTextColor(15, 23, 42);
    doc.text(getMoneySectionHeading(bill.type), L, y);
    y += 4.5;
    doc.setTextColor(0);

    const payCols = [L, L + 12, L + 40, L + 74, R];
    const payHead = () => {
      doc.setFillColor(242, 244, 248).rect(L, y - 4, R - L, 6, 'F');
      doc.setFont('helvetica', 'bold').setFontSize(8).setTextColor(50);
      doc.text('S.No', payCols[0] + 1, y);
      doc.text('Date', payCols[1], y);
      doc.text('Mode', payCols[2], y);
      doc.text('Receipt/Reference', payCols[3], y);
      doc.text('Amount', payCols[4] - 1, y, { align: 'right' });
      doc.setFont('helvetica', 'normal').setTextColor(0);
      y += 5.5;
    };
    payHead();

    const sortedPays = [...payments].sort((a, b) => (a.payment_date || '').localeCompare(b.payment_date || ''));
    sortedPays.forEach((p, idx) => {
      if (y > PAGE_BOTTOM - 8) { addPageWithWatermark(); y = 20; payHead(); }
      const pDate = p.payment_date ? formatDate(p.payment_date, 'DD/MM/YYYY') : dmy(bill.invoice_date);
      const receiptNo = p.reference_number || (p.cheque_number ? `CHQ-${p.cheque_number}` : (p.id ? `RCP-${p.id.slice(-6).toUpperCase()}` : '—'));
      doc.setFontSize(8);
      doc.text(String(idx + 1), payCols[0] + 1, y);
      doc.text(pDate, payCols[1], y);
      doc.text(p.payment_mode || '—', payCols[2], y);
      doc.text(receiptNo, payCols[3], y);
      doc.text(money(p.amount_paise), payCols[4] - 1, y, { align: 'right' });
      y += 4.6;
    });

    doc.setDrawColor(200).line(L, y - 1, R, y - 1);
    y += 3.5;
    if (y > PAGE_BOTTOM - 6) { addPageWithWatermark(); y = 20; }
    const paidSum = payments.reduce((sum, p) => sum + (p.amount_paise || 0), 0);
    doc.setFont('helvetica', 'bold').setFontSize(8.5);
    doc.text(bill.type === 'SALE' ? 'Total received' : 'Total paid', payCols[3], y);
    doc.text(money(paidSum), payCols[4] - 1, y, { align: 'right' });
    y += 6;
  }

  // 7. Summary box + Status stamp
  const paidTotal = payments.length > 0
    ? payments.reduce((sum, p) => sum + (p.amount_paise || 0), 0)
    : bill.paid_paise;
  const balLine = computeInvoiceBalanceLine({
    grandTotalPaise: bill.grand_total_paise,
    returnTotalPaise: returnTotalPaise,
    paidPaise: paidTotal,
    kind: bill.type
  });
  const stamp = computeInvoiceStatusStamp({
    grandTotalPaise: bill.grand_total_paise,
    returnTotalPaise: returnTotalPaise,
    paidPaise: paidTotal
  });

  if (y + 26 > PAGE_BOTTOM) { addPageWithWatermark(); y = 20; }
  const boxX = 112;
  const boxW = R - boxX;
  const boxY = y;
  doc.setFillColor(248, 250, 252).setDrawColor(203, 213, 225);
  doc.roundedRect(boxX, boxY, boxW, 23, 2, 2, 'FD');

  // Status stamp on left side
  const stampColor = stamp === 'PAID'
    ? [16, 185, 129]
    : stamp === 'REFUND DUE'
      ? [79, 70, 229]
      : stamp === 'PART PAID'
        ? [217, 119, 6]
        : [225, 29, 72];
  doc.setDrawColor(stampColor[0], stampColor[1], stampColor[2]);
  doc.setTextColor(stampColor[0], stampColor[1], stampColor[2]);
  doc.roundedRect(L, boxY + 2, 34, 10, 1.5, 1.5, 'S');
  doc.setFont('helvetica', 'bold').setFontSize(9.5);
  doc.text(stamp, L + 17, boxY + 8.5, { align: 'center' });
  doc.setTextColor(0).setDrawColor(180);

  let sy = boxY + 5.5;
  doc.setFont('helvetica', 'normal').setFontSize(8.5);
  doc.text('Net bill value', boxX + 4, sy);
  doc.text(money(netBillPaise), R - 3, sy, { align: 'right' });
  sy += 5;
  doc.text(bill.type === 'SALE' ? 'Total received' : 'Total paid', boxX + 4, sy);
  doc.text(money(paidTotal), R - 3, sy, { align: 'right' });
  sy += 5.5;
  doc.setFont('helvetica', 'bold').setFontSize(9);
  const finalLabel = balLine.isRefundCredit
    ? (bill.type === 'PURCHASE' ? 'Refund / credit due from supplier' : 'Refund / credit due')
    : 'Balance due';
  doc.text(finalLabel, boxX + 4, sy);
  doc.text(money(balLine.amountPaise), R - 3, sy, { align: 'right' });

  y = boxY + 28;

  // 8. Terms, Bank Details box (bottom left), Signature block (bottom right), and Footer
  const showBank = shouldShowBankDetailsOnBill(bill.type, inv?.bank_details);
  doc.setFont('helvetica', 'normal').setFontSize(8.5).setTextColor(60);
  if (inv?.terms_and_conditions?.trim()) {
    const tLines: string[] = doc.splitTextToSize(inv.terms_and_conditions.trim(), inv?.signature_enabled ? 115 : (R - L));
    if (y + tLines.length * 4 > PAGE_BOTTOM - 22) { addPageWithWatermark(); y = 20; }
    doc.text(tLines, L, y);
    y += tLines.length * 4 + 3;
  }

  const sigBlockHeight = inv?.signature_enabled ? 28 : 0;
  let bankBoxH = 0;
  let bankGeom: ReturnType<typeof getBankDetailsBoxGeometry> | null = null;
  let bankRows: Array<{ label: string; lines: string[] }> = [];

  if (showBank && inv?.bank_details) {
    const b = inv.bank_details;
    bankGeom = getBankDetailsBoxGeometry(L);
    doc.setFont('helvetica', 'bold').setFontSize(7.5);
    bankRows = [
      { label: 'Bank Name', lines: doc.splitTextToSize(b.bank_name, bankGeom.valueMaxW) },
      { label: 'Branch', lines: doc.splitTextToSize(b.branch, bankGeom.valueMaxW) },
      { label: 'Account Holder', lines: doc.splitTextToSize(b.account_holder_name, bankGeom.valueMaxW) },
      { label: 'Account Number', lines: doc.splitTextToSize(b.account_number, bankGeom.valueMaxW) },
      { label: 'IFSC Code', lines: doc.splitTextToSize(b.ifsc_code, bankGeom.valueMaxW) }
    ];
    const rowsHeight = bankRows.reduce((acc, r) => acc + Math.max(1, r.lines.length) * bankGeom!.lineHeight + bankGeom!.rowGap, 0);
    bankBoxH = bankGeom.paddingTop + bankGeom.headingHeight + rowsHeight + bankGeom.paddingBottom;
  }

  const bottomSectionH = Math.max(bankBoxH, sigBlockHeight);
  if (bottomSectionH > 0 && y + 2 + bottomSectionH > PAGE_BOTTOM) {
    addPageWithWatermark();
    y = 20;
  }

  if (showBank && bankGeom) {
    const bankBoxY = Math.max(y + 2, PAGE_BOTTOM - bankBoxH - 4);
    doc.setFillColor(248, 250, 252).setDrawColor(203, 213, 225).setLineWidth(0.3);
    doc.roundedRect(bankGeom.boxX, bankBoxY, bankGeom.boxW, bankBoxH, 2, 2, 'FD');

    let by = bankBoxY + bankGeom.paddingTop;
    doc.setFont('helvetica', 'bold').setFontSize(8).setTextColor(15, 23, 42);
    doc.text('BANK DETAILS', bankGeom.labelX, by);
    doc.setDrawColor(226, 232, 240).line(bankGeom.labelX, by + 1.5, bankGeom.valueX, by + 1.5);
    by += bankGeom.headingHeight;

    for (const row of bankRows) {
      doc.setFont('helvetica', 'normal').setFontSize(7.5).setTextColor(71, 85, 105);
      doc.text(row.label, bankGeom.labelX, by);
      doc.setFont('helvetica', 'bold').setFontSize(7.5).setTextColor(15, 23, 42);
      doc.text(row.lines, bankGeom.valueX, by, { align: 'right' });
      by += Math.max(1, row.lines.length) * bankGeom.lineHeight + bankGeom.rowGap;
    }
  }

  if (inv?.signature_enabled) {
    const sigBaseY = Math.max(y + 2, 240);
    doc.setFont('helvetica', 'bold').setFontSize(8.5).setTextColor(15, 23, 42);
    doc.text(`For ${shop.name}`, R, sigBaseY, { align: 'right' });

    let imgBottomY = sigBaseY + 14;
    if (sigImg) {
      const box = computeSignatureBox({
        imgWidth: sigImg.width,
        imgHeight: sigImg.height,
        yStart: sigBaseY + 2
      });
      try {
        const fmt = sigImg.dataUrl.startsWith('data:image/jpeg') ? 'JPEG' : 'PNG';
        doc.addImage(sigImg.dataUrl, fmt, box.x, box.y, box.width, box.height);
        imgBottomY = Math.max(imgBottomY, box.y + box.height + 2);
      } catch (e) {
        console.warn('Signature addImage failed:', e);
      }
    }
    doc.setDrawColor(148, 163, 184).line(R - 44, imgBottomY, R, imgBottomY);
    doc.setFont('helvetica', 'normal').setFontSize(8).setTextColor(51, 65, 85);
    doc.text('Authorised Signatory', R, imgBottomY + 4, { align: 'right' });
    if (inv.signature_name?.trim()) {
      doc.setFont('helvetica', 'bold').setFontSize(7.5);
      doc.text(inv.signature_name.trim(), R, imgBottomY + 7.8, { align: 'right' });
    }
    if (inv.signature_designation?.trim()) {
      doc.setFont('helvetica', 'normal').setFontSize(7);
      doc.text(inv.signature_designation.trim(), R, imgBottomY + (inv.signature_name?.trim() ? 11.2 : 7.8), { align: 'right' });
    }
  }

  doc.setFont('helvetica', 'normal').setFontSize(8).setTextColor(100);
  const footerLine = inv?.invoice_footer?.trim() || 'Thank you for your business';
  doc.text(footerLine, L, 290);
}

export function billPdfFilename(bill: Transaction): string {
  const rawNo = bill.invoice_prefix ? `${bill.invoice_prefix}${bill.invoice_number}` : bill.invoice_number;
  const cleanNo = rawNo.replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || bill.invoice_number;
  if (bill.invoice_prefix) return `${cleanNo}.pdf`;
  const kind = bill.type === 'SALE' ? 'Invoice' : bill.type === 'PURCHASE' ? 'Purchase' : 'JobWork';
  return `${kind}-${cleanNo}.pdf`;
}

export async function shareBillPdf(
  shop: Shop,
  bill: Transaction,
  text?: string
): Promise<{ outcome: ShareFileOutcome; filename: string }> {
  const rawBlob = await buildBillPdf(shop, bill);
  const blob = rawBlob.type === 'application/pdf' ? rawBlob : new Blob([rawBlob], { type: 'application/pdf' });
  const filename = billPdfFilename(bill);
  const kind = bill.type === 'SALE' ? 'Invoice' : bill.type === 'PURCHASE' ? 'Purchase' : 'Job Work';
  const msg = text ?? billMessage(shop.name, bill);
  const outcome = await shareFile(blob, filename, `${kind} ${bill.invoice_number}`, msg);
  return { outcome, filename };
}

export async function shareBillOnWhatsApp(
  shop: Shop,
  bill: Transaction,
  phone?: string | null
): Promise<{ outcome: 'shared' | 'fallback_downloaded' | 'cancelled'; filename: string; message: string }> {
  const message = billMessage(shop.name, bill);
  const { outcome, filename } = await shareBillPdf(shop, bill, message);
  if (outcome === 'shared') {
    return { outcome: 'shared', filename, message };
  }
  if (outcome === 'cancelled') {
    return { outcome: 'cancelled', filename, message };
  }
  // File sharing unsupported (e.g. desktop): PDF is downloaded; copy message and open WhatsApp for manual attachment.
  await navigator.clipboard?.writeText(message).catch(() => {});
  openWhatsApp(phone, message);
  return { outcome: 'fallback_downloaded', filename, message };
}

/** Open the bill PDF for viewing (§8.3: after saving, open the generated bill). */
export async function openBillPdf(
  shop: Shop,
  bill: Transaction,
  handlers?: {
    onStatus?: (msg: string | null) => void;
    onFallback?: (fb: PdfFallbackState) => void;
    onError?: (msg: string) => void;
  }
) {
  const kind = bill.type === 'SALE' ? 'Invoice' : bill.type === 'PURCHASE' ? 'Purchase' : 'JobWork';
  const filename = billPdfFilename(bill);
  await openPdf({
    getBlob: () => buildBillPdf(shop, bill),
    filename,
    title: `${kind} ${bill.invoice_number}`,
    onStatus: handlers?.onStatus,
    onFallback: handlers?.onFallback,
    onError: handlers?.onError
  });
}

/** Object URL for an inline preview (website / desktop). Caller revokes it. */
export async function billPdfUrl(shop: Shop, bill: Transaction): Promise<string | null> {
  if (isAndroidApp) return null;
  return URL.createObjectURL(await buildBillPdf(shop, bill));
}

/** Share / save several bills as one PDF. */
export async function shareBillsPdf(shop: Shop, bills: Transaction[]) {
  const blob = await buildBillsPdf(shop, bills);
  const date = new Date().toISOString().slice(0, 10);
  await shareFile(blob, `YorLedger-${bills.length}-invoices-${date}.pdf`, `${bills.length} invoices`);
}
