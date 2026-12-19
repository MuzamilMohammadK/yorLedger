import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  UserPlus, ShoppingBag, Truck, Scissors, Wallet, Camera, Receipt, IndianRupee,
  TrendingUp, AlertTriangle, Package, Landmark, Briefcase, Search, ArrowUpRight, BellRing
} from 'lucide-react';
import { DashboardPeriod, formatPaiseToINR } from '@yorbalance/shared';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../i18n';
import { api } from '../lib/api';
import { useLive } from '../lib/useLiveData';
import { useShell } from '../components/layout/AppShell';
import { DashboardCharts } from '../components/dashboard/DashboardCharts';
import { TallySection } from '../components/tally/TallySection';
import { EntryChecksCard } from '../components/checks/EntryChecksCard';
import { useFeature } from '../components/ui/FeatureGate';
import { todayIST } from '../lib/data/util';

const PERIODS: Array<{ id: DashboardPeriod; label: string }> = [
  { id: 'today', label: 'Today' },
  { id: 'yesterday', label: 'Yesterday' },
  { id: 'this_week', label: 'This week' },
  { id: 'this_month', label: 'This month' },
  { id: 'last_30_days', label: 'Last 30 days' },
  { id: 'this_quarter', label: 'This quarter' },
  { id: 'this_fy', label: 'This FY' },
  { id: 'last_fy', label: 'Last FY' },
  { id: 'all_time', label: 'All time' },
  { id: 'custom', label: 'Custom' }
];
const PERIOD_KEY = 'yorledger_dash_period';
const PAGE_SIZE = 10;

export const DashboardPage: React.FC = () => {
  const { shop } = useAuth();
  const canAccessTally = useFeature('stock_tally');
  const canAccessStock = useFeature('stock_management');
  const { t, fmtDate } = useI18n();
  const shell = useShell();
  const navigate = useNavigate();

  const [period, setPeriodState] = useState<DashboardPeriod>(() => {
    try {
      const saved = localStorage.getItem(PERIOD_KEY) as DashboardPeriod | null;
      return saved && PERIODS.some(p => p.id === saved) ? saved : 'this_month';
    } catch {
      return 'this_month';
    }
  });
  const [customFrom, setCustomFrom] = useState(() => todayIST().slice(0, 8) + '01');
  const [customTo, setCustomTo] = useState(() => todayIST());
  const [cashFilter, setCashFilter] = useState<'ALL' | 'CASH' | 'NEFT' | 'CHEQUE'>('ALL');
  const [actSearch, setActSearch] = useState('');
  const [actType, setActType] = useState<'ALL' | 'SALE' | 'PURCHASE' | 'JOB_WORK' | 'PAYMENT_IN' | 'PAYMENT_OUT' | 'RETURN'>('ALL');
  const [actPage, setActPage] = useState(1);

  const setPeriod = (p: DashboardPeriod) => {
    setPeriodState(p);
    setActPage(1);
    try { localStorage.setItem(PERIOD_KEY, p); } catch { /* optional */ }
  };

  const { data, error: dashErr } = useLive(
    () => api.getBusinessDashboard(period, customFrom, customTo),
    [period, customFrom, customTo]
  );

  const rs = (p?: number) => (p === undefined ? '…' : formatPaiseToINR(p, true));
  const f = data?.figures;
  const k = data?.kpis;

  const filteredActivity = useMemo(() => {
    const rows = data?.activity ?? [];
    const q = actSearch.trim().toLowerCase();
    return rows.filter(r => {
      if (actType !== 'ALL' && r.type !== actType) return false;
      if (!q) return true;
      return (
        r.party_name.toLowerCase().includes(q) ||
        r.ref_no.toLowerCase().includes(q) ||
        r.type.toLowerCase().includes(q)
      );
    });
  }, [data?.activity, actSearch, actType]);

  const totalActPages = Math.max(1, Math.ceil(filteredActivity.length / PAGE_SIZE));
  const pageActivity = filteredActivity.slice((actPage - 1) * PAGE_SIZE, actPage * PAGE_SIZE);

  const actions = [
    { label: t('add_party'), icon: UserPlus, cls: 'bg-white border border-slate-300 text-slate-900 hover:bg-slate-100', onClick: () => navigate('/parties?new=1') },
    { label: t('new_sale'), icon: ShoppingBag, cls: 'bg-indigo-700 border border-indigo-700 text-white hover:bg-indigo-800', onClick: () => shell.openNewBill({ kind: 'SALE' }) },
    { label: t('new_purchase'), icon: Truck, cls: 'bg-white border border-slate-300 text-slate-900 hover:bg-slate-100', onClick: () => shell.openNewBill({ kind: 'PURCHASE' }) },
    { label: t('new_job_work'), icon: Scissors, cls: 'bg-white border border-slate-300 text-slate-900 hover:bg-slate-100', onClick: () => shell.openNewBill({ kind: 'JOB_WORK' }) },
    { label: t('view_dues'), icon: Wallet, cls: 'bg-white border border-slate-300 text-slate-900 hover:bg-slate-100', onClick: () => navigate('/dues') },
    { label: t('scan_bill'), icon: Camera, cls: 'bg-white border border-slate-300 text-slate-900 hover:bg-slate-100', onClick: shell.openScan }
  ];

  const primaryCards = [
    {
      title: 'Total Bills',
      icon: Receipt,
      value: k ? String(k.total_bills) : '…',
      sub: k ? `Sales ${k.sales_bills} · Purchase ${k.purchase_bills} · Job Work ${k.job_work_bills} · Returns ${k.returns_count}` : 'Loading…',
      tone: 'text-slate-900',
      route: '/history'
    },
    {
      title: 'Total Sales',
      icon: TrendingUp,
      value: rs(k?.net_sales),
      sub: k ? `Gross ${rs(k.gross_sales)} · Returns ${rs(k.sales_returns)} · ${k.sales_bills} bills` : 'Loading…',
      tone: 'text-emerald-700',
      route: '/reports?r=sales'
    },
    {
      title: 'Sales Collection',
      icon: IndianRupee,
      value: rs(k?.sales_collections),
      sub: k ? `Cash ${rs(k.cash_collections)} · Bank/UPI ${rs(k.bank_collections)} · Cheque ${rs(k.cheque_collections)}` : 'Loading…',
      tone: 'text-emerald-700',
      route: '/dues'
    },
    {
      title: 'Customer Outstanding',
      icon: Wallet,
      value: rs(k?.customer_outstanding),
      sub: k ? `${k.customer_pending_count} pending · Overdue ${rs(k.customer_overdue)}` : 'Loading…',
      tone: k && k.customer_overdue > 0 ? 'text-rose-700' : 'text-amber-700',
      route: '/dues'
    },
    {
      title: 'Total Purchases',
      icon: Truck,
      value: rs(k?.net_purchases),
      sub: k ? `Gross ${rs(k.gross_purchases)} · Returns ${rs(k.purchase_returns)} · ${k.purchase_bills} bills` : 'Loading…',
      tone: 'text-slate-900',
      route: '/reports?r=purchase'
    },
    {
      title: 'Supplier Outstanding',
      icon: Landmark,
      value: rs(k?.supplier_outstanding),
      sub: k ? `${k.supplier_pending_count} pending · Overdue ${rs(k.supplier_overdue)}` : 'Loading…',
      tone: k && k.supplier_outstanding > 0 ? 'text-rose-700' : 'text-slate-900',
      route: '/dues'
    }
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{t('welcome_back', { name: shop?.owner_name ?? '' })}</h1>
          <p className="text-base text-slate-600">{shop?.name}</p>
        </div>
        {f && (
          <div className="text-right text-xs text-slate-500 tabular-nums">
            <span className="font-semibold text-slate-700">Total transactions:</span> {f.total_transactions} ({f.bills_count} bills, {f.payments_count} payments, {f.returns_count} returns)
          </div>
        )}
      </div>

      {/* Quick actions */}
      <section>
        <h2 className="sr-only">{t('quick_actions')}</h2>
        <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
          {actions.map(a => (
            <button key={a.label} onClick={a.onClick}
              className={`${a.cls} min-h-[76px] rounded-2xl flex flex-col items-center justify-center gap-1 px-1 text-center transition-colors`}>
              <a.icon className="w-6 h-6" />
              <span className="text-xs sm:text-sm font-bold leading-tight">{a.label}</span>
            </button>
          ))}
        </div>
      </section>

      {/* Global date filters */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1" role="tablist" aria-label={t('period')}>
            {PERIODS.map(p => (
              <button
                key={p.id}
                role="tab"
                aria-selected={period === p.id}
                onClick={() => setPeriod(p.id)}
                className={`h-9 px-3.5 shrink-0 rounded-full text-xs font-semibold transition-colors ${period === p.id ? 'bg-indigo-700 text-white' : 'bg-white border border-slate-300 text-slate-700 hover:bg-slate-50'}`}
              >
                {p.label}
              </button>
            ))}
          </div>
          {f && <p className="text-sm text-slate-500 tabular-nums">{fmtDate(f.from)} → {fmtDate(f.to)}</p>}
        </div>

        {period === 'custom' && (
          <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-white border border-slate-200 p-3">
            <label className="text-xs font-semibold text-slate-700 flex items-center gap-2">
              From
              <input type="date" value={customFrom} onChange={e => setCustomFrom(e.target.value)} className="h-9 px-2 rounded-lg border border-slate-300 text-sm" />
            </label>
            <label className="text-xs font-semibold text-slate-700 flex items-center gap-2">
              To
              <input type="date" value={customTo} onChange={e => setCustomTo(e.target.value)} className="h-9 px-2 rounded-lg border border-slate-300 text-sm" />
            </label>
          </div>
        )}

        {dashErr && (
          <div role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
            <span className="font-semibold">Unable to load dashboard summary:</span> {dashErr}
          </div>
        )}

        {/* Phase 1: 6 Primary Clickable KPI Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {primaryCards.map(c => (
            <button
              key={c.title}
              type="button"
              onClick={() => navigate(c.route)}
              className="text-left rounded-2xl bg-white border border-slate-200 p-4 hover:border-indigo-300 hover:shadow-sm transition-all group"
            >
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-semibold text-slate-600 flex items-center gap-2">
                  <c.icon className="w-4 h-4 text-slate-500" /> {c.title}
                </p>
                <ArrowUpRight className="w-4 h-4 text-slate-400 group-hover:text-indigo-700" />
              </div>
              <p className={`mt-1.5 text-2xl font-extrabold break-all tabular-nums ${c.tone}`}>{c.value}</p>
              <p className="mt-1 text-xs text-slate-500 tabular-nums">{c.sub}</p>
            </button>
          ))}
        </div>

        {import.meta.env.DEV && data && (
          <details className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600 font-mono">
            <summary className="cursor-pointer font-semibold">Dev debug: query &amp; doc counts</summary>
            <div className="mt-1.5 space-y-0.5">
              <div>period={f?.period} range={f?.from}..{f?.to}</div>
              <div>rawBills={data.debug.rawBillsCount} periodBills={f?.bills_count} periodPayments={f?.payments_count}/{data.debug.totalPaymentsCount} periodReturns={f?.returns_count}/{data.debug.totalReturnsCount}</div>
            </div>
          </details>
        )}
      </section>

      {/* Phase 2 & 5: Financial Performance + Cash & Bank Management */}
      {data && (
        <div className="grid gap-4 lg:grid-cols-2">
          <section className="rounded-2xl bg-white border border-slate-200 p-4 space-y-3">
            <h2 className="text-base font-bold text-slate-900">Financial Performance</h2>
            <div className="grid grid-cols-2 gap-2.5 text-sm">
              <div className="p-3 rounded-xl bg-slate-50"><p className="text-xs text-slate-500">Gross Sales</p><p className="font-bold text-slate-900 tabular-nums">{rs(data.performance.gross_sales)}</p></div>
              <div className="p-3 rounded-xl bg-slate-50"><p className="text-xs text-slate-500">Sales Returns</p><p className="font-bold text-amber-800 tabular-nums">− {rs(data.performance.sales_returns)}</p></div>
              <div className="p-3 rounded-xl bg-emerald-50"><p className="text-xs text-emerald-800">Net Sales</p><p className="font-bold text-emerald-900 tabular-nums">{rs(data.performance.net_sales)}</p></div>
              <div className="p-3 rounded-xl bg-emerald-50"><p className="text-xs text-emerald-800">Sales Collections</p><p className="font-bold text-emerald-900 tabular-nums">{rs(data.performance.sales_collections)}</p></div>
              <div className="p-3 rounded-xl bg-slate-50"><p className="text-xs text-slate-500">Net Purchases</p><p className="font-bold text-slate-900 tabular-nums">{rs(data.performance.purchase_value)}</p></div>
              <div className="p-3 rounded-xl bg-slate-50"><p className="text-xs text-slate-500">Purchase Payments</p><p className="font-bold text-slate-900 tabular-nums">{rs(data.performance.purchase_payments)}</p></div>
            </div>
          </section>

          <section className="rounded-2xl bg-white border border-slate-200 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <Landmark className="w-4 h-4 text-slate-500" /> Cash &amp; Bank Movement
              </h2>
              <div className="flex gap-1">
                {(['ALL', 'CASH', 'NEFT', 'CHEQUE'] as const).map(m => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setCashFilter(m)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-semibold ${cashFilter === m ? 'bg-indigo-700 text-white' : 'bg-slate-100 text-slate-700'}`}
                  >
                    {m === 'ALL' ? 'All' : m === 'NEFT' ? 'Bank/UPI' : m}
                  </button>
                ))}
              </div>
            </div>
            {(() => {
              const inflow = cashFilter === 'ALL' ? data.cash_bank.total_received : cashFilter === 'CASH' ? data.cash_bank.cash_inflow : cashFilter === 'NEFT' ? data.cash_bank.bank_inflow : data.cash_bank.cheque_inflow;
              const outflow = cashFilter === 'ALL' ? data.cash_bank.total_paid : cashFilter === 'CASH' ? data.cash_bank.cash_outflow : cashFilter === 'NEFT' ? data.cash_bank.bank_outflow : data.cash_bank.cheque_outflow;
              const net = inflow - outflow;
              return (
                <div className="grid grid-cols-3 gap-2.5 text-sm">
                  <div className="p-3 rounded-xl bg-emerald-50"><p className="text-xs text-emerald-800">Inflow</p><p className="font-bold text-emerald-900 tabular-nums">{rs(inflow)}</p></div>
                  <div className="p-3 rounded-xl bg-rose-50"><p className="text-xs text-rose-800">Outflow</p><p className="font-bold text-rose-900 tabular-nums">{rs(outflow)}</p></div>
                  <div className="p-3 rounded-xl bg-slate-50"><p className="text-xs text-slate-600">Net Movement</p><p className={`font-bold tabular-nums ${net >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>{rs(net)}</p></div>
                </div>
              );
            })()}
            <div className="grid grid-cols-3 gap-2 text-xs text-slate-600 pt-1 border-t border-slate-100">
              <div>Cash net: <b className="text-slate-900">{rs(data.cash_bank.net_cash)}</b></div>
              <div>Bank/UPI net: <b className="text-slate-900">{rs(data.cash_bank.net_bank)}</b></div>
              <div>Cheque net: <b className="text-slate-900">{rs(data.cash_bank.net_cheque)}</b></div>
            </div>
          </section>
        </div>
      )}

      {/* Phase 3: Charts */}
      {data && (data.figures.bills_count ? <DashboardCharts series={data.series} />
        : <p className="p-6 rounded-2xl bg-white border border-dashed border-slate-300 text-center text-base text-slate-600">{t('no_data_period')}</p>)}

      {/* Phase 4 & 6: Saree Inventory Analytics + Job Work Management */}
      {data && (
        <div className="grid gap-4 lg:grid-cols-2">
          <section className="rounded-2xl bg-white border border-slate-200 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900 flex items-center gap-2"><Package className="w-4 h-4 text-slate-500" /> Saree Inventory Analytics</h2>
              {canAccessStock && (
                <button type="button" onClick={() => navigate(canAccessTally ? '/stock?tab=hsn_tally' : '/stock?tab=tally')} className="text-xs font-bold text-indigo-700 hover:underline">Open Stock →</button>
              )}
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-sm">
              <div className="p-2.5 rounded-xl bg-slate-50"><p className="text-xs text-slate-500">Products</p><p className="font-bold text-slate-900">{data.inventory.total_products}</p></div>
              <div className="p-2.5 rounded-xl bg-slate-50"><p className="text-xs text-slate-500">In Hand</p><p className="font-bold text-slate-900">{data.inventory.total_available_stock}</p></div>
              <div className="p-2.5 rounded-xl bg-slate-50"><p className="text-xs text-slate-500">Valuation</p><p className="font-bold text-slate-900 tabular-nums">{rs(data.inventory.total_stock_valuation)}</p></div>
              <div className="p-2.5 rounded-xl bg-amber-50"><p className="text-xs text-amber-800">Low / Out</p><p className="font-bold text-amber-900">{data.inventory.low_stock_count} / {data.inventory.out_of_stock_count}</p></div>
            </div>
            {data.top_sarees.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="min-w-full text-xs">
                  <thead className="text-slate-500 border-b border-slate-100">
                    <tr><th className="py-1.5 text-left">Top Selling Saree</th><th className="py-1.5 text-right">Sold</th><th className="py-1.5 text-right">Sales Value</th><th className="py-1.5 text-right">Stock</th></tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.top_sarees.map(s => (
                      <tr key={s.name}>
                        <td className="py-1.5 font-medium text-slate-800">{s.name}</td>
                        <td className="py-1.5 text-right tabular-nums">{s.qty_sold}</td>
                        <td className="py-1.5 text-right font-semibold tabular-nums">{rs(s.sales_value_paise)}</td>
                        <td className="py-1.5 text-right tabular-nums">{s.available_stock ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <p className="text-xs text-slate-500">No saree sales in this period.</p>}
          </section>

          <section className="rounded-2xl bg-white border border-slate-200 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900 flex items-center gap-2"><Briefcase className="w-4 h-4 text-slate-500" /> Job Work Management</h2>
              <button type="button" onClick={() => navigate('/reports?r=job')} className="text-xs font-bold text-indigo-700 hover:underline">Job Work Report →</button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-sm">
              <div className="p-2.5 rounded-xl bg-slate-50"><p className="text-xs text-slate-500">Orders</p><p className="font-bold text-slate-900">{data.job_work.total_orders}</p></div>
              <div className="p-2.5 rounded-xl bg-slate-50"><p className="text-xs text-slate-500">Total Value</p><p className="font-bold text-slate-900 tabular-nums">{rs(data.job_work.total_value)}</p></div>
              <div className="p-2.5 rounded-xl bg-amber-50"><p className="text-xs text-amber-800">Pending</p><p className="font-bold text-amber-900">{data.job_work.pending_orders} ({rs(data.job_work.remaining_amount)})</p></div>
              <div className="p-2.5 rounded-xl bg-emerald-50"><p className="text-xs text-emerald-800">Completed</p><p className="font-bold text-emerald-900">{data.job_work.completed_orders}</p></div>
            </div>
            {data.job_work.recent_orders.length > 0 ? (
              <div className="divide-y divide-slate-100 text-xs">
                {data.job_work.recent_orders.map(j => (
                  <button
                    key={j.id}
                    type="button"
                    onClick={() => navigate(`/history?bill=${j.id}`)}
                    className="w-full py-2 flex items-center justify-between gap-2 text-left hover:bg-slate-50 px-1 rounded"
                  >
                    <span className="font-medium text-slate-800">#{j.invoice_no} · {j.party_name}</span>
                    <span className="tabular-nums text-slate-600">{rs(j.grand_total)} · Due {rs(j.amount_due)}</span>
                  </button>
                ))}
              </div>
            ) : <p className="text-xs text-slate-500">No Job Work orders in this period.</p>}
          </section>
        </div>
      )}

      {/* Phase 7: Business Alerts + Entry Checks */}
      {data && data.alerts.length > 0 && (
        <section className="rounded-2xl bg-white border border-slate-200 p-4 space-y-2.5">
          <h2 className="text-base font-bold text-slate-900 flex items-center gap-2"><BellRing className="w-4 h-4 text-amber-600" /> Business Alerts ({data.alerts.length})</h2>
          <div className="grid gap-2 sm:grid-cols-2">
            {data.alerts.slice(0, 8).map(a => (
              <button
                key={a.id}
                type="button"
                onClick={() => navigate(a.route)}
                className={`p-3 rounded-xl border text-left flex items-start gap-2.5 transition-colors ${a.severity === 'high' ? 'bg-rose-50 border-rose-200 hover:bg-rose-100/70' : a.severity === 'medium' ? 'bg-amber-50 border-amber-200 hover:bg-amber-100/70' : 'bg-slate-50 border-slate-200 hover:bg-slate-100'}`}
              >
                <AlertTriangle className={`w-4 h-4 shrink-0 mt-0.5 ${a.severity === 'high' ? 'text-rose-700' : a.severity === 'medium' ? 'text-amber-700' : 'text-slate-600'}`} />
                <div className="min-w-0">
                  <p className="text-xs font-bold text-slate-900 truncate">{a.title}</p>
                  <p className="text-xs text-slate-600 truncate">{a.detail}</p>
                </div>
              </button>
            ))}
          </div>
        </section>
      )}

      <EntryChecksCard />

      {/* Phase 8: Recent Business Activity (searchable, filterable, paginated) */}
      <section className="rounded-2xl bg-white border border-slate-200 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-bold text-slate-900">{t('recent_tx')}</h2>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
              <input
                value={actSearch}
                onChange={e => { setActSearch(e.target.value); setActPage(1); }}
                placeholder="Search party or #..."
                className="h-8 pl-8 pr-2.5 rounded-lg border border-slate-300 text-xs"
              />
            </div>
            <select
              value={actType}
              onChange={e => { setActType(e.target.value as any); setActPage(1); }}
              className="h-8 px-2 rounded-lg border border-slate-300 text-xs bg-white"
            >
              <option value="ALL">All types</option>
              <option value="SALE">Sales</option>
              <option value="PURCHASE">Purchases</option>
              <option value="JOB_WORK">Job Work</option>
              <option value="PAYMENT_IN">Payments Received</option>
              <option value="PAYMENT_OUT">Payments Paid</option>
              <option value="RETURN">Returns</option>
            </select>
            <button onClick={() => navigate('/history')} className="h-8 px-2.5 rounded-lg text-xs font-semibold text-indigo-700 hover:bg-indigo-50">{t('view_all')}</button>
          </div>
        </div>

        {!data && !dashErr ? (
          <div className="space-y-2 animate-pulse">{[1, 2, 3, 4].map(i => <div key={i} className="h-10 rounded-xl bg-slate-100" />)}</div>
        ) : pageActivity.length === 0 ? (
          <p className="py-6 text-center text-sm text-slate-500">No matching activity in this period.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead className="text-left text-xs text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="py-2 pr-3">Date</th>
                  <th className="py-2 pr-3">Type</th>
                  <th className="py-2 pr-3">Ref</th>
                  <th className="py-2 pr-3">Party</th>
                  <th className="py-2 pr-3 text-right">Amount</th>
                  <th className="py-2 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {pageActivity.map(r => (
                  <tr key={r.id} onClick={() => navigate(r.route)} className="hover:bg-slate-50 cursor-pointer">
                    <td className="py-2 pr-3 whitespace-nowrap text-xs text-slate-600">{fmtDate(r.date)}</td>
                    <td className="py-2 pr-3 whitespace-nowrap text-xs font-semibold text-slate-800">{r.type.replace('_', ' ')}</td>
                    <td className="py-2 pr-3 whitespace-nowrap font-mono text-xs text-slate-700">{r.ref_no}</td>
                    <td className="py-2 pr-3 text-slate-900 font-medium">{r.party_name}</td>
                    <td className="py-2 pr-3 text-right font-semibold tabular-nums whitespace-nowrap">{rs(r.amount_paise)}</td>
                    <td className="py-2 text-right text-xs font-semibold text-slate-600">{r.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {totalActPages > 1 && (
          <div className="flex items-center justify-between pt-2 text-xs text-slate-600">
            <span>Page {actPage} of {totalActPages}</span>
            <div className="flex gap-2">
              <button disabled={actPage <= 1} onClick={() => setActPage(p => p - 1)} className="px-2.5 py-1 rounded border border-slate-300 disabled:opacity-40">Prev</button>
              <button disabled={actPage >= totalActPages} onClick={() => setActPage(p => p + 1)} className="px-2.5 py-1 rounded border border-slate-300 disabled:opacity-40">Next</button>
            </div>
          </div>
        )}
      </section>

      {canAccessTally && <TallySection />}
    </div>
  );
};
