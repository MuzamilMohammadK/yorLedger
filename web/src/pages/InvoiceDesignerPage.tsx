import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, Download, RotateCcw, Save, AlertTriangle, Check, ExternalLink, Share2, RefreshCw } from 'lucide-react';
import {
  buildDetailedReturnRows,
  buildSampleInvoiceData,
  computeInvoiceStatusStamp,
  formatPaiseToINR,
  getInvoiceTitle,
  getMoneySectionHeading,
  getReturnsSectionHeading,
  type InvoiceSettings,
  type SampleInvoiceVariant,
  type WatermarkPosition,
  type WatermarkSize
} from '@yorbalance/shared';
import { useAuth } from '../context/AuthContext';
import { api, getPublicAppOrigin } from '../lib/api';
import { DEFAULT_INVOICE } from '../lib/data/ledger';
import { buildBillPdf } from '../lib/pdf';
import { openPdf, type PdfFallbackState } from '../lib/openPdf';
import { shareFile } from '../lib/platform';
import { PdfFallbackBar } from '../components/ui/PdfFallbackBar';
import { SignatureEditor } from '../components/settings/SignatureEditor';

export const InvoiceDesignerPage: React.FC = () => {
  const { shop } = useAuth();
  const navigate = useNavigate();
  const wmInputRef = useRef<HTMLInputElement>(null);

  const [draft, setDraft] = useState<InvoiceSettings | null>(null);
  const [sampleType, setSampleType] = useState<SampleInvoiceVariant>('INTRA');
  const [savedSnapshot, setSavedSnapshot] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewBlob, setPreviewBlob] = useState<Blob | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [pdfStatus, setPdfStatus] = useState<string | null>(null);
  const [pdfFallback, setPdfFallback] = useState<PdfFallbackState | null>(null);
  const [retrySeq, setRetrySeq] = useState(0);

  useEffect(() => {
    api.getShopSettings().then(d => {
      const merged = { ...DEFAULT_INVOICE, ...d.invoice_settings };
      setDraft(merged);
      setSavedSnapshot(JSON.stringify(merged));
    }).catch(() => setErr('Could not load invoice settings'));
  }, []);

  const isDirty = useMemo(() => {
    if (!draft || !savedSnapshot) return false;
    return JSON.stringify(draft) !== savedSnapshot;
  }, [draft, savedSnapshot]);

  // Warn on tab close/reload with unsaved changes
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!isDirty) return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [isDirty]);

  const sampleData = useMemo(() => {
    return buildSampleInvoiceData(sampleType, shop?.id ?? 'sample-shop');
  }, [sampleType, shop?.id]);

  // Live A4 PDF preview regenerated automatically when draft settings or sampleType change
  useEffect(() => {
    if (!draft || !shop) return;
    let cancelled = false;
    let url: string | null = null;
    setPreviewLoading(true);
    setPreviewError(null);
    const timer = window.setTimeout(async () => {
      try {
        const blob = await buildBillPdf(shop, sampleData.bill, undefined, {
          invoiceSettings: draft,
          party: sampleData.party,
          qrUrl: `${getPublicAppOrigin()}/i/sample-preview-token`
        });
        if (cancelled) return;
        url = URL.createObjectURL(blob);
        setPreviewBlob(blob);
        setPreviewUrl(prev => {
          if (prev) URL.revokeObjectURL(prev);
          return url;
        });
      } catch (e: any) {
        if (!cancelled) setPreviewError(e?.message || 'Could not generate sample PDF');
      } finally {
        if (!cancelled) setPreviewLoading(false);
      }
    }, 150);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [draft, shop, sampleData, retrySeq]);

  useEffect(() => () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
  }, [previewUrl]);

  const handleBack = () => {
    if (isDirty && !window.confirm('You have unsaved changes. Leave Invoice Designer without saving?')) {
      return;
    }
    navigate('/settings');
  };

  const handleSave = async () => {
    if (!draft) return;
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const res = await api.updateInvoiceSettings(draft);
      const merged = { ...DEFAULT_INVOICE, ...res.invoice_settings };
      setDraft(merged);
      setSavedSnapshot(JSON.stringify(merged));
      setMsg('Invoice design saved');
    } catch (e: any) {
      setErr(e?.message || 'Failed to save design');
    } finally {
      setBusy(false);
    }
  };

  const handleReset = () => {
    if (!draft) return;
    setDraft({
      ...draft,
      watermark_enabled: false,
      watermark_opacity: 0.1,
      watermark_size: 'MEDIUM',
      watermark_position: 'CENTER',
      signature_enabled: false,
      signature_name: '',
      signature_designation: '',
      qr_enabled: true,
      qr_expiry_days: null,
      show_returns_on_pdf: true,
      show_payments_on_pdf: true,
      invoice_footer: 'Thank you for your business.'
    });
  };

  const handleDownloadSample = async () => {
    if (!shop || !draft) return;
    try {
      const blob = previewBlob ?? await buildBillPdf(shop, sampleData.bill, undefined, {
        invoiceSettings: draft,
        party: sampleData.party,
        qrUrl: `${getPublicAppOrigin()}/i/sample-preview-token`
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `YorLedger-Sample-${sampleType}.pdf`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (e: any) {
      setErr(e?.message || 'Could not download sample PDF');
    }
  };

  const handleOpenSamplePdf = async () => {
    if (!shop || !draft) return;
    setErr(null);
    await openPdf({
      getBlob: async () => previewBlob ?? buildBillPdf(shop, sampleData.bill, undefined, {
        invoiceSettings: draft,
        party: sampleData.party,
        qrUrl: `${getPublicAppOrigin()}/i/sample-preview-token`
      }),
      filename: `YorLedger-Sample-${sampleType}.pdf`,
      title: 'Sample Invoice PDF',
      onStatus: setPdfStatus,
      onFallback: setPdfFallback,
      onError: setErr
    });
  };

  const handleShareSamplePdf = async () => {
    if (!previewBlob) return;
    try {
      await shareFile(previewBlob, `YorLedger-Sample-${sampleType}.pdf`, 'Sample Invoice PDF');
    } catch {
      await handleDownloadSample();
    }
  };

  if (!draft) {
    return <div className="p-8 text-center text-slate-500">Loading Invoice Designer…</div>;
  }

  return (
    <div className="max-w-7xl mx-auto w-full md:flex-1 md:min-h-0 flex flex-col gap-4 overflow-y-auto md:overflow-hidden no-scrollbar">
        {/* Top bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-4 rounded-2xl border border-slate-200">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={handleBack}
              className="min-h-[40px] px-3 rounded-xl border border-slate-300 text-sm font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5"
            >
              <ArrowLeft className="w-4 h-4" /> Settings
            </button>
            <div>
              <h1 className="text-lg font-bold text-slate-900">Invoice Designer</h1>
              <p className="text-xs text-slate-500">Customize watermark, signature, QR code, and invoice PDF sections.</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {isDirty && (
              <span className="text-xs font-semibold text-amber-700 bg-amber-50 border border-amber-200 px-2.5 py-1 rounded-full inline-flex items-center gap-1">
                <AlertTriangle className="w-3.5 h-3.5" /> Unsaved changes
              </span>
            )}
            <button
              type="button"
              onClick={handleReset}
              disabled={busy}
              className="min-h-[40px] px-3 rounded-xl border border-slate-300 text-sm font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5"
            >
              <RotateCcw className="w-4 h-4" /> Reset to default
            </button>
            <button
              type="button"
              onClick={handleDownloadSample}
              disabled={!previewBlob}
              className="min-h-[40px] px-3 rounded-xl border border-slate-300 text-sm font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5"
            >
              <Download className="w-4 h-4" /> Download sample PDF
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={busy}
              className="min-h-[40px] px-4 rounded-xl bg-indigo-600 text-white text-sm font-bold hover:bg-indigo-700 inline-flex items-center gap-1.5"
            >
              <Save className="w-4 h-4" /> {busy ? 'Saving…' : 'Save'}
            </button>
          </div>
        </div>

        {msg && (
          <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm font-medium flex items-center gap-2">
            <Check className="w-4 h-4" /> {msg}
          </div>
        )}
        {err && (
          <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-sm font-medium">
            {err}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start md:flex-1 md:min-h-0">
          {/* Left: Controls (scrollable, hidden scrollbar) */}
          <div className="lg:col-span-5 space-y-4 md:h-full md:overflow-y-auto no-scrollbar pb-6">
            {/* Watermark Section */}
            <section className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold uppercase tracking-wide text-slate-700">Watermark</h2>
                <label className="inline-flex items-center gap-2 text-sm font-semibold text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(draft.watermark_enabled)}
                    onChange={e => setDraft({ ...draft, watermark_enabled: e.target.checked })}
                  />
                  Show watermark
                </label>
              </div>
              <input
                ref={wmInputRef}
                type="file"
                accept="image/png,image/jpeg,image/svg+xml"
                className="hidden"
                onChange={async e => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (!file) return;
                  setBusy(true);
                  setErr(null);
                  try {
                    const res = await api.uploadWatermark(file);
                    setDraft(prev => prev ? { ...prev, ...res.invoice_settings } : prev);
                    setSavedSnapshot(prev => prev ? JSON.stringify({ ...JSON.parse(prev), ...res.invoice_settings }) : prev);
                  } catch (ex: any) {
                    setErr(ex?.message || 'Watermark upload failed');
                  } finally {
                    setBusy(false);
                  }
                }}
              />
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => wmInputRef.current?.click()}
                  className="px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold text-slate-700 hover:bg-slate-50"
                >
                  {draft.watermark_data_url || draft.watermark_url ? 'Change logo' : 'Upload logo (PNG/JPG/SVG)'}
                </button>
                {(draft.watermark_data_url || draft.watermark_url) && (
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await api.removeWatermark();
                      setDraft(prev => prev ? { ...prev, ...res.invoice_settings } : prev);
                    }}
                    className="px-3 py-2 rounded-xl border border-rose-200 text-xs font-bold text-rose-600 hover:bg-rose-50"
                  >
                    Remove
                  </button>
                )}
              </div>
              <div className="grid grid-cols-3 gap-2">
                <label className="text-xs font-semibold text-slate-600">
                  Opacity ({Math.round((draft.watermark_opacity ?? 0.1) * 100)}%)
                  <input
                    type="range"
                    min={0.05}
                    max={0.3}
                    step={0.01}
                    value={draft.watermark_opacity ?? 0.1}
                    onChange={e => setDraft({ ...draft, watermark_opacity: Number(e.target.value) })}
                    className="w-full mt-2 accent-indigo-600"
                  />
                </label>
                <label className="text-xs font-semibold text-slate-600">
                  Size
                  <select
                    value={draft.watermark_size ?? 'MEDIUM'}
                    onChange={e => setDraft({ ...draft, watermark_size: e.target.value as WatermarkSize })}
                    className="mt-1 w-full h-9 px-2 rounded-lg border border-slate-300 text-xs bg-white"
                  >
                    <option value="SMALL">Small</option>
                    <option value="MEDIUM">Medium</option>
                    <option value="LARGE">Large</option>
                  </select>
                </label>
                <label className="text-xs font-semibold text-slate-600">
                  Position
                  <select
                    value={draft.watermark_position ?? 'CENTER'}
                    onChange={e => setDraft({ ...draft, watermark_position: e.target.value as WatermarkPosition })}
                    className="mt-1 w-full h-9 px-2 rounded-lg border border-slate-300 text-xs bg-white"
                  >
                    <option value="CENTER">Center</option>
                    <option value="DIAGONAL">Diagonal</option>
                    <option value="BOTTOM_RIGHT">Bottom-right</option>
                  </select>
                </label>
              </div>
            </section>

            {/* Signature Section */}
            <section className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold uppercase tracking-wide text-slate-700">Signature</h2>
                <label className="inline-flex items-center gap-2 text-sm font-semibold text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(draft.signature_enabled)}
                    onChange={e => setDraft({ ...draft, signature_enabled: e.target.checked })}
                  />
                  Show signature on invoices
                </label>
              </div>
              <SignatureEditor
                currentUrl={draft.signature_data_url || draft.signature_url}
                busy={busy}
                onUpload={async (blob, name) => {
                  setBusy(true);
                  try {
                    const res = await api.uploadSignature(blob, name);
                    setDraft(prev => prev ? { ...prev, ...res.invoice_settings, signature_enabled: true } : prev);
                  } finally {
                    setBusy(false);
                  }
                }}
                onRemove={async () => {
                  setBusy(true);
                  try {
                    const res = await api.removeSignature();
                    setDraft(prev => prev ? { ...prev, ...res.invoice_settings } : prev);
                  } finally {
                    setBusy(false);
                  }
                }}
              />
              <div className="grid grid-cols-2 gap-2">
                <label className="text-xs font-semibold text-slate-600">
                  Signatory name
                  <input
                    value={draft.signature_name ?? ''}
                    onChange={e => setDraft({ ...draft, signature_name: e.target.value })}
                    placeholder="Optional"
                    className="mt-1 w-full h-9 px-2.5 rounded-lg border border-slate-300 text-sm"
                  />
                </label>
                <label className="text-xs font-semibold text-slate-600">
                  Designation
                  <input
                    value={draft.signature_designation ?? ''}
                    onChange={e => setDraft({ ...draft, signature_designation: e.target.value })}
                    placeholder="e.g. Proprietor"
                    className="mt-1 w-full h-9 px-2.5 rounded-lg border border-slate-300 text-sm"
                  />
                </label>
              </div>
            </section>

            {/* QR Code Section */}
            <section className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold uppercase tracking-wide text-slate-700">QR Code</h2>
                <label className="inline-flex items-center gap-2 text-sm font-semibold text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draft.qr_enabled ?? true}
                    onChange={e => setDraft({ ...draft, qr_enabled: e.target.checked })}
                  />
                  Show QR code on invoices
                </label>
              </div>
              <label className="block text-xs font-semibold text-slate-600">
                Public link expiry
                <select
                  value={draft.qr_expiry_days === null || draft.qr_expiry_days === undefined ? '' : String(draft.qr_expiry_days)}
                  onChange={e => setDraft({ ...draft, qr_expiry_days: e.target.value ? Number(e.target.value) : null })}
                  className="mt-1 w-full h-9 px-2.5 rounded-lg border border-slate-300 text-sm bg-white"
                >
                  <option value="">Never</option>
                  <option value="90">90 days</option>
                  <option value="365">1 year</option>
                </select>
              </label>
            </section>

            {/* Returns & Payments Section Defaults */}
            <section className="bg-white rounded-2xl border border-slate-200 p-4 space-y-2.5">
              <h2 className="text-sm font-bold uppercase tracking-wide text-slate-700">Returns & Payments Sections</h2>
              <label className="flex items-center justify-between text-sm text-slate-800 cursor-pointer">
                <span>Show returns section on PDF (when present)</span>
                <input
                  type="checkbox"
                  checked={draft.show_returns_on_pdf ?? true}
                  onChange={e => setDraft({ ...draft, show_returns_on_pdf: e.target.checked })}
                />
              </label>
              <label className="flex items-center justify-between text-sm text-slate-800 cursor-pointer">
                <span>Show money received / paid table on PDF</span>
                <input
                  type="checkbox"
                  checked={draft.show_payments_on_pdf ?? true}
                  onChange={e => setDraft({ ...draft, show_payments_on_pdf: e.target.checked })}
                />
              </label>
            </section>
          </div>

          {/* Right: Live A4 PDF Preview */}
          <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200 p-3 space-y-2 md:h-full flex flex-col">
            <div className="flex flex-wrap items-center justify-between gap-2 px-1 shrink-0">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Sample type:</p>
                <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-0.5 text-xs font-semibold">
                  {([
                    ['INTRA', 'Intra-state (CGST + SGST)'],
                    ['INTER', 'Inter-state (IGST)'],
                    ['PURCHASE', 'Purchase']
                  ] as const).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setSampleType(val)}
                      className={`px-2.5 py-1.5 rounded-lg transition-colors ${
                        sampleType === val ? 'bg-indigo-600 text-white' : 'text-slate-700 hover:bg-white'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleOpenSamplePdf}
                  disabled={Boolean(pdfStatus)}
                  className="md:hidden min-h-[36px] px-3 rounded-lg bg-indigo-600 text-white text-xs font-bold inline-flex items-center gap-1"
                >
                  <ExternalLink className="w-3.5 h-3.5" /> {pdfStatus ? 'Preparing…' : 'Open PDF'}
                </button>
                {previewBlob && (
                  <button
                    type="button"
                    onClick={handleShareSamplePdf}
                    className="md:hidden min-h-[36px] px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-700 inline-flex items-center gap-1"
                  >
                    <Share2 className="w-3.5 h-3.5" /> Share
                  </button>
                )}
              </div>
            </div>

            {previewError && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center justify-between gap-2">
                <span>{previewError}</span>
                <button
                  type="button"
                  onClick={() => setRetrySeq(s => s + 1)}
                  className="px-2.5 py-1 rounded-lg bg-white border border-rose-300 font-bold inline-flex items-center gap-1"
                >
                  <RefreshCw className="w-3 h-3" /> Retry
                </button>
              </div>
            )}

            {pdfFallback && <PdfFallbackBar fallback={pdfFallback} onRetry={handleOpenSamplePdf} />}

            {/* Mobile visual preview card (single source: sampleData + draft) */}
            <div className="md:hidden rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2.5 text-xs">
              {(() => {
                const { bill, party } = sampleData;
                const detailed = buildDetailedReturnRows({
                  returns: bill.returns ?? [],
                  billItems: (bill.items ?? []).map(it => ({ item_name: it.item_name, hsn_code: it.hsn_code, rate_paise: it.rate_paise, gst_rate_bp: it.gst_rate_bp })),
                  isInterState: bill.igst_paise > 0,
                  defaultGstBp: 500,
                  kind: bill.type
                });
                const stamp = computeInvoiceStatusStamp({
                  grandTotalPaise: bill.grand_total_paise,
                  returnTotalPaise: bill.return_paise ?? 0,
                  paidPaise: bill.paid_paise
                });
                const netBill = Math.max(0, bill.grand_total_paise - (bill.return_paise ?? 0));
                return (
                  <>
                    <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                      <div>
                        <p className="font-bold text-slate-900">{getInvoiceTitle(bill.type, true)}</p>
                        <p className="text-slate-500">{party.name}</p>
                      </div>
                      <div className="text-right">
                        <p className="font-bold text-slate-900">Invoice No: {bill.invoice_prefix}{bill.invoice_number}</p>
                        <span className="inline-block px-2 py-0.5 rounded bg-amber-100 text-amber-800 font-bold text-[10px]">{stamp}</span>
                      </div>
                    </div>
                    <div className="space-y-1">
                      <div className="flex justify-between"><span>Bill total</span><span className="font-semibold">{formatPaiseToINR(bill.grand_total_paise)}</span></div>
                      {(draft.show_returns_on_pdf ?? true) && (
                        <>
                          <p className="font-bold text-slate-700 pt-1">{getReturnsSectionHeading(bill.type)}</p>
                          <div className="flex justify-between text-slate-600">
                            <span>{detailed.rows[0]?.returnNo} · {detailed.rows[0]?.itemName} × {detailed.rows[0]?.qtyReturned}</span>
                            <span>{formatPaiseToINR(detailed.totalTaxable)}</span>
                          </div>
                          <div className="flex justify-between text-rose-700">
                            <span>{bill.igst_paise > 0 ? 'IGST @ 5%' : 'CGST 2.5% + SGST 2.5%'}</span>
                            <span>{formatPaiseToINR(detailed.totalTax)}</span>
                          </div>
                          <div className="flex justify-between font-semibold"><span>Total returned</span><span>{formatPaiseToINR(detailed.totalAmount)}</span></div>
                        </>
                      )}
                      <div className="flex justify-between font-bold border-t border-slate-200 pt-1"><span>Net bill value</span><span>{formatPaiseToINR(netBill)}</span></div>
                      {(draft.show_payments_on_pdf ?? true) && (
                        <div className="flex justify-between text-emerald-700"><span>{getMoneySectionHeading(bill.type)}</span><span>{formatPaiseToINR(bill.paid_paise)}</span></div>
                      )}
                      <div className="flex justify-between font-bold text-slate-900"><span>Balance due</span><span>{formatPaiseToINR(Math.max(0, netBill - bill.paid_paise))}</span></div>
                    </div>
                    <p className="text-[11px] text-slate-500 pt-1">
                      {previewLoading ? 'Preparing PDF…' : 'Tap Open PDF above to view the full A4 PDF.'}
                    </p>
                  </>
                );
              })()}
            </div>

            {/* Desktop inline A4 PDF preview */}
            <div className="hidden md:block w-full flex-1 min-h-[480px] rounded-xl border border-slate-200 bg-slate-100 overflow-hidden relative">
              {previewLoading && (
                <div className="absolute inset-0 bg-white/75 z-10 flex items-center justify-center text-sm font-semibold text-slate-600">
                  Preparing PDF…
                </div>
              )}
              {previewUrl ? (
                <iframe title="Live Invoice PDF Preview" src={previewUrl} className="w-full h-full border-0" />
              ) : (
                <div className="w-full h-full flex items-center justify-center text-sm text-slate-500">
                  Preparing PDF…
                </div>
              )}
            </div>
        </div>
      </div>
    </div>
  );
};
