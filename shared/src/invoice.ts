// Pure invoice PDF/display helpers for return lines, overpaid refund/credit, and centered header layout.
import type { Party, Transaction } from './types.js';

export interface InvoiceReturnLineInput {
  return_date: string;
  amount_paise: number;
  taxable_paise?: number;
  cgst_paise?: number;
  sgst_paise?: number;
  igst_paise?: number;
  tax_paise?: number;
}

export interface InvoiceTotalsRow {
  label: string;
  amountPaise: number;
  bold?: boolean;
}

function fmtDmy(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso || '';
}

/**
 * Builds the return breakdown rows for an invoice PDF / details sheet:
 * - Single return: "Less: Returned goods (on DD/MM/YYYY)", GST lines, "Total returned".
 * - Multiple returns: one line per return with its own return_date, goods, and GST, then "Total returned".
 */
export function buildInvoiceReturnLines(params: {
  returns: InvoiceReturnLineInput[];
  returnTotalPaise: number;
  grandTotalPaise: number;
  subtotalPaise: number;
  isInterState: boolean;
  gstPctLabel: string;
  formatDateFn?: (iso: string) => string;
}): InvoiceTotalsRow[] {
  const {
    returns,
    returnTotalPaise,
    grandTotalPaise,
    subtotalPaise,
    isInterState,
    gstPctLabel,
    formatDateFn = fmtDmy
  } = params;

  if (returnTotalPaise <= 0) return [];

  const rows: InvoiceTotalsRow[] = [];
  const sorted = [...returns].sort((a, b) => (a.return_date || '').localeCompare(b.return_date || ''));

  if (sorted.length === 1) {
    const ret = sorted[0];
    const dStr = ret.return_date ? ` (on ${formatDateFn(ret.return_date)})` : '';
    const retTax = ret.tax_paise ?? ((ret.cgst_paise ?? 0) + (ret.sgst_paise ?? 0) + (ret.igst_paise ?? 0));
    const retGoods = ret.taxable_paise ?? Math.max(0, ret.amount_paise - retTax);
    const retIgst = ret.igst_paise ?? (isInterState ? retTax : 0);
    const retCgst = ret.cgst_paise ?? (isInterState ? 0 : retTax - Math.floor(retTax / 2));
    const retSgst = ret.sgst_paise ?? (isInterState ? 0 : Math.floor(retTax / 2));

    rows.push({ label: `Less: Returned goods${dStr}`, amountPaise: -retGoods });
    if (Number(gstPctLabel) > 0 || retTax > 0) {
      if (isInterState) {
        rows.push({ label: `Less: GST on returns (IGST ${gstPctLabel}%)`, amountPaise: -retIgst });
      } else {
        rows.push({ label: `Less: CGST on returns (${Number(gstPctLabel) / 2}%)`, amountPaise: -retCgst });
        rows.push({ label: `Less: SGST on returns (${Number(gstPctLabel) / 2}%)`, amountPaise: -retSgst });
      }
    }
    rows.push({ label: 'Total returned', amountPaise: -returnTotalPaise });
  } else if (sorted.length > 1) {
    for (const ret of sorted) {
      const dStr = formatDateFn(ret.return_date);
      const retTax = ret.tax_paise ?? ((ret.cgst_paise ?? 0) + (ret.sgst_paise ?? 0) + (ret.igst_paise ?? 0));
      const retGoods = ret.taxable_paise ?? Math.max(0, ret.amount_paise - retTax);
      rows.push({ label: `Less: Return (${dStr})`, amountPaise: -retGoods });
      if (retTax > 0) {
        rows.push({ label: `  GST on return (${dStr})`, amountPaise: -retTax });
      }
    }
    rows.push({ label: 'Total returned', amountPaise: -returnTotalPaise });
  } else {
    const retGoods = grandTotalPaise > 0 ? Math.round((returnTotalPaise * subtotalPaise) / grandTotalPaise) : returnTotalPaise;
    const retTax = Math.max(0, returnTotalPaise - retGoods);
    rows.push({ label: 'Less: Returned goods', amountPaise: -retGoods });
    if (Number(gstPctLabel) > 0 || retTax > 0) {
      if (isInterState) {
        rows.push({ label: `Less: GST on returns (IGST ${gstPctLabel}%)`, amountPaise: -retTax });
      } else {
        const sgst = Math.floor(retTax / 2);
        const cgst = retTax - sgst;
        rows.push({ label: `Less: CGST on returns (${Number(gstPctLabel) / 2}%)`, amountPaise: -cgst });
        rows.push({ label: `Less: SGST on returns (${Number(gstPctLabel) / 2}%)`, amountPaise: -sgst });
      }
    }
    rows.push({ label: 'Total returned', amountPaise: -returnTotalPaise });
  }

  return rows;
}

/**
 * Computes the final balance or overpaid refund/credit line:
 * When paid > net bill value (rawBalance < 0), returns the refund/credit label instead of Rs. 0.00.
 */
export function computeInvoiceBalanceLine(params: {
  grandTotalPaise: number;
  returnTotalPaise: number;
  paidPaise: number;
  kind: 'SALE' | 'PURCHASE' | 'JOB_WORK' | string;
}): { label: string; amountPaise: number; isRefundCredit: boolean } {
  const netBill = Math.max(0, params.grandTotalPaise - params.returnTotalPaise);
  const rawBalance = netBill - params.paidPaise;
  if (rawBalance < 0) {
    return {
      label: params.kind === 'PURCHASE' ? 'Refund / credit due from supplier' : 'Refund / credit due to customer',
      amountPaise: Math.abs(rawBalance),
      isRefundCredit: true
    };
  }
  return {
    label: 'Balance',
    amountPaise: rawBalance,
    isRefundCredit: false
  };
}

/**
 * Computes the centered invoice header title and safe non-overlapping column widths for A4 (210mm).
 */
export function getInvoiceTitle(kind: string, hasGst: boolean): string {
  if (kind === 'PURCHASE') return 'PURCHASE BILL';
  if (kind === 'JOB_WORK') return 'JOB WORK BILL';
  return hasGst ? 'TAX INVOICE' : 'BILL OF SUPPLY';
}

export function computeHeaderGeometry(params: {
  pageWidthMm?: number;
  marginMm?: number;
  hasLogo: boolean;
}) {
  const pageWidth = params.pageWidthMm ?? 210;
  const L = params.marginMm ?? 14;
  const R = pageWidth - L;
  const titleX = pageWidth / 2;
  const titleY = 13;
  const contentStartY = 21;
  const logoSize = 16;
  const nameX = params.hasLogo ? L + 19 : L;
  const rightMetaWidth = 58; // reserved for Bill No. and Date on the right
  const leftMaxWidth = Math.max(60, R - rightMetaWidth - nameX);

  return { pageWidth, L, R, titleX, titleY, contentStartY, logoSize, nameX, leftMaxWidth };
}

export function clampWatermarkOpacity(v?: number | null): number {
  if (typeof v !== 'number' || Number.isNaN(v)) return 0.1;
  return Math.min(0.3, Math.max(0.05, v));
}

export function computeWatermarkLayout(params: {
  pageWidthMm?: number;
  pageHeightMm?: number;
  imgWidth: number;
  imgHeight: number;
  size?: 'SMALL' | 'MEDIUM' | 'LARGE';
  position?: 'CENTER' | 'DIAGONAL' | 'BOTTOM_RIGHT';
  opacity?: number;
}) {
  const pw = params.pageWidthMm ?? 210;
  const ph = params.pageHeightMm ?? 297;
  const size = params.size ?? 'MEDIUM';
  const position = params.position ?? 'CENTER';
  const targetMaxMm = size === 'SMALL' ? 45 : size === 'LARGE' ? 115 : 80;

  const iw = Math.max(1, params.imgWidth);
  const ih = Math.max(1, params.imgHeight);
  const ratio = iw / ih;
  const width = ratio >= 1 ? targetMaxMm : targetMaxMm * ratio;
  const height = ratio >= 1 ? targetMaxMm / ratio : targetMaxMm;

  let x = (pw - width) / 2;
  let y = (ph - height) / 2;
  let angle = 0;

  if (position === 'DIAGONAL') {
    angle = 35;
  } else if (position === 'BOTTOM_RIGHT') {
    x = pw - 16 - width;
    y = ph - 24 - height;
  }

  return {
    x,
    y,
    width,
    height,
    angle,
    opacity: clampWatermarkOpacity(params.opacity)
  };
}

export function getIndianFinancialYear(dateIso: string): string {
  const m = /^(\d{4})-(\d{2})/.exec(dateIso || '');
  const now = new Date();
  const y = m ? Number(m[1]) : now.getFullYear();
  const mo = m ? Number(m[2]) : now.getMonth() + 1;
  const startYear = mo >= 4 ? y : y - 1;
  const endShort = String((startYear + 1) % 100).padStart(2, '0');
  return `${startYear}-${endShort}`;
}

export function getReturnSeriesPrefix(kind: string): 'SR' | 'PR' | 'JW' {
  if (kind === 'PURCHASE') return 'PR';
  if (kind === 'JOB_WORK') return 'JW';
  return 'SR';
}

export function formatReturnNo(prefix: 'SR' | 'PR' | 'JW', fy: string, seq: number): string {
  return `${prefix}/${fy}/${String(Math.max(1, seq)).padStart(4, '0')}`;
}

export function backfillReturnNumbers(
  returns: Array<{ id: string; return_date: string; created_at?: string; kind: string; return_no?: string | null }>
): Array<{ id: string; return_no: string }> {
  const maxSeqByBucket = new Map<string, number>();
  for (const r of returns) {
    if (!r.return_no) continue;
    const m = /^(SR|PR|JW)\/(\d{4}-\d{2})\/(\d+)$/.exec(r.return_no);
    if (m) {
      const bucket = `${m[1]}_${m[2]}`;
      maxSeqByBucket.set(bucket, Math.max(maxSeqByBucket.get(bucket) ?? 0, Number(m[3])));
    }
  }
  const sorted = [...returns].sort((a, b) =>
    (a.return_date || '').localeCompare(b.return_date || '') ||
    (a.created_at || '').localeCompare(b.created_at || '') ||
    a.id.localeCompare(b.id)
  );
  const updates: Array<{ id: string; return_no: string }> = [];
  for (const r of sorted) {
    if (r.return_no) continue;
    const prefix = getReturnSeriesPrefix(r.kind);
    const fy = getIndianFinancialYear(r.return_date);
    const bucket = `${prefix}_${fy}`;
    const nextSeq = (maxSeqByBucket.get(bucket) ?? 0) + 1;
    maxSeqByBucket.set(bucket, nextSeq);
    updates.push({ id: r.id, return_no: formatReturnNo(prefix, fy, nextSeq) });
  }
  return updates;
}

export function getReturnsSectionHeading(kind: string): string {
  if (kind === 'PURCHASE') return 'PURCHASE RETURNS (DEBIT NOTES)';
  if (kind === 'JOB_WORK') return 'JOB WORK RETURNS';
  return 'SALES RETURNS (CREDIT NOTES)';
}

export function getMoneySectionHeading(kind: string): string {
  return kind === 'SALE' ? 'MONEY RECEIVED' : 'MONEY PAID';
}

export type InvoiceStatusStamp = 'PAID' | 'PART PAID' | 'UNPAID' | 'REFUND DUE';

export function computeInvoiceStatusStamp(params: {
  grandTotalPaise: number;
  returnTotalPaise: number;
  paidPaise: number;
}): InvoiceStatusStamp {
  const net = Math.max(0, params.grandTotalPaise - params.returnTotalPaise);
  if (params.paidPaise > net) return 'REFUND DUE';
  if (net === 0 || params.paidPaise >= net) return 'PAID';
  if (params.paidPaise > 0) return 'PART PAID';
  return 'UNPAID';
}

export interface DetailedReturnRow {
  sno: number;
  returnNo: string;
  returnDate: string;
  itemName: string;
  hsn: string;
  qtyReturned: number;
  ratePaise: number;
  taxablePaise: number;
  gstLabel: string;
  taxPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalPaise: number;
}

export interface DetailedReturnInput {
  id?: string;
  return_no?: string | null;
  return_date: string;
  amount_paise: number;
  taxable_paise?: number;
  cgst_paise?: number;
  sgst_paise?: number;
  igst_paise?: number;
  tax_paise?: number;
  items?: Array<{
    index: number;
    name: string;
    qty: number;
    rate_paise?: number;
    hsn_code?: string | null;
    gst_rate_bp?: number;
    taxable_paise?: number;
    cgst_paise?: number;
    sgst_paise?: number;
    igst_paise?: number;
    tax_paise?: number;
    total_paise?: number;
  }>;
}

export function buildDetailedReturnRows(params: {
  returns: DetailedReturnInput[];
  billItems: Array<{ item_name: string; hsn_code?: string | null; rate_paise: number; gst_rate_bp: number }>;
  isInterState: boolean;
  defaultGstBp: number;
  kind: string;
  formatDateFn?: (iso: string) => string;
}): {
  rows: DetailedReturnRow[];
  totalQty: number;
  totalTaxable: number;
  totalCgst: number;
  totalSgst: number;
  totalIgst: number;
  totalTax: number;
  totalAmount: number;
} {
  const fmt = params.formatDateFn ?? fmtDmy;
  const sorted = [...params.returns].sort((a, b) => (a.return_date || '').localeCompare(b.return_date || ''));
  const rows: DetailedReturnRow[] = [];
  let sno = 1;

  sorted.forEach((ret, retIdx) => {
    const retNo = ret.return_no || `${getReturnSeriesPrefix(params.kind)}/${getIndianFinancialYear(ret.return_date)}/${String(retIdx + 1).padStart(4, '0')}`;
    const dStr = fmt(ret.return_date);
    const items = ret.items ?? [];

    if (items.length === 0) {
      const retTax = ret.tax_paise ?? ((ret.cgst_paise ?? 0) + (ret.sgst_paise ?? 0) + (ret.igst_paise ?? 0));
      const taxable = ret.taxable_paise ?? Math.max(0, ret.amount_paise - retTax);
      const pct = params.defaultGstBp / 100;
      const igst = ret.igst_paise ?? (params.isInterState ? retTax : 0);
      const sgst = ret.sgst_paise ?? (params.isInterState ? 0 : Math.floor(retTax / 2));
      const cgst = ret.cgst_paise ?? (params.isInterState ? 0 : retTax - sgst);
      const gstLabel = retTax === 0 && pct === 0
        ? '0%'
        : params.isInterState
          ? `IGST ${pct}%`
          : `CGST ${pct / 2}% + SGST ${pct / 2}%`;
      rows.push({
        sno: sno++,
        returnNo: retNo,
        returnDate: dStr,
        itemName: 'Returned goods',
        hsn: '-',
        qtyReturned: 1,
        ratePaise: taxable,
        taxablePaise: taxable,
        gstLabel,
        taxPaise: retTax,
        cgstPaise: cgst,
        sgstPaise: sgst,
        igstPaise: igst,
        totalPaise: ret.amount_paise
      });
      return;
    }

    const totalLineTaxable = items.reduce((s, it) => {
      const src = params.billItems[it.index];
      const rate = it.rate_paise ?? src?.rate_paise ?? 0;
      return s + (it.taxable_paise ?? it.qty * rate);
    }, 0);
    const retTaxTotal = ret.tax_paise ?? ((ret.cgst_paise ?? 0) + (ret.sgst_paise ?? 0) + (ret.igst_paise ?? 0));
    let allocatedTax = 0;

    items.forEach((it, idx) => {
      const src = params.billItems[it.index];
      const rate = it.rate_paise ?? src?.rate_paise ?? 0;
      const hsn = it.hsn_code ?? src?.hsn_code ?? '-';
      const gstBp = it.gst_rate_bp ?? src?.gst_rate_bp ?? params.defaultGstBp;
      const pct = gstBp / 100;
      const taxable = it.taxable_paise ?? it.qty * rate;
      let lineTax = it.tax_paise;
      if (lineTax === undefined) {
        if (idx === items.length - 1) {
          lineTax = Math.max(0, retTaxTotal - allocatedTax);
        } else if (totalLineTaxable > 0 && retTaxTotal > 0) {
          lineTax = Math.round((retTaxTotal * taxable) / totalLineTaxable);
        } else {
          lineTax = Math.round((taxable * gstBp) / 10000);
        }
      }
      allocatedTax += lineTax;
      const igst = it.igst_paise ?? (params.isInterState ? lineTax : 0);
      const sgst = it.sgst_paise ?? (params.isInterState ? 0 : Math.floor(lineTax / 2));
      const cgst = it.cgst_paise ?? (params.isInterState ? 0 : lineTax - sgst);
      const total = it.total_paise ?? (taxable + lineTax);
      const gstLabel = lineTax === 0 && pct === 0
        ? '0%'
        : params.isInterState
          ? `IGST ${pct}%`
          : `CGST ${pct / 2}% + SGST ${pct / 2}%`;

      rows.push({
        sno: sno++,
        returnNo: retNo,
        returnDate: dStr,
        itemName: it.name || src?.item_name || 'Item',
        hsn: hsn || '-',
        qtyReturned: it.qty,
        ratePaise: rate,
        taxablePaise: taxable,
        gstLabel,
        taxPaise: lineTax,
        cgstPaise: cgst,
        sgstPaise: sgst,
        igstPaise: igst,
        totalPaise: total
      });
    });
  });

  return {
    rows,
    totalQty: rows.reduce((s, r) => s + r.qtyReturned, 0),
    totalTaxable: rows.reduce((s, r) => s + r.taxablePaise, 0),
    totalCgst: rows.reduce((s, r) => s + r.cgstPaise, 0),
    totalSgst: rows.reduce((s, r) => s + r.sgstPaise, 0),
    totalIgst: rows.reduce((s, r) => s + r.igstPaise, 0),
    totalTax: rows.reduce((s, r) => s + r.taxPaise, 0),
    totalAmount: rows.reduce((s, r) => s + r.totalPaise, 0)
  };
}

export type SampleInvoiceVariant = 'INTRA' | 'INTER' | 'PURCHASE';

/**
 * Single shared sample invoice builder used by both the Invoice Designer live preview
 * and "Download sample PDF" so preview and generated PDF always match.
 */
export function buildSampleInvoiceData(
  variant: SampleInvoiceVariant,
  shopId: string
): { party: Party; bill: Transaction } {
  const isInter = variant === 'INTER';
  const isPurchase = variant === 'PURCHASE';

  const party: Party = isPurchase
    ? {
        id: 'sample-supplier',
        shop_id: shopId,
        type: 'SUPPLIER',
        name: 'Kanchi Silk Weavers Co-op',
        owner_name: 'K. Natarajan',
        phone: '9840011223',
        gstin: '33AAACK4321D1Z8',
        address: '18 Gandhi Road, Kanchipuram',
        state: 'Tamil Nadu',
        state_code: '33',
        pin_code: '631501',
        created_at: '2026-11-01'
      }
    : isInter
      ? {
          id: 'sample-inter-party',
          shop_id: shopId,
          type: 'CUSTOMER',
          name: 'Nizam Heritage Silks',
          owner_name: 'A. Farooq',
          phone: '9849012345',
          gstin: '36AAACN9876M1Z2',
          address: '12 Abids Road, Hyderabad',
          state: 'Telangana',
          state_code: '36',
          pin_code: '500001',
          created_at: '2026-11-01'
        }
      : {
          id: 'sample-intra-party',
          shop_id: shopId,
          type: 'CUSTOMER',
          name: 'Meenakshi Silk Emporium',
          owner_name: 'S. Meenakshi',
          phone: '9876543210',
          gstin: '29AABCM1234F1Z5',
          address: '42 Commercial Street, Bengaluru',
          state: 'Karnataka',
          state_code: '29',
          pin_code: '560001',
          created_at: '2026-11-01'
        };

  const cgst = isInter || isPurchase ? 0 : 62500;
  const sgst = isInter || isPurchase ? 0 : 62500;
  const igst = isInter || isPurchase ? 125000 : 0;
  const retCgst = isInter || isPurchase ? 0 : 12500;
  const retSgst = isInter || isPurchase ? 0 : 12500;
  const retIgst = isInter || isPurchase ? 25000 : 0;

  const bill: Transaction = {
    id: `sample-bill-${variant.toLowerCase()}`,
    shop_id: shopId,
    party_id: party.id,
    party_name: party.name,
    party_type: party.type,
    type: isPurchase ? 'PURCHASE' : 'SALE',
    invoice_number: isPurchase ? 'P-42' : '101',
    invoice_prefix: isPurchase ? '' : 'INV-',
    invoice_date: '2026-11-20',
    subtotal_paise: 2500000,
    tax_paise: 125000,
    cgst_paise: cgst,
    sgst_paise: sgst,
    igst_paise: igst,
    grand_total_paise: 2625000,
    paid_paise: 1500000,
    return_paise: 525000,
    pending_paise: 600000,
    status: 'PARTIAL',
    items: [
      {
        id: 'si-1',
        transaction_id: `sample-bill-${variant.toLowerCase()}`,
        item_name: 'Kanchipuram Pure Silk Saree (Gold Zari)',
        quantity: 2,
        rate_paise: 1000000,
        gst_rate_bp: 500,
        amount_paise: 2000000,
        hsn_code: '5007'
      },
      {
        id: 'si-2',
        transaction_id: `sample-bill-${variant.toLowerCase()}`,
        item_name: 'Banarasi Brocade Dupatta',
        quantity: 1,
        rate_paise: 500000,
        gst_rate_bp: 500,
        amount_paise: 500000,
        hsn_code: '5007'
      }
    ],
    returns: [
      {
        id: 'sr-1',
        shop_id: shopId,
        transaction_id: `sample-bill-${variant.toLowerCase()}`,
        party_id: party.id,
        return_no: isPurchase ? 'PR/2026-27/0001' : 'SR/2026-27/0001',
        amount_paise: 525000,
        amount_rupees: 5250,
        taxable_paise: 500000,
        cgst_paise: retCgst,
        sgst_paise: retSgst,
        igst_paise: retIgst,
        tax_paise: 25000,
        items: [
          {
            index: 1,
            name: 'Banarasi Brocade Dupatta',
            qty: 1,
            rate_paise: 500000,
            hsn_code: '5007',
            gst_rate_bp: 500,
            taxable_paise: 500000,
            cgst_paise: retCgst,
            sgst_paise: retSgst,
            igst_paise: retIgst,
            tax_paise: 25000,
            total_paise: 525000
          }
        ],
        return_date: '2026-11-22',
        created_at: '2026-11-22'
      }
    ],
    payments: [
      {
        id: 'sp-1',
        shop_id: shopId,
        transaction_id: `sample-bill-${variant.toLowerCase()}`,
        party_id: party.id,
        amount_paise: 1500000,
        amount_rupees: 15000,
        payment_mode: 'NEFT',
        payment_date: '2026-11-24',
        reference_number: 'NEFT98214401',
        created_at: '2026-11-24'
      }
    ],
    created_at: '2026-11-20'
  };

  return { party, bill };
}

export function computeSignatureBox(params: {
  pageWidthMm?: number;
  pageHeightMm?: number;
  marginMm?: number;
  imgWidth: number;
  imgHeight: number;
  yStart: number;
}) {
  const pw = params.pageWidthMm ?? 210;
  const margin = params.marginMm ?? 14;
  const maxW = 40;
  const maxH = 15;
  const iw = Math.max(1, params.imgWidth);
  const ih = Math.max(1, params.imgHeight);
  const scale = Math.min(maxW / iw, maxH / ih);
  const width = iw * scale;
  const height = ih * scale;
  const rightEdge = pw - margin;
  const x = rightEdge - width;
  return { x, y: params.yStart, width, height, rightEdge };
}

const IFSC_REGEX = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const ACCOUNT_NO_REGEX = /^\d{9,18}$/;

export function normalizeIfscCode(raw: string): string {
  return String(raw ?? '').trim().toUpperCase();
}

export function validateIfscCode(raw: string): boolean {
  return IFSC_REGEX.test(normalizeIfscCode(raw));
}

export function normalizeAccountNumber(raw: string): string {
  return String(raw ?? '').trim().replace(/\s+/g, '');
}

export function validateAccountNumber(raw: string): boolean {
  return ACCOUNT_NO_REGEX.test(normalizeAccountNumber(raw));
}

export function maskBankAccountNumber(accountNumber: string): string {
  const clean = normalizeAccountNumber(accountNumber);
  if (!clean) return '';
  if (clean.length <= 4) return '•'.repeat(clean.length);
  return `${'•'.repeat(clean.length - 4)}${clean.slice(-4)}`;
}

export function hasConfiguredBankDetails(
  bank: {
    bank_name?: string | null;
    branch?: string | null;
    account_holder_name?: string | null;
    account_number?: string | null;
    ifsc_code?: string | null;
  } | null | undefined
): bank is {
  bank_name: string;
  branch: string;
  account_holder_name: string;
  account_number: string;
  ifsc_code: string;
} {
  if (!bank) return false;
  return (
    Boolean(bank.bank_name?.trim()) &&
    Boolean(bank.branch?.trim()) &&
    Boolean(bank.account_holder_name?.trim()) &&
    Boolean(bank.account_number?.trim()) &&
    Boolean(bank.ifsc_code?.trim())
  );
}

export function shouldShowBankDetailsOnBill(
  billType: string,
  bank: Parameters<typeof hasConfiguredBankDetails>[0]
): boolean {
  return billType === 'SALE' && hasConfiguredBankDetails(bank);
}

export function validateBankDetails(input: {
  bank_name?: string | null;
  branch?: string | null;
  account_holder_name?: string | null;
  account_number?: string | null;
  ifsc_code?: string | null;
}): {
  valid: boolean;
  normalized?: {
    bank_name: string;
    branch: string;
    account_holder_name: string;
    account_number: string;
    ifsc_code: string;
  };
  errors: Record<string, string>;
} {
  const errors: Record<string, string> = {};
  const bank_name = String(input.bank_name ?? '').trim();
  const branch = String(input.branch ?? '').trim();
  const account_holder_name = String(input.account_holder_name ?? '').trim();
  const account_number = normalizeAccountNumber(String(input.account_number ?? ''));
  const ifsc_code = normalizeIfscCode(String(input.ifsc_code ?? ''));

  if (bank_name.length < 2 || bank_name.length > 120) {
    errors.bank_name = 'Enter a valid bank name (2 to 120 characters).';
  }
  if (branch.length < 2 || branch.length > 120) {
    errors.branch = 'Enter a valid branch name (2 to 120 characters).';
  }
  if (account_holder_name.length < 2 || account_holder_name.length > 120) {
    errors.account_holder_name = 'Enter a valid account holder name (2 to 120 characters).';
  }
  if (!ACCOUNT_NO_REGEX.test(account_number)) {
    errors.account_number = 'Enter a valid bank account number (9 to 18 digits).';
  }
  if (!IFSC_REGEX.test(ifsc_code)) {
    errors.ifsc_code = 'Enter a valid 11-character Indian IFSC code (e.g. SBIN0001234).';
  }

  if (Object.keys(errors).length > 0) {
    return { valid: false, errors };
  }
  return {
    valid: true,
    normalized: { bank_name, branch, account_holder_name, account_number, ifsc_code },
    errors
  };
}

export interface BankDetailsBoxLayout {
  boxX: number;
  boxW: number;
  labelX: number;
  valueX: number;
  valueMaxW: number;
  headingHeight: number;
  paddingTop: number;
  paddingBottom: number;
  rowGap: number;
  lineHeight: number;
}

export function validateHsnSacCode(raw: string | null | undefined): {
  valid: boolean;
  normalized: string | null;
  error?: string;
} {
  const clean = String(raw ?? '').trim();
  if (!clean) return { valid: true, normalized: null };
  if (!/^\d{4,8}$/.test(clean)) {
    return {
      valid: false,
      normalized: null,
      error: 'HSN/SAC code must be 4 to 8 digits (e.g. 5007 or 998821).'
    };
  }
  return { valid: true, normalized: clean };
}

export function getBankDetailsBoxGeometry(leftEdge = 14): BankDetailsBoxLayout {
  const boxX = leftEdge;
  const boxW = 92;
  const labelX = boxX + 3;
  const valueX = boxX + boxW - 3;
  const valueMaxW = 54;
  return {
    boxX,
    boxW,
    labelX,
    valueX,
    valueMaxW,
    headingHeight: 5.5,
    paddingTop: 4.5,
    paddingBottom: 3,
    rowGap: 1.4,
    lineHeight: 3.4
  };
}
