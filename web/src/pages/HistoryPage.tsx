import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Search, SlidersHorizontal, Share2, Loader2 } from 'lucide-react';
import { formatPaiseToINR } from '@yorbalance/shared';
import { useAuth } from '../context/AuthContext';
import { shareBillsPdf } from '../lib/pdf';
import { Sheet } from '../components/ui/Sheet';
import { useI18n } from '../i18n';
import { api } from '../lib/api';
import { useLive } from '../lib/useLiveData';
import { TransactionsTable, TxRow } from '../components/simple/TransactionsTable';
import { BillDetailsSheet } from '../components/simple/BillDetailsSheet';
import { FeatureBlockedNotice, useFeature } from '../components/ui/FeatureGate';
import { useBackHandler } from '../context/BackNavigationContext';

const KINDS = ['ALL', 'SALE', 'PURCHASE', 'JOB_WORK', 'PAYMENT', 'RETURN'] as const;
const STATUSES = ['ALL', 'PENDING', 'PARTIAL', 'OVERDUE', 'SETTLED'] as const;
const PAGE = 50;

/** §9 History: every bill, payment and return, with search, filters, pagination and details. */
export const HistoryPage: React.FC = () => {
  const { t, fmtDate } = useI18n();
  const [params, setParams] = useSearchParams();
  const [kind, setKind] = useState<typeof KINDS[number]>('ALL');
  const [q, setQ] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [partyId, setPartyId] = useState(params.get('party') ?? '');
  const [status, setStatus] = useState<typeof STATUSES[number]>('ALL');
  const [minAmt, setMinAmt] = useState('');
  const [maxAmt, setMaxAmt] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  useBackHandler(showFilters, () => setShowFilters(false), 'overlay');
  const [shown, setShown] = useState(PAGE);
  const [shareOpen, setShareOpen] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [sharing, setSharing] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const tableScrollRef = useRef<HTMLDivElement>(null);
  const { shop } = useAuth();
  const dataExportEnabled = useFeature('data_export');
  const openId = params.get('bill');

  // Reset table scroll to top when filter, search, or tab changes (preserve when opening/closing View sheet)
  useEffect(() => {
    if (tableScrollRef.current) tableScrollRef.current.scrollTop = 0;
  }, [kind, q, from, to, partyId, status, minAmt, maxAmt]);

  const { data: partyData } = useLive(() => api.getParties(), []);
  const { data } = useLive(
    () => api.getHistory({
      type: kind as any, search: q || undefined, startDate: from || undefined, endDate: to || undefined,
      partyId: partyId || undefined, minAmount: minAmt ? Number(minAmt) : undefined, maxAmount: maxAmt ? Number(maxAmt) : undefined,
      limit: 100000
    }),
    [kind, q, from, to, partyId, minAmt, maxAmt]
  );
  const { data: openBill } = useLive(
    () => (openId ? api.getHistoryDetails(openId).then(r => r.transaction).catch(() => null) : Promise.resolve(null)),
    [openId]
  );

  // Payment status applies to bills (payments and returns have no due).
  const rows: TxRow[] = useMemo(() => {
    const all = (data?.transactions ?? []) as TxRow[];
    return status === 'ALL' ? all : all.filter(r => r.item_kind === 'TRANSACTION' && r.status === status);
  }, [data, status]);
  const page = rows.slice(0, shown);

  // §14.7 share one, many or all bills (of the current filter) as one PDF.
  const shareable = rows.filter(r => r.item_kind === 'TRANSACTION');
  const doShare = async () => {
    if (!shop || !picked.size) return;
    setSharing(true);
    try {
      const bills = await Promise.all([...picked].map(id => api.getHistoryDetails(id).then(r => r.transaction)));
      bills.sort((a, b) => a.invoice_date.localeCompare(b.invoice_date));
      await shareBillsPdf(shop, bills);
      setShareOpen(false);
    } finally {
      setSharing(false);
    }
  };

  const open = (r: TxRow) => {
    const next = new URLSearchParams(params);
    next.set('bill', r.item_kind && r.item_kind !== 'TRANSACTION' ? (r.transaction_id ?? r.id) : r.id);
    setParams(next, { replace: true });
  };
  const close = () => { const next = new URLSearchParams(params); next.delete('bill'); setParams(next, { replace: true }); };
  const active = [from, to, partyId, status !== 'ALL' ? status : '', minAmt, maxAmt].filter(Boolean).length;
  const clear = () => { setFrom(''); setTo(''); setPartyId(''); setStatus('ALL'); setMinAmt(''); setMaxAmt(''); };
  const field = 'w-full h-12 px-3 rounded-xl border-2 border-slate-200 bg-white text-base focus:border-indigo-600 focus:outline-none';

  return (
    <div className="md:flex-1 md:min-h-0 flex flex-col gap-3 md:overflow-hidden">
      <div className="shrink-0 space-y-3">
        <h1 className="text-2xl font-bold text-slate-900">{t('nav_history')}</h1>

        <div className="flex gap-2 overflow-x-auto pb-1 -mx-1 px-1">
          {KINDS.map(k => (
            <button key={k} onClick={() => { setKind(k); setShown(PAGE); }}
              className={`h-10 px-3.5 shrink-0 rounded-full text-sm font-semibold ${kind === k ? 'bg-indigo-700 text-white' : 'bg-white border-2 border-slate-200 text-slate-700'}`}>
              {k === 'ALL' ? t('kinds_ALL') : t(`kind_${k}` as any)}
            </button>
          ))}
        </div>

        <div className="flex gap-2">
          <div className="relative flex-1 min-w-0">
            <Search className="w-5 h-5 absolute left-3 top-3 text-slate-400" />
            <input value={q} onChange={e => { setQ(e.target.value); setShown(PAGE); }} placeholder={`${t('search_party')} / ${t('bill_no')}`} className={`${field} h-11 pl-10`} />
          </div>
          <button onClick={() => setShowFilters(!showFilters)} aria-expanded={showFilters}
            className={`h-11 px-3.5 shrink-0 rounded-xl border-2 text-sm font-semibold flex items-center gap-2 ${active ? 'border-indigo-600 bg-indigo-50 text-indigo-800' : 'border-slate-200 bg-white'}`}>
            <SlidersHorizontal className="w-4 h-4" /> {t('filters')}{active ? ` (${active})` : ''}
          </button>
        </div>

        {showFilters && (
          <div className="rounded-2xl bg-white border border-slate-200 p-3 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            <label className="text-sm font-semibold">{t('from_date')}<input type="date" value={from} onChange={e => setFrom(e.target.value)} className={`${field} mt-1`} /></label>
            <label className="text-sm font-semibold">{t('to_date')}<input type="date" value={to} onChange={e => setTo(e.target.value)} className={`${field} mt-1`} /></label>
            <label className="text-sm font-semibold">{t('party_filter')}
              <select value={partyId} onChange={e => setPartyId(e.target.value)} className={`${field} mt-1`}>
                <option value="">{t('any')}</option>
                {(partyData?.parties ?? []).slice().sort((a, b) => a.name.localeCompare(b.name)).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </label>
            <label className="text-sm font-semibold">{t('payment_status')}
              <select value={status} onChange={e => setStatus(e.target.value as any)} className={`${field} mt-1`}>
                {STATUSES.map(s => <option key={s} value={s}>{s === 'ALL' ? t('any') : t(`status_${s}` as any)}</option>)}
              </select>
            </label>
            <label className="text-sm font-semibold">{t('amount_from')}<input inputMode="numeric" value={minAmt} onChange={e => setMinAmt(e.target.value.replace(/\D/g, ''))} className={`${field} mt-1`} /></label>
            <label className="text-sm font-semibold">{t('amount_to')}<input inputMode="numeric" value={maxAmt} onChange={e => setMaxAmt(e.target.value.replace(/\D/g, ''))} className={`${field} mt-1`} /></label>
            {!!active && <button onClick={clear} className="h-11 rounded-xl border-2 border-slate-200 text-sm font-semibold sm:col-span-2 lg:col-span-3">{t('clear_filters')}</button>}
          </div>
        )}

        {data && (
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm text-slate-600">{t('results_count', { n: rows.length })}</p>
            {!!shareable.length && (
              <button onClick={() => { setPicked(new Set()); setShareOpen(true); }}
                className="h-10 px-3.5 rounded-xl border-2 border-slate-200 bg-white text-sm font-semibold flex items-center gap-2">
                <Share2 className="w-4 h-4" /> {t('share_bills')}
              </button>
            )}
          </div>
        )}
      </div>

      {data === null && <p className="py-8 text-center text-base text-slate-500">{t('loading')}</p>}
      {data && !rows.length && <p className="py-10 text-center text-lg text-slate-500">{t('no_bills')}</p>}

      {/* Only scroll container: table area fills remaining height */}
      {page.length > 0 && (
        <TransactionsTable
          fillHeight
          scrollRef={tableScrollRef}
          rows={page}
          onOpen={open}
          detailed={kind !== 'JOB_WORK'}
          isJobWork={kind === 'JOB_WORK'}
          expandedId={expandedId}
          onToggleExpand={id => setExpandedId(prev => (prev === id ? null : id))}
          footer={rows.length > shown ? (
            <div className="p-3 border-t border-slate-100">
              <button onClick={() => setShown(shown + PAGE)} className="w-full h-11 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200 text-sm font-semibold text-slate-700">
                {t('show_more')} ({shown} / {rows.length})
              </button>
            </div>
          ) : undefined}
        />
      )}

      {openBill && <BillDetailsSheet bill={openBill} onClose={close} />}

      {shareOpen && (
        <Sheet title={t('share_bills')} onClose={() => setShareOpen(false)}>
          {!dataExportEnabled ? (
            <div className="p-4">
              <FeatureBlockedNotice title={t('share_bills')} />
            </div>
          ) : (
          <div className="p-4 space-y-3">
            <p className="text-base text-slate-600">{t('choose_bills')}</p>
            <label className="flex items-center gap-3 min-h-12 px-2 rounded-xl bg-slate-50 cursor-pointer">
              <input type="checkbox" className="w-6 h-6 accent-indigo-700" checked={picked.size === shareable.length}
                onChange={e => setPicked(e.target.checked ? new Set(shareable.map(r => r.id)) : new Set())} />
              <span className="text-base font-semibold">{t('select_all')} ({shareable.length})</span>
            </label>
            <div className="max-h-[50vh] overflow-y-auto divide-y divide-slate-100">
              {shareable.map(r => (
                <label key={r.id} className="flex items-center gap-3 min-h-12 px-2 py-2 cursor-pointer">
                  <input type="checkbox" className="w-6 h-6 accent-indigo-700" checked={picked.has(r.id)}
                    onChange={e => { const n = new Set(picked); if (e.target.checked) n.add(r.id); else n.delete(r.id); setPicked(n); }} />
                  <span className="flex-1 min-w-0">
                    <span className="block text-base font-semibold truncate">{r.party_name}</span>
                    <span className="block text-sm text-slate-500">{t(`kind_${r.type}` as any)} · #{r.invoice_number} · {fmtDate(r.invoice_date)}</span>
                  </span>
                  <span className="text-base font-semibold">{formatPaiseToINR(r.grand_total_paise, true)}</span>
                </label>
              ))}
            </div>
            <button onClick={doShare} disabled={!picked.size || sharing}
              className="w-full h-14 rounded-2xl bg-indigo-700 text-white text-lg font-bold flex items-center justify-center gap-2 disabled:opacity-60">
              {sharing ? <Loader2 className="w-6 h-6 animate-spin" /> : <Share2 className="w-6 h-6" />} {t('share_selected', { n: picked.size })}
            </button>
          </div>
          )}
        </Sheet>
      )}
    </div>
  );
};
