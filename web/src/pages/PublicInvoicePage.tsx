import React, { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Download, ExternalLink, Share2, AlertCircle, FileText, RefreshCw, WifiOff } from 'lucide-react';
import type { InvoiceSettings, Party, PaymentRecord, ReturnRecord, Shop, Transaction } from '@yorbalance/shared';
import { api, getPublicAppOrigin } from '../lib/api';
import { buildBillPdf } from '../lib/pdf';
import { openPdf, type PdfFallbackState } from '../lib/openPdf';
import { shareFile } from '../lib/platform';
import { PdfFallbackBar } from '../components/ui/PdfFallbackBar';

export const PublicInvoicePage: React.FC = () => {
  const { token } = useParams<{ token: string }>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [linkStatus, setLinkStatus] = useState<string | null>(null);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [pdfBlob, setPdfBlob] = useState<Blob | null>(null);
  const [pdfStatus, setPdfStatus] = useState<string | null>(null);
  const [pdfFallback, setPdfFallback] = useState<PdfFallbackState | null>(null);
  const [meta, setMeta] = useState<{ shopName: string; invoiceNo: string } | null>(null);
  const [retrySeq, setRetrySeq] = useState(0);

  useEffect(() => {
    // Ensure noindex meta tag on public invoice view
    let metaTag = document.querySelector('meta[name="robots"]');
    const created = !metaTag;
    if (!metaTag) {
      metaTag = document.createElement('meta');
      metaTag.setAttribute('name', 'robots');
      document.head.appendChild(metaTag);
    }
    metaTag.setAttribute('content', 'noindex, nofollow');
    return () => {
      if (created) metaTag?.remove();
    };
  }, []);

  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;

    async function load() {
      if (!token) {
        setError('Invalid invoice link');
        setLoading(false);
        return;
      }
      if (!navigator.onLine) {
        setError('You appear to be offline. Connect to the internet and tap Retry.');
        setLoading(false);
        return;
      }
      setLoading(true);
      setError(null);
      try {
        const data = await api.fetchPublicInvoice(token);
        if (!active) return;

        const b = data.bill;
        const returns: ReturnRecord[] = (data.returns ?? []).map((r: any) => ({
          id: r.id,
          shop_id: data.shop.id,
          transaction_id: b.id,
          party_id: b.party_id ?? '',
          return_no: r.return_no ?? null,
          amount_paise: Number(r.total_reduction ?? 0),
          amount_rupees: Number(r.total_reduction ?? 0) / 100,
          taxable_paise: r.taxable_reduction !== undefined ? Number(r.taxable_reduction) : undefined,
          cgst_paise: r.cgst !== undefined ? Number(r.cgst) : undefined,
          sgst_paise: r.sgst !== undefined ? Number(r.sgst) : undefined,
          igst_paise: r.igst !== undefined ? Number(r.igst) : undefined,
          tax_paise: (Number(r.cgst ?? 0) + Number(r.sgst ?? 0) + Number(r.igst ?? 0)),
          items: r.items,
          reason: r.reason ?? null,
          return_date: r.returned_on ?? '',
          created_at: r.returned_on ?? ''
        }));

        const payments: PaymentRecord[] = (data.payments ?? []).map((p: any) => ({
          id: p.id,
          shop_id: data.shop.id,
          transaction_id: b.id,
          party_id: b.party_id ?? '',
          amount_paise: Number(p.amount ?? 0),
          amount_rupees: Number(p.amount ?? 0) / 100,
          payment_mode: p.mode ?? 'CASH',
          payment_date: p.payment_date ?? p.paid_on ?? '',
          reference_number: p.utr_no ?? null,
          cheque_number: p.cheque_no ?? null,
          created_at: ''
        }));

        const tx: Transaction = {
          id: b.id,
          shop_id: data.shop.id,
          party_id: b.party_id ?? '',
          party_name: b.party_name ?? data.party?.name ?? b.customer_name ?? 'Customer',
          party_type: b.kind === 'PURCHASE' ? 'SUPPLIER' : 'CUSTOMER',
          type: b.kind ?? 'SALE',
          invoice_number: String(b.invoice_no ?? ''),
          invoice_prefix: b.invoice_prefix ?? null,
          invoice_date: b.bill_date ?? '',
          subtotal_paise: Number(b.subtotal ?? 0),
          tax_paise: Number(b.cgst ?? 0) + Number(b.sgst ?? 0) + Number(b.igst ?? 0),
          cgst_paise: Number(b.cgst ?? 0),
          sgst_paise: Number(b.sgst ?? 0),
          igst_paise: Number(b.igst ?? 0),
          grand_total_paise: Number(b.grand_total ?? 0),
          paid_paise: Number(b.paid_total ?? 0),
          return_paise: Number(b.returned_total ?? 0),
          pending_paise: Number(b.amount_due ?? 0),
          status: Number(b.amount_due ?? 0) <= 0 ? 'SETTLED' : 'PENDING',
          party_phone: b.customer_phone ?? data.party?.phone ?? null,
          items: (b.items ?? []).map((it: any, idx: number) => ({
            id: `${b.id}-${idx}`,
            transaction_id: b.id,
            item_name: it.name,
            quantity: Number(it.qty ?? 0),
            rate_paise: Number(it.rate ?? 0),
            gst_rate_bp: Number(b.gst_bp ?? 0),
            amount_paise: Number(it.qty ?? 0) * Number(it.rate ?? 0),
            hsn_code: it.hsn_code ?? null
          })),
          returns,
          payments,
          created_at: ''
        };

        const invNo = `${b.invoice_prefix ?? ''}${b.invoice_no ?? ''}`;
        setMeta({ shopName: data.shop.name, invoiceNo: invNo });

        const blob = await buildBillPdf(
          data.shop as Shop,
          tx,
          undefined,
          {
            invoiceSettings: data.invoice_settings as InvoiceSettings,
            party: data.party as Party | null,
            qrUrl: `${getPublicAppOrigin()}/i/${token}`
          }
        );
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setPdfBlob(blob);
        setPdfUrl(objectUrl);
      } catch (e: any) {
        if (!active) return;
        setLinkStatus(e?.linkStatus ?? null);
        setError(e?.message || 'Could not load invoice');
      } finally {
        if (active) setLoading(false);
      }
    }

    load();
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [token, retrySeq]);

  const handleDownload = () => {
    if (!pdfBlob || !meta) return;
    const url = URL.createObjectURL(pdfBlob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Invoice-${meta.invoiceNo}.pdf`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };

  const handleShare = async () => {
    if (!pdfBlob || !meta) return;
    try {
      await shareFile(pdfBlob, `Invoice-${meta.invoiceNo}.pdf`, `${meta.shopName} - Invoice ${meta.invoiceNo}`);
    } catch {
      handleDownload();
    }
  };

  return (
    <div className="min-h-[100dvh] bg-slate-100 flex flex-col">
      <header className="bg-white border-b border-slate-200 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-lg bg-indigo-50 text-indigo-700 flex items-center justify-center shrink-0">
            <FileText className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h1 className="text-base font-bold text-slate-900 truncate">{meta?.shopName || 'YorLedger Invoice'}</h1>
            {meta?.invoiceNo && <p className="text-xs text-slate-500">Invoice No: {meta.invoiceNo}</p>}
          </div>
        </div>
        {pdfUrl && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={Boolean(pdfStatus) || !pdfBlob}
              onClick={() => openPdf({
                getBlob: () => Promise.resolve(pdfBlob!),
                filename: `Invoice-${meta?.invoiceNo ?? 'bill'}.pdf`,
                title: `${meta?.shopName ?? 'Invoice'} ${meta?.invoiceNo ?? ''}`,
                onStatus: setPdfStatus,
                onFallback: setPdfFallback,
                onError: setError
              })}
              className="min-h-[44px] px-4 rounded-lg bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 inline-flex items-center gap-1.5"
            >
              <ExternalLink className="w-4 h-4" /> {pdfStatus ? 'Preparing…' : 'Open PDF'}
            </button>
            <button
              type="button"
              onClick={handleShare}
              className="min-h-[44px] px-3.5 rounded-lg border border-slate-300 bg-white text-sm font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5"
            >
              <Share2 className="w-4 h-4" /> Share
            </button>
            <button
              type="button"
              onClick={handleDownload}
              className="min-h-[44px] px-3.5 rounded-lg border border-slate-300 bg-white text-sm font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5"
            >
              <Download className="w-4 h-4" /> Download
            </button>
          </div>
        )}
      </header>

      <main className="flex-1 p-3 sm:p-6 flex flex-col items-center justify-center gap-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
        {loading && (
          <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center text-slate-600 shadow-sm">
            Preparing PDF…
          </div>
        )}
        {!loading && error && (
          <div className="max-w-md w-full bg-white rounded-2xl border border-rose-200 p-6 text-center shadow-sm space-y-3">
            {!navigator.onLine ? <WifiOff className="w-10 h-10 text-amber-500 mx-auto" /> : <AlertCircle className="w-10 h-10 text-rose-500 mx-auto" />}
            <h2 className="text-lg font-bold text-slate-900">
              {linkStatus === 'DISABLED' ? 'Link disabled' : linkStatus === 'EXPIRED' ? 'Link expired' : 'Link unavailable'}
            </h2>
            <p className="text-sm text-slate-600">{error}</p>
            {linkStatus !== 'DISABLED' && linkStatus !== 'EXPIRED' && (
              <button
                type="button"
                onClick={() => setRetrySeq(s => s + 1)}
                className="min-h-[44px] px-4 rounded-lg border border-slate-300 bg-white text-sm font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5"
              >
                <RefreshCw className="w-4 h-4" /> Retry
              </button>
            )}
          </div>
        )}
        {!loading && pdfUrl && (
          <>
            {pdfFallback && <div className="w-full max-w-md"><PdfFallbackBar fallback={pdfFallback} /></div>}
            <div className="md:hidden w-full max-w-md bg-white rounded-2xl border border-slate-200 p-6 text-center space-y-3 shadow-sm">
              <FileText className="w-10 h-10 text-indigo-600 mx-auto" />
              <p className="text-sm font-semibold text-slate-800">Invoice PDF is ready</p>
              <p className="text-xs text-slate-500">Tap <b>Open PDF</b> to view in your phone&apos;s PDF viewer, or <b>Share</b> / <b>Download</b>.</p>
            </div>
            <div className="hidden md:block w-full max-w-4xl h-[82dvh] bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
              <iframe
                id="public-pdf-frame"
                title={`Invoice ${meta?.invoiceNo ?? ''}`}
                src={pdfUrl}
                className="w-full h-full border-0"
              />
            </div>
          </>
        )}
      </main>
    </div>
  );
};
