import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { MessageCircle, Undo2, Trash2, AlertTriangle, FileText, Share2, BookOpen, Pencil, Link2, RefreshCw, Ban, Send } from 'lucide-react';
import { buildInvoiceReturnLines, computeInvoiceBalanceLine, FEATURE_DISABLED_MESSAGE, formatPaiseToINR, getStateByCode, Transaction, validateHsnSacCode } from '@yorbalance/shared';
import { useFeature } from '../ui/FeatureGate';
import { SendInvoiceModal } from '../intershop/SendInvoiceModal';
import { useInterShop } from '../../context/InterShopContext';
import { autoDeliverSaleInvoice } from '../../lib/data/interShop';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n';
import { api } from '../../lib/api';
import { cache } from '../../lib/data/cache';
import { todayIST } from '../../lib/data/util';
import { openBillPdf, shareBillOnWhatsApp, shareBillPdf } from '../../lib/pdf';
import type { PdfFallbackState } from '../../lib/openPdf';
import { PdfFallbackBar } from '../ui/PdfFallbackBar';
import { Sheet } from '../ui/Sheet';
import { StatusBadge } from '../ui/StatusBadge';
import { AddReturnModal } from '../history/AddReturnModal';
import { useShell } from '../layout/AppShell';
import { statusOf } from './BillRow';
import { useBackHandler } from '../../context/BackNavigationContext';

const fmt = (iso?: string | null) => (iso ? new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) : '—');
const BADGE: Record<string, string> = {
  SETTLED: 'bg-emerald-100 text-emerald-800', PENDING: 'bg-amber-100 text-amber-900', PARTIAL: 'bg-sky-100 text-sky-900', OVERDUE: 'bg-rose-100 text-rose-800'
};

/** §9.4 transaction details with the permitted actions. */
export const BillDetailsSheet: React.FC<{ bill: Transaction; onClose: () => void }> = ({ bill, onClose }) => {
  const { t, fmtDate } = useI18n();
  const { shop } = useAuth();
  const whatsappEnabled = useFeature('whatsapp_share');
  const shell = useShell();
  const navigate = useNavigate();
  const [returnOpen, setReturnOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [paymentToDelete, setPaymentToDelete] = useState<{ id: string; amount_paise: number } | null>(null);
  useBackHandler(!!paymentToDelete, () => setPaymentToDelete(null), 'modal');
  const [deletingPayment, setDeletingPayment] = useState(false);
  const [editing, setEditing] = useState(false);
  const [hsnEditing, setHsnEditing] = useState(false);
  const [hsnDrafts, setHsnDrafts] = useState<string[]>(() => (bill.items ?? []).map(it => it.hsn_code ?? ''));
  const [hsnBusy, setHsnBusy] = useState(false);
  const [sendShopOpen, setSendShopOpen] = useState(false);
  const [deliveryBusy, setDeliveryBusy] = useState(false);
  const { sentInvoices } = useInterShop();
  const exchangeRecord = bill.type === 'SALE'
    ? sentInvoices.find(s => s.original_invoice_id === bill.id)
    : undefined;
  const raw = cache.rawBill(bill.id);
  const [remindOn, setRemindOn] = useState<string>(raw?.remind_on ?? '');
  const [lead, setLead] = useState<number>(raw?.remind_lead_days ?? 3);
  const [notes, setNotes] = useState<string>(raw?.notes ?? '');
  const [error, setError] = useState<string | null>(null);
  const [pdfStatus, setPdfStatus] = useState<string | null>(null);
  const [pdfFallback, setPdfFallback] = useState<PdfFallbackState | null>(null);
  const rs = (p: number) => formatPaiseToINR(p, true);
  const party = cache.rawParty(bill.party_id);
  const returnedQty: Record<string, number> = raw?.returned_qty ?? {};
  const canReturn = (bill.items ?? []).some((it, i) => it.quantity - (returnedQty[String(i)] ?? 0) > 0);
  const moneyMoved = bill.paid_paise > 0 || (bill.return_paise ?? 0) > 0;
  const incoming = bill.type === 'SALE';
  const credit = raw ? Math.max(0, -raw.amount_due) : 0;
  const st = statusOf(bill);
  const pct = (raw?.gst_bp ?? 0) / 100;
  const isInter = bill.igst_paise > 0 || raw?.tax_mode === 'INTER';

  const retTotal = bill.return_paise ?? 0;
  const billReturns = bill.returns ?? [];
  const retGoodsTotal = billReturns.length
    ? billReturns.reduce((s, r) => s + (r.taxable_paise ?? 0), 0)
    : (bill.grand_total_paise > 0 ? Math.round((retTotal * bill.subtotal_paise) / bill.grand_total_paise) : retTotal);
  const retTaxTotal = Math.max(0, retTotal - retGoodsTotal);
  const retIgstTotal = billReturns.length
    ? billReturns.reduce((s, r) => s + (r.igst_paise ?? 0), 0)
    : (isInter ? retTaxTotal : 0);
  const retCgstTotal = billReturns.length
    ? billReturns.reduce((s, r) => s + (r.cgst_paise ?? 0), 0)
    : (isInter ? 0 : retTaxTotal - Math.floor(retTaxTotal / 2));
  const retSgstTotal = billReturns.length
    ? billReturns.reduce((s, r) => s + (r.sgst_paise ?? 0), 0)
    : (isInter ? 0 : Math.floor(retTaxTotal / 2));
  const netBillValue = Math.max(0, bill.grand_total_paise - retTotal);
  const netTaxable = Math.max(0, bill.subtotal_paise - retGoodsTotal);
  const netGst = Math.max(0, bill.tax_paise - retTaxTotal);

  const act = async (fn: () => Promise<unknown>) => {
    setError(null);
    try { await fn(); } catch (e: any) { setError(e.message); }
  };

  const row = (label: string, value: React.ReactNode, strong = false, testId?: string) => (
    <div data-testid={testId} className={`flex justify-between gap-3 ${strong ? 'text-lg font-bold text-slate-900' : 'text-base text-slate-700'}`}>
      <span>{label}</span><span className="text-right">{value}</span>
    </div>
  );

  return (
    <>
      <Sheet title={`${t(`kind_${bill.type}` as any)} #${bill.invoice_number}`} onClose={onClose} wide>
        <div className="p-4 sm:p-6 space-y-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-xl font-bold text-slate-900">{bill.party_name}</p>
              <p className="text-base text-slate-600">
                {bill.type === 'JOB_WORK'
                  ? `Customer · ${bill.party_phone || (bill as any).customer_phone || party?.phone || ''}`
                  : `${t(`type_${party?.type ?? bill.party_type}` as any)} · ${party?.phone ?? ''}`}
              </p>
              {bill.type !== 'JOB_WORK' && (
                <p className="text-sm text-slate-500">{party?.gstin ?? '—'} · {getStateByCode(party?.state_code ?? '')?.name ?? '—'}</p>
              )}
              <p className="text-base text-slate-700 mt-1">{t('date')}: <b>{fmtDate(bill.invoice_date)}</b>{bill.type !== 'JOB_WORK' ? ` · ${raw?.tax_mode === 'INTER' ? t('other_state') : t('same_state')}` : ''}</p>
            </div>
            <StatusBadge status={st} className="shrink-0" />
          </div>
          {error && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-base flex gap-2"><AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" /> {error}</div>
          )}

          {/* Items */}
          <div className="space-y-2">
            {bill.type === 'SALE' && !hsnEditing && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-500">Invoice Items</span>
                <button
                  type="button"
                  data-testid="edit-hsn-btn"
                  onClick={() => {
                    setHsnDrafts((bill.items ?? []).map(it => it.hsn_code ?? ''));
                    setError(null);
                    setHsnEditing(true);
                  }}
                  className="h-8 px-3 rounded-lg border border-indigo-200 bg-indigo-50 text-indigo-800 text-xs font-bold inline-flex items-center gap-1.5 hover:bg-indigo-100"
                >
                  <Pencil className="w-3.5 h-3.5" /> Edit HSN/SAC
                </button>
              </div>
            )}
            {hsnEditing && (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-1">
                <p className="font-bold">Editing HSN/SAC codes (Item descriptions, qty, rates, and tax amounts are preserved)</p>
                {(exchangeRecord || moneyMoved) && (
                  <p>This invoice has already been {exchangeRecord ? 'shared inter-shop' : 'settled/returned'}. Totals and recorded GST remain unchanged; the correction is logged in the audit trail.</p>
                )}
              </div>
            )}
            <div className="overflow-x-auto rounded-2xl border border-slate-200" data-no-swipe>
              <table className="min-w-full">
                <thead className="bg-slate-50 text-left text-sm text-slate-600">
                  <tr>
                    <th className="px-3 py-2">{t('item_name')}</th>
                    {bill.type !== 'JOB_WORK' && <th className="px-3 py-2">HSN/SAC</th>}
                    <th className="px-3 py-2 text-right">{t('qty')}</th>
                    <th className="px-3 py-2 text-right">{t('rate')}</th>
                    <th className="px-3 py-2 text-right">{t('line_total')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(bill.items ?? []).map((it, i) => {
                    const retCount = returnedQty[String(i)] ?? 0;
                    const retGoods = retCount * it.rate_paise;
                    const retGst = Math.round((retGoods * (raw?.gst_bp ?? 0)) / 10000);
                    const displayedHsn = hsnEditing ? (hsnDrafts[i] ?? '') : (it.hsn_code || '—');
                    return (
                      <tr key={it.id}>
                        <td className="px-3 py-2 text-base">
                          {it.item_name}
                          {retCount > 0 && (
                            <span className="block text-xs font-medium text-amber-800 mt-0.5">
                              Returned: {retCount} {retCount === 1 ? 'saree' : 'sarees'} · {rs(retGoods)}{pct > 0 ? ` + GST ${rs(retGst)}` : ''}
                            </span>
                          )}
                        </td>
                        {bill.type !== 'JOB_WORK' && (
                          <td className="px-3 py-2 text-sm font-mono text-slate-600 whitespace-nowrap">
                            {hsnEditing ? (
                              <input
                                type="text"
                                inputMode="numeric"
                                maxLength={8}
                                data-testid={`hsn-input-${i}`}
                                value={hsnDrafts[i] ?? ''}
                                placeholder="4-8 digits"
                                onChange={e => {
                                  const next = [...hsnDrafts];
                                  next[i] = e.target.value.replace(/\D/g, '').slice(0, 8);
                                  setHsnDrafts(next);
                                  setError(null);
                                }}
                                className="w-24 h-8 px-2 rounded-lg border border-indigo-300 bg-white text-xs font-mono text-slate-900 focus:border-indigo-600 focus:outline-none"
                              />
                            ) : (
                              <span data-testid={`hsn-value-${i}`}>{displayedHsn}</span>
                            )}
                          </td>
                        )}
                        <td className="px-3 py-2 text-base text-right">{it.quantity}</td>
                        <td className="px-3 py-2 text-base text-right whitespace-nowrap">{rs(it.rate_paise)}</td>
                        <td className="px-3 py-2 text-base text-right whitespace-nowrap font-semibold">{rs(it.amount_paise)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {hsnEditing && (
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  disabled={hsnBusy}
                  onClick={() => {
                    setHsnEditing(false);
                    setError(null);
                  }}
                  className="h-9 px-3.5 rounded-xl border border-slate-300 bg-white text-xs font-bold text-slate-700"
                >
                  {t('cancel')}
                </button>
                <button
                  type="button"
                  data-testid="save-hsn-btn"
                  disabled={hsnBusy}
                  onClick={() =>
                    act(async () => {
                      for (const code of hsnDrafts) {
                        const v = validateHsnSacCode(code);
                        if (!v.valid) throw new Error(v.error);
                      }
                      setHsnBusy(true);
                      try {
                        await api.updateSaleBillHsn(bill.id, hsnDrafts);
                        setHsnEditing(false);
                        setPdfStatus('HSN/SAC updated');
                      } finally {
                        setHsnBusy(false);
                      }
                    })
                  }
                  className="h-9 px-4 rounded-xl bg-indigo-700 text-white text-xs font-bold disabled:opacity-50"
                >
                  {hsnBusy ? 'Saving…' : 'Save HSN/SAC'}
                </button>
              </div>
            )}
          </div>

          {/* GST breakdown and dues (§10.3) */}
          <div className="space-y-1">
            {bill.type === 'JOB_WORK' && row('Total sarees', (bill.items ?? []).reduce((s, it) => s + (it.quantity || 0), 0))}
            {row(t('items_total'), rs(bill.subtotal_paise), false, 'bill-subtotal-line')}
            {isInter
              ? row(`IGST ${pct}%`, rs(bill.igst_paise), false, 'tax-line-igst')
              : <>{row(`CGST ${pct / 2}%`, rs(bill.cgst_paise), false, 'tax-line-cgst')}{row(`SGST ${pct / 2}%`, rs(bill.sgst_paise), false, 'tax-line-sgst')}</>}
            {row(t('bill_total'), rs(bill.grand_total_paise), true, 'bill-total-line')}
            {retTotal > 0 ? (
              <div className="pt-1.5 pb-1 border-y border-slate-100 space-y-1">
                {buildInvoiceReturnLines({
                  returns: billReturns,
                  returnTotalPaise: retTotal,
                  grandTotalPaise: bill.grand_total_paise,
                  subtotalPaise: bill.subtotal_paise,
                  isInterState: isInter,
                  gstPctLabel: String(pct),
                  formatDateFn: fmtDate
                }).map((rr, idx) => (
                  <React.Fragment key={idx}>
                    {row(rr.label, `− ${rs(Math.abs(rr.amountPaise))}`, false, rr.label.includes('GST') ? 'returns-tax-line' : undefined)}
                  </React.Fragment>
                ))}
                {row('Net bill value', rs(netBillValue), true)}
                <p className="text-xs text-slate-500 text-right">
                  Net taxable value {rs(netTaxable)} · Net GST {rs(netGst)}
                </p>
              </div>
            ) : (
              row(t('returned'), `− ${rs(0)}`)
            )}
            {row(t('paid'), `− ${rs(bill.paid_paise)}`)}
            {(() => {
              const bal = computeInvoiceBalanceLine({
                grandTotalPaise: bill.grand_total_paise,
                returnTotalPaise: retTotal,
                paidPaise: bill.paid_paise,
                kind: bill.type
              });
              return bal.isRefundCredit
                ? row(bal.label, <span className="text-indigo-700 font-bold">{rs(bal.amountPaise)}</span>, true)
                : row(t('remaining'), rs(bill.pending_paise), true);
            })()}
            {raw?.remind_on && row(t('reminder'), `${fmtDate(raw.remind_on)} · ${raw.remind_lead_days ? t('days_before', { n: raw.remind_lead_days }) : t('on_the_day')}`)}
            {raw?.notes && row(t('notes'), raw.notes)}
            <p className="pt-1 text-sm text-slate-500">{t('created_on', { date: fmt(bill.created_at) })} · {t('updated_on', { date: fmt(bill.updated_at) })}</p>
          </div>

          {/* Payments */}
          {!!bill.payments?.length && (
            <section>
              <h3 className="text-base font-bold text-slate-900 mb-2">{t('money_list')}</h3>
              <div className="space-y-2">
                {bill.payments.map(p => {
                  const isClearedCheque = p.payment_mode === 'CHEQUE' && p.clearing_status === 'CLEARED';
                  return (
                  <div key={p.id} className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="flex justify-between items-start gap-2 text-base">
                      <span className="font-semibold">{t(`mode_${p.payment_mode}` as any)} · {fmtDate(p.payment_date)}</span>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="font-bold">{rs(p.amount_paise)}</span>
                        <button
                          type="button"
                          data-testid={`delete-payment-${p.id}`}
                          disabled={isClearedCheque}
                          title={isClearedCheque ? 'Cleared cheque payments cannot be deleted directly' : 'Delete payment transaction'}
                          onClick={() => setPaymentToDelete({ id: p.id, amount_paise: p.amount_paise })}
                          className="h-8 px-2.5 rounded-lg border border-rose-200 bg-white text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center gap-1"
                        >
                          <Trash2 className="w-3.5 h-3.5" /> Delete
                        </button>
                      </div>
                    </div>
                    <p className="text-sm text-slate-500">
                      {p.payment_mode === 'NEFT' && `UTR ${p.reference_number}`}
                      {p.payment_mode === 'CHEQUE' && `${t('cheque_no')} ${p.cheque_number ?? '—'} · ${t('deposit_date')} ${p.deposit_date ?? '—'}`}
                      {p.payment_mode === 'CASH' && `${t('collected_by')} ${p.collected_by ?? '—'}`}
                    </p>
                    {p.payment_mode === 'CHEQUE' && p.clearing_status === 'PENDING' && (
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <span className="text-sm text-amber-800 flex-1">{t('cheque_pending')}</span>
                        <button onClick={() => act(() => api.updateChequeStatus(p.id, { deposit_date: p.deposit_date ?? todayIST() }))} className="h-10 px-3 rounded-lg border-2 border-slate-300 text-sm font-bold">{t('deposit_date')}: {todayIST()}</button>
                        <button onClick={() => act(() => api.updateChequeStatus(p.id, { clearing_status: 'CLEARED', clearing_date: todayIST() }))} className="h-10 px-3 rounded-lg bg-emerald-700 text-white text-sm font-bold">{t('mark_cleared')}</button>
                        <button onClick={() => act(() => api.updateChequeStatus(p.id, { clearing_status: 'BOUNCED' }))} className="h-10 px-3 rounded-lg border-2 border-rose-300 text-rose-700 text-sm font-bold">{t('mark_bounced')}</button>
                      </div>
                    )}
                    {p.clearing_status === 'CLEARED' && <p className="text-sm font-semibold text-emerald-700">{t('mark_cleared')}</p>}
                    {p.clearing_status === 'BOUNCED' && <p className="text-sm font-bold text-rose-700">{t('mark_bounced')}</p>}
                  </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Returns */}
          {!!bill.returns?.length && (
            <section>
              <h3 className="text-base font-bold text-slate-900 mb-2">{t('returns_list')}</h3>
              <div className="space-y-2">
                {bill.returns.map(r => {
                  const rTax = r.tax_paise ?? ((r.cgst_paise ?? 0) + (r.sgst_paise ?? 0) + (r.igst_paise ?? 0));
                  const rGoods = r.taxable_paise ?? Math.max(0, r.amount_paise - rTax);
                  const itemsSummary = (r.items ?? []).map(it => `${it.qty} × ${it.name}`).join(', ');
                  const gstSplit = isInter
                    ? `GST ${rs(rTax)}`
                    : `GST ${rs(rTax)}${rTax > 0 ? ` (CGST ${rs(r.cgst_paise ?? 0)} + SGST ${rs(r.sgst_paise ?? 0)})` : ''}`;
                  return (
                    <div key={r.id} className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                      <div className="flex justify-between gap-2 text-sm text-slate-700">
                        <span className="font-semibold">
                          {fmtDate(r.return_date)}{r.reason ? ` · ${r.reason}` : ''}
                        </span>
                        <span className="font-bold text-slate-900 shrink-0">− {rs(r.amount_paise)}</span>
                      </div>
                      {itemsSummary && <p className="text-xs font-medium text-slate-800">{itemsSummary}</p>}
                      <p className="text-xs text-slate-600">
                        Goods {rs(rGoods)} · {gstSplit} · Total {rs(r.amount_paise)}
                      </p>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Edit where permitted: reminder and note only (amounts and GST snapshot are immutable). */}
          {editing && (
            <section className="p-3 rounded-2xl border-2 border-slate-200 space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <label className="text-base font-semibold">{t('remind_on')}
                  <input type="date" value={remindOn} onChange={e => setRemindOn(e.target.value)} className="mt-1 w-full h-12 px-3 rounded-xl border-2 border-slate-200" />
                </label>
                <label className="text-base font-semibold">{t('remind_before')}
                  <select value={lead} onChange={e => setLead(Number(e.target.value))} disabled={!remindOn} className="mt-1 w-full h-12 px-3 rounded-xl border-2 border-slate-200">
                    <option value={0}>{t('on_the_day')}</option><option value={1}>{t('one_day_before')}</option>
                    <option value={3}>{t('days_before', { n: 3 })}</option><option value={7}>{t('days_before', { n: 7 })}</option>
                  </select>
                </label>
              </div>
              <label className="block text-base font-semibold">{t('notes')}
                <input value={notes} onChange={e => setNotes(e.target.value)} className="mt-1 w-full h-12 px-3 rounded-xl border-2 border-slate-200" />
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button onClick={() => setEditing(false)} className="h-12 rounded-xl border-2 border-slate-300 font-bold">{t('cancel')}</button>
                <button onClick={() => act(async () => { await api.updateBillReminder(bill.id, remindOn || null, remindOn ? lead : null, notes.trim() || null); setEditing(false); })}
                  className="h-12 rounded-xl bg-indigo-700 text-white font-bold">{t('save')}</button>
              </div>
            </section>
          )}

          {/* Actions */}
          <div className="space-y-2">
            {bill.pending_paise > 0 && (
              <button onClick={() => { onClose(); shell.openPayment(bill.id); }}
                className={`w-full h-14 rounded-2xl text-white text-lg font-bold ${incoming ? 'bg-emerald-700' : 'bg-rose-700'}`}>
                {incoming ? t('got_money') : t('gave_money')}
              </button>
            )}
            {pdfFallback && <PdfFallbackBar fallback={pdfFallback} />}
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              <button onClick={() => shop && act(() => openBillPdf(shop, bill, { onStatus: setPdfStatus, onFallback: setPdfFallback, onError: setError }))} className="h-12 rounded-xl border-2 border-slate-300 text-base font-bold flex items-center justify-center gap-2"><FileText className="w-5 h-5" /> {pdfStatus ? 'Preparing…' : t('view_pdf')}</button>
              <button onClick={() => shop && act(() => shareBillPdf(shop, bill))} className="h-12 rounded-xl border-2 border-slate-300 text-base font-bold flex items-center justify-center gap-2"><Share2 className="w-5 h-5" /> {t('share')}</button>
              <button onClick={() => {
                if (!whatsappEnabled) { setError(FEATURE_DISABLED_MESSAGE); return; }
                if (shop) act(() => shareBillOnWhatsApp(shop, bill, party?.phone));
              }} className="h-12 rounded-xl bg-[#25D366] text-white text-base font-bold flex items-center justify-center gap-2"><MessageCircle className="w-5 h-5" /> {t('whatsapp')}</button>
              {canReturn && (
                <button onClick={() => setReturnOpen(true)} className="h-12 rounded-xl border-2 border-slate-300 text-base font-bold flex items-center justify-center gap-2"><Undo2 className="w-5 h-5" /> {t('return_goods')}</button>
              )}
              <button onClick={() => { onClose(); navigate(`/ledger?party=${bill.party_id}`); }} className="h-12 rounded-xl border-2 border-slate-300 text-base font-bold flex items-center justify-center gap-2"><BookOpen className="w-5 h-5" /> {t('open_ledger')}</button>
              <button onClick={() => setEditing(true)} className="h-12 rounded-xl border-2 border-slate-300 text-base font-bold flex items-center justify-center gap-2"><Pencil className="w-5 h-5" /> {t('edit')}</button>
              {bill.type === 'SALE' && exchangeRecord && (
                <button
                  type="button"
                  data-testid="send-to-yorledger-shop-btn"
                  onClick={() => setSendShopOpen(true)}
                  className="h-12 rounded-xl bg-indigo-50 border-2 border-indigo-200 text-indigo-800 text-sm font-bold flex items-center justify-center gap-2 col-span-2 sm:col-span-3"
                >
                  <Send className="w-4 h-4" />
                  Inter-Shop: {exchangeRecord.status.replace('_', ' ')} ({exchangeRecord.buyer_shop_name_snapshot})
                </button>
              )}
              {bill.type === 'SALE' && !exchangeRecord && party?.gstin && (
                <button
                  type="button"
                  data-testid="retry-auto-delivery-btn"
                  disabled={deliveryBusy}
                  onClick={async () => {
                    if (!shop) return;
                    setDeliveryBusy(true);
                    setError(null);
                    const res = await autoDeliverSaleInvoice({
                      sellerShopId: shop.id,
                      billId: bill.id,
                      buyerGstin: party.gstin,
                      sellerShop: shop,
                      bill,
                    });
                    setDeliveryBusy(false);
                    if (res.status === 'FAILED') setError(res.error);
                    if (res.status === 'NOT_REGISTERED') setPdfStatus(res.message);
                  }}
                  className="h-12 rounded-xl border-2 border-indigo-200 bg-indigo-50 text-indigo-800 text-sm font-bold flex items-center justify-center gap-2 col-span-2 sm:col-span-3 disabled:opacity-50"
                >
                  <Send className="w-4 h-4" />
                  {deliveryBusy ? 'Checking Buyer Registration…' : 'Check / Deliver to Registered YorLedger Shop'}
                </button>
              )}
              {raw?.exchange_id && (
                <button
                  type="button"
                  onClick={() => { onClose(); navigate(`/received-bills?exchange=${raw.exchange_id}`); }}
                  className="h-12 rounded-xl border-2 border-indigo-200 bg-indigo-50 text-indigo-800 text-sm font-bold flex items-center justify-center gap-2 col-span-2 sm:col-span-3"
                >
                  <FileText className="w-4 h-4" /> View Original Received Invoice
                </button>
              )}
            </div>
            {/* Owner public QR / link controls */}
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-500">Public invoice link</span>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => act(async () => {
                    const url = await api.ensureInvoiceLink(bill.id);
                    await navigator.clipboard?.writeText(url);
                  })}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-100 inline-flex items-center gap-1"
                >
                  <Link2 className="w-3.5 h-3.5" /> Copy link
                </button>
                <button
                  type="button"
                  onClick={() => act(async () => {
                    const url = await api.regenerateInvoiceLink(bill.id);
                    await navigator.clipboard?.writeText(url);
                  })}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-100 inline-flex items-center gap-1"
                >
                  <RefreshCw className="w-3.5 h-3.5" /> Regenerate link
                </button>
                <button
                  type="button"
                  onClick={() => act(async () => {
                    await api.disableInvoiceLink(bill.id);
                  })}
                  className="px-2.5 py-1.5 rounded-lg border border-rose-200 bg-white text-xs font-semibold text-rose-600 hover:bg-rose-50 inline-flex items-center gap-1"
                >
                  <Ban className="w-3.5 h-3.5" /> Disable link
                </button>
              </div>
            </div>
            {!moneyMoved && (confirmDelete ? (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 space-y-2">
                <p className="text-base text-rose-900">{t('confirm_delete')}</p>
                <div className="grid grid-cols-2 gap-2">
                  <button onClick={() => setConfirmDelete(false)} className="h-12 rounded-xl border-2 border-slate-300 text-base font-bold">{t('cancel')}</button>
                  <button onClick={() => act(async () => { await api.deleteBill(bill.id); onClose(); })} className="h-12 rounded-xl bg-rose-700 text-white text-base font-bold">{t('delete_bill')}</button>
                </div>
              </div>
            ) : (
              <button onClick={() => setConfirmDelete(true)} className="w-full h-12 rounded-xl text-base font-semibold text-rose-700 flex items-center justify-center gap-2"><Trash2 className="w-5 h-5" /> {t('delete_bill')}</button>
            ))}
            {moneyMoved && <p className="text-sm text-slate-500 text-center">{t('cannot_delete')}</p>}
          </div>
        </div>
      </Sheet>
      <AddReturnModal isOpen={returnOpen} onClose={() => setReturnOpen(false)} onSuccess={() => undefined} transaction={bill} />
      <SendInvoiceModal isOpen={sendShopOpen} onClose={() => setSendShopOpen(false)} bill={bill} />
      {paymentToDelete && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-payment-title"
          className="fixed inset-0 z-[60] bg-slate-900/60 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md rounded-2xl bg-white border border-slate-200 shadow-2xl p-5 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-full bg-rose-100 text-rose-700 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 id="delete-payment-title" className="text-lg font-bold text-slate-900">
                  Delete Payment Transaction?
                </h3>
                <p className="mt-1 text-sm text-slate-600">
                  Are you sure you want to delete this payment of <strong className="text-slate-900">{rs(paymentToDelete.amount_paise)}</strong>? This will update the paid amount, remaining balance, cash/bank records, and party ledger.
                </p>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                disabled={deletingPayment}
                onClick={() => setPaymentToDelete(null)}
                className="h-11 rounded-xl border-2 border-slate-300 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingPayment}
                onClick={() => act(async () => {
                  setDeletingPayment(true);
                  try {
                    await api.deletePayment(bill.id, paymentToDelete.id);
                    setPaymentToDelete(null);
                  } finally {
                    setDeletingPayment(false);
                  }
                })}
                className="h-11 rounded-xl bg-rose-700 hover:bg-rose-800 text-white text-sm font-bold disabled:opacity-60"
              >
                {deletingPayment ? 'Deleting…' : 'Delete Payment'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
