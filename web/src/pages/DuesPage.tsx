import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Search, MessageCircle, SlidersHorizontal } from 'lucide-react';
import { formatPaiseToINR } from '@yorbalance/shared';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../i18n';
import { api } from '../lib/api';
import { useLive } from '../lib/useLiveData';
import { useShell } from '../components/layout/AppShell';
import { statusOf } from '../components/simple/BillRow';
import { StatusBadge } from '../components/ui/StatusBadge';
import { openWhatsApp, reminderMessage } from '../lib/whatsapp';
import { FeatureBlockedNotice, useFeature } from '../components/ui/FeatureGate';
import { useBackHandler } from '../context/BackNavigationContext';

type Tab = 'pending' | 'completed';
type Dir = 'all' | 'collect' | 'pay';

/**
 * §10 Dues. Amount due = grand total − returns − payments (original total never changes).
 * SALE → Collect; PURCHASE / JOB_WORK → Pay. Pending: due > 0. Completed: due ≤ 0.
 * Partial / Overdue are display labels only; overdue needs a due (reminder) date in the past.
 */
export const DuesPage: React.FC = () => {
  const { t, fmtDate } = useI18n();
  const { shop } = useAuth();
  const customerDuesEnabled = useFeature('customer_outstanding');
  const supplierDuesEnabled = useFeature('supplier_outstanding');
  const shell = useShell();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const legacy = params.get('tab'); // Dashboard links: ?tab=collect | pay
  const tab: Tab = legacy === 'completed' || legacy === 'done' ? 'completed' : 'pending';
  const [dir, setDir] = useState<Dir>(legacy === 'collect' ? 'collect' : legacy === 'pay' ? 'pay' : 'all');
  const [q, setQ] = useState('');
  const [partyId, setPartyId] = useState('');
  const [billFrom, setBillFrom] = useState('');
  const [billTo, setBillTo] = useState('');
  const [dueFrom, setDueFrom] = useState('');
  const [dueTo, setDueTo] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  useBackHandler(showFilters, () => setShowFilters(false), 'overlay');
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 25;
  const listScrollRef = useRef<HTMLDivElement>(null);
  const rs = (p: number) => formatPaiseToINR(p, true);

  useEffect(() => {
    setPage(1);
    if (listScrollRef.current) listScrollRef.current.scrollTop = 0;
  }, [tab, dir, q, partyId, billFrom, billTo, dueFrom, dueTo]);

  const { data: bills } = useLive(() => api.getAllBills(), []);
  const { data: partyData } = useLive(() => api.getParties(), []);
  const parties = partyData?.parties ?? [];
  const phoneOf = useMemo(() => new Map(parties.map(p => [p.id, p.phone])), [parties]);

  // §10.2 summary cards: net receivable/payable per party (unused return/advance credit reduces party dues) and overdue totals.
  const summary = useMemo(() => {
    const byParty = new Map<string, { saleNet: number; purNet: number; odRec: number; odPay: number }>();
    for (const b of bills ?? []) {
      const due = b.grand_total_paise - (b.return_paise ?? 0) - b.paid_paise;
      const cur = byParty.get(b.party_id) ?? { saleNet: 0, purNet: 0, odRec: 0, odPay: 0 };
      const late = b.pending_paise > 0 && statusOf(b) === 'OVERDUE';
      if (b.type === 'SALE') {
        cur.saleNet += due;
        if (late) cur.odRec += b.pending_paise;
      } else {
        cur.purNet += due;
        if (late) cur.odPay += b.pending_paise;
      }
      byParty.set(b.party_id, cur);
    }
    let rec = 0, pay = 0, odRec = 0, odPay = 0;
    for (const v of byParty.values()) {
      const netSale = Math.max(0, v.saleNet);
      const netPur = Math.max(0, v.purNet);
      rec += netSale;
      pay += netPur;
      odRec += Math.min(netSale, v.odRec);
      odPay += Math.min(netPur, v.odPay);
    }
    return { rec, pay, odRec, odPay };
  }, [bills]);

  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const digits = needle.replace(/\D/g, '');
    return (bills ?? [])
      .filter(b => (tab === 'pending' ? b.pending_paise > 0 : b.pending_paise <= 0))
      .filter(b => dir === 'all' || (dir === 'collect' ? b.type === 'SALE' : b.type !== 'SALE'))
      .filter(b => !partyId || b.party_id === partyId)
      .filter(b => (!billFrom || b.invoice_date >= billFrom) && (!billTo || b.invoice_date <= billTo))
      .filter(b => (!dueFrom || (b.due_date ?? '') >= dueFrom) && (!dueTo || (!!b.due_date && b.due_date <= dueTo)))
      .filter(b => !needle || b.party_name.toLowerCase().includes(needle) || b.invoice_number.includes(needle) ||
        (digits.length >= 3 && (phoneOf.get(b.party_id) ?? '').includes(digits)))
      .sort((a, b) => {
        const la = statusOf(a) === 'OVERDUE' ? 0 : 1, lb = statusOf(b) === 'OVERDUE' ? 0 : 1;
        return tab === 'completed' ? b.invoice_date.localeCompare(a.invoice_date) : la - lb || a.invoice_date.localeCompare(b.invoice_date);
      });
  }, [bills, tab, dir, partyId, billFrom, billTo, dueFrom, dueTo, q, phoneOf]);

  const setTab = (x: Tab) => setParams(x === 'completed' ? { tab: 'completed' } : {}, { replace: true });
  const activeFilters = [partyId, billFrom, billTo, dueFrom, dueTo].filter(Boolean).length;
  const field = 'w-full h-12 px-3 rounded-xl border-2 border-slate-200 bg-white text-base focus:border-indigo-600 focus:outline-none';
  const cards = [
    { label: t('total_receivable'), v: summary.rec, amtCls: 'text-emerald-700' },
    { label: t('total_payable'), v: summary.pay, amtCls: 'text-rose-700' },
    { label: t('overdue_receivable'), v: summary.odRec, amtCls: 'text-amber-700' },
    { label: t('overdue_payable'), v: summary.odPay, amtCls: 'text-amber-700' }
  ];

  return (
    <div className="md:flex-1 md:min-h-0 flex flex-col gap-2.5 md:overflow-hidden min-w-0">
      {!customerDuesEnabled && !supplierDuesEnabled ? (
        <FeatureBlockedNotice title={t('nav_dues')} />
      ) : (
      <>
      <div className="shrink-0 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900">{t('nav_dues')}</h1>
        </div>

        {/* One compact row of 4 neutral white KPI cards with coloured amount */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
          {cards.map(c => (
            <div key={c.label} className="rounded-xl border border-slate-200 bg-white px-3 py-2">
              <p className="text-xs font-semibold text-slate-500 truncate">{c.label}</p>
              <p className={`text-base sm:text-lg font-extrabold tabular-nums truncate ${c.amtCls}`}>{bills ? rs(c.v) : '…'}</p>
            </div>
          ))}
        </div>

        {/* One row of tabs + direction pills */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="grid grid-cols-2 gap-1.5 min-w-[220px]" role="tablist">
            {(['pending', 'completed'] as Tab[]).map(x => (
              <button key={x} role="tab" aria-selected={tab === x} onClick={() => setTab(x)}
                className={`h-9 px-3 rounded-xl text-sm font-bold ${tab === x ? 'bg-indigo-700 text-white' : 'bg-white border border-slate-200 text-slate-700'}`}>
                {x === 'pending' ? t('tab_pending') : t('tab_completed')}
              </button>
            ))}
          </div>

          <div className="flex gap-1.5 overflow-x-auto">
            {(['all', 'collect', 'pay'] as Dir[]).map(d => (
              <button key={d} onClick={() => setDir(d)}
                className={`h-9 px-3.5 shrink-0 rounded-full text-sm font-semibold ${dir === d ? 'bg-slate-800 text-white' : 'bg-white border border-slate-200 text-slate-700'}`}>
                {d === 'all' ? t('dir_all') : d === 'collect' ? t('tab_collect') : t('tab_pay')}
              </button>
            ))}
          </div>
        </div>

        {/* One row of search + Filters */}
        <div className="flex gap-2">
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 absolute left-3 top-3 text-slate-400" />
            <input value={q} onChange={e => setQ(e.target.value)} placeholder={`${t('search_party')} / ${t('bill_no')}`} className={`${field} h-10 pl-9 text-sm`} />
          </div>
          <button onClick={() => setShowFilters(!showFilters)} aria-expanded={showFilters}
            className={`h-10 px-3.5 shrink-0 rounded-xl border text-sm font-semibold flex items-center gap-2 ${activeFilters ? 'border-indigo-600 bg-indigo-50 text-indigo-800' : 'border-slate-200 bg-white'}`}>
            <SlidersHorizontal className="w-4 h-4" /> {t('filters')}{activeFilters ? ` (${activeFilters})` : ''}
          </button>
        </div>
        {showFilters && (
          <div className="rounded-2xl bg-white border border-slate-200 p-3 grid gap-2.5 sm:grid-cols-2">
            <label className="text-sm font-semibold sm:col-span-2">{t('party_filter')}
              <select value={partyId} onChange={e => setPartyId(e.target.value)} className={`${field} mt-1`}>
                <option value="">{t('any')}</option>
                {parties.slice().sort((a, b) => a.name.localeCompare(b.name)).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </label>
            <label className="text-sm font-semibold">{t('bill_date_range')} · {t('from_date')}<input type="date" value={billFrom} onChange={e => setBillFrom(e.target.value)} className={`${field} mt-1`} /></label>
            <label className="text-sm font-semibold">{t('bill_date_range')} · {t('to_date')}<input type="date" value={billTo} onChange={e => setBillTo(e.target.value)} className={`${field} mt-1`} /></label>
            <label className="text-sm font-semibold">{t('due_date_range')} · {t('from_date')}<input type="date" value={dueFrom} onChange={e => setDueFrom(e.target.value)} className={`${field} mt-1`} /></label>
            <label className="text-sm font-semibold">{t('due_date_range')} · {t('to_date')}<input type="date" value={dueTo} onChange={e => setDueTo(e.target.value)} className={`${field} mt-1`} /></label>
            {!!activeFilters && (
              <button onClick={() => { setPartyId(''); setBillFrom(''); setBillTo(''); setDueFrom(''); setDueTo(''); }}
                className="h-11 rounded-xl border-2 border-slate-200 text-sm font-semibold sm:col-span-2">{t('clear_filters')}</button>
            )}
          </div>
        )}
      </div>

      {bills === null && <p className="py-8 text-center text-base text-slate-500">{t('loading')}</p>}
      {bills && !list.length && <p className="py-10 text-center text-lg text-slate-500">{t('nothing_pending')}</p>}

      {list.length > 0 && (() => {
        const totalPages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
        const currentPage = Math.min(page, totalPages);
        const paged = list.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
        return (
          <div className="md:flex-1 md:min-h-0 flex flex-col min-w-0">
            <div ref={listScrollRef} className="md:flex-1 md:min-h-0 md:overflow-auto rounded-xl border border-slate-200 bg-white">
              {/* Desktop: Compact full-width ERP accounting table */}
              <table className="hidden md:table w-full border-collapse text-left" data-testid="dues-table">
                <thead className="sticky top-0 z-10 bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-600">
                  <tr>
                    <th className="px-3 py-2.5">Party Name / Bill Number</th>
                    <th className="px-3 py-2.5 whitespace-nowrap">Bill Date</th>
                    <th className="px-3 py-2.5 text-right whitespace-nowrap">Bill Amount</th>
                    <th className="px-3 py-2.5 text-right whitespace-nowrap">Returned</th>
                    <th className="px-3 py-2.5 text-right whitespace-nowrap">Paid</th>
                    <th className="px-3 py-2.5 text-right whitespace-nowrap">Balance Due</th>
                    <th className="px-3 py-2.5 text-center whitespace-nowrap">Status</th>
                    <th className="px-3 py-2.5 text-right whitespace-nowrap">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-[13px] text-slate-800">
                  {paged.map(b => {
                    const st = statusOf(b);
                    const collect = b.type === 'SALE';
                    const isOverdue = st === 'OVERDUE' && tab === 'pending';
                    const credit = b.grand_total_paise - (b.return_paise ?? 0) - b.paid_paise;
                    const retTaxPaise = (b.returns ?? []).reduce(
                      (s, r) => s + (r.tax_paise ?? ((r.cgst_paise ?? 0) + (r.sgst_paise ?? 0) + (r.igst_paise ?? 0))),
                      0
                    );
                    const lastPayDate = b.payments && b.payments.length > 0 ? b.payments[b.payments.length - 1].payment_date : null;
                    const dueDisplay = tab === 'pending' ? rs(b.pending_paise) : credit < 0 ? rs(-credit) : rs(0);
                    const dueCls =
                      tab === 'completed' && credit < 0
                        ? 'text-indigo-700'
                        : isOverdue
                          ? 'text-rose-600'
                          : tab === 'completed'
                            ? 'text-slate-500'
                            : collect
                              ? 'text-emerald-700'
                              : 'text-rose-700';

                    return (
                      <tr key={b.id} className="h-[58px] hover:bg-slate-50/80 transition-colors">
                        <td className="px-3 py-2 min-w-[200px] max-w-[280px]">
                          <button
                            type="button"
                            onClick={() => navigate(`/history?bill=${b.id}`)}
                            className="text-left w-full group"
                          >
                            <div className="font-semibold text-slate-900 group-hover:text-indigo-700 truncate">
                              {b.party_name}
                            </div>
                            <div className="text-[11px] text-slate-500 truncate">
                              {t(`kind_${b.type}` as any)} · #{b.invoice_number}
                              {b.due_date ? ` · Due ${fmtDate(b.due_date)}` : ''}
                            </div>
                          </button>
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap text-xs text-slate-600">
                          {fmtDate(b.invoice_date)}
                        </td>
                        <td className="px-3 py-2 text-right whitespace-nowrap font-medium tabular-nums text-slate-900">
                          {rs(b.grand_total_paise)}
                        </td>
                        <td className="px-3 py-2 text-right whitespace-nowrap tabular-nums text-slate-700">
                          <div>{rs(b.return_paise ?? 0)}</div>
                          {(b.return_paise ?? 0) > 0 && retTaxPaise > 0 && (
                            <div className="text-[10px] text-slate-400">incl. GST {rs(retTaxPaise)}</div>
                          )}
                        </td>
                        <td className="px-3 py-2 text-right whitespace-nowrap tabular-nums text-slate-700">
                          <div>{rs(b.paid_paise)}</div>
                          {lastPayDate && (
                            <div className="text-[10px] text-emerald-700" title={`${b.payments!.length} payment(s)`}>
                              {fmtDate(lastPayDate)}{b.payments!.length > 1 ? ` (${b.payments!.length})` : ''}
                            </div>
                          )}
                        </td>
                        <td className={`px-3 py-2 text-right whitespace-nowrap font-bold tabular-nums ${dueCls}`}>
                          <div>{dueDisplay}</div>
                          {tab === 'completed' && credit < 0 && (
                            <div className="text-[10px] font-medium text-indigo-600">Credit due</div>
                          )}
                        </td>
                        <td className="px-3 py-2 text-center whitespace-nowrap">
                          <StatusBadge status={st} />
                        </td>
                        <td className="px-3 py-2 text-right whitespace-nowrap">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {tab === 'pending' ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => shell.openPayment(b.id)}
                                  className={`h-7 px-2.5 rounded-lg text-white text-xs font-bold transition-colors ${
                                    collect ? 'bg-emerald-700 hover:bg-emerald-800' : 'bg-rose-700 hover:bg-rose-800'
                                  }`}
                                >
                                  {collect ? t('collect') : t('pay')}
                                </button>
                                {collect && phoneOf.get(b.party_id) && (
                                  <button
                                    type="button"
                                    onClick={() => openWhatsApp(phoneOf.get(b.party_id)!, reminderMessage(shop?.name ?? '', b.party_name, b))}
                                    title={t('remind')}
                                    aria-label={`${t('remind')} ${b.party_name}`}
                                    className="h-7 w-7 rounded-lg bg-[#25D366] hover:bg-[#1ebe5d] text-white inline-flex items-center justify-center"
                                  >
                                    <MessageCircle className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </>
                            ) : (
                              <button
                                type="button"
                                onClick={() => navigate(`/history?bill=${b.id}`)}
                                className="h-7 px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold"
                              >
                                Details
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>

              {/* Mobile: Compact stacked rows with same hierarchy (no 2-column card grid) */}
              <div className="md:hidden divide-y divide-slate-200" data-testid="dues-mobile-list">
                {paged.map(b => {
                  const st = statusOf(b);
                  const collect = b.type === 'SALE';
                  const isOverdue = st === 'OVERDUE' && tab === 'pending';
                  const credit = b.grand_total_paise - (b.return_paise ?? 0) - b.paid_paise;
                  const dueDisplay = tab === 'pending' ? rs(b.pending_paise) : credit < 0 ? rs(-credit) : rs(0);
                  const dueCls =
                    tab === 'completed' && credit < 0
                      ? 'text-indigo-700'
                      : isOverdue
                        ? 'text-rose-600'
                        : tab === 'completed'
                          ? 'text-slate-500'
                          : collect
                            ? 'text-emerald-700'
                            : 'text-rose-700';

                  return (
                    <div key={b.id} className="px-3 py-2.5 space-y-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => navigate(`/history?bill=${b.id}`)}
                          className="min-w-0 text-left flex-1"
                        >
                          <p className="text-sm font-bold text-slate-900 truncate">{b.party_name}</p>
                          <p className="text-[11px] text-slate-500 truncate">
                            {t(`kind_${b.type}` as any)} · #{b.invoice_number} · {fmtDate(b.invoice_date)}
                          </p>
                        </button>
                        <StatusBadge status={st} className="shrink-0" />
                      </div>

                      <div className="grid grid-cols-4 gap-1.5 text-[11px] text-slate-600">
                        <div>
                          <span className="text-slate-400 block">Bill</span>
                          <span className="font-semibold text-slate-800 tabular-nums">{rs(b.grand_total_paise)}</span>
                        </div>
                        <div>
                          <span className="text-slate-400 block">Ret</span>
                          <span className="font-semibold text-slate-800 tabular-nums">{rs(b.return_paise ?? 0)}</span>
                        </div>
                        <div>
                          <span className="text-slate-400 block">Paid</span>
                          <span className="font-semibold text-slate-800 tabular-nums">{rs(b.paid_paise)}</span>
                        </div>
                        <div className="text-right">
                          <span className="text-slate-400 block">Due</span>
                          <span className={`font-bold tabular-nums ${dueCls}`}>{dueDisplay}</span>
                        </div>
                      </div>

                      {tab === 'pending' && (
                        <div className="flex items-center justify-end gap-1.5 pt-0.5">
                          {collect && phoneOf.get(b.party_id) && (
                            <button
                              type="button"
                              onClick={() => openWhatsApp(phoneOf.get(b.party_id)!, reminderMessage(shop?.name ?? '', b.party_name, b))}
                              className="h-7 px-2.5 rounded-lg bg-[#25D366] text-white text-xs font-bold inline-flex items-center gap-1"
                            >
                              <MessageCircle className="w-3.5 h-3.5" /> {t('remind')}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => shell.openPayment(b.id)}
                            className={`h-7 px-3 rounded-lg text-white text-xs font-bold ${
                              collect ? 'bg-emerald-700' : 'bg-rose-700'
                            }`}
                          >
                            {collect ? t('collect') : t('pay')}
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {totalPages > 1 && (
              <div className="shrink-0 flex items-center justify-between pt-2 text-xs text-slate-600">
                <span>
                  Showing {(currentPage - 1) * PAGE_SIZE + 1}–{Math.min(currentPage * PAGE_SIZE, list.length)} of {list.length}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={currentPage <= 1}
                    onClick={() => setPage(p => Math.max(1, p - 1))}
                    className="h-7 px-2.5 rounded-lg border border-slate-200 bg-white font-semibold disabled:opacity-40"
                  >
                    Prev
                  </button>
                  <span className="px-2 font-semibold">
                    {currentPage} / {totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={currentPage >= totalPages}
                    onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                    className="h-7 px-2.5 rounded-lg border border-slate-200 bg-white font-semibold disabled:opacity-40"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </div>
        );
      })()}
      </>
      )}
    </div>
  );
};
