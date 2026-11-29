import React, { useMemo, useState } from 'react';
import { ShieldAlert, Search, Download } from 'lucide-react';
import { formatPaiseToINR, toCsv } from '@yorbalance/shared';
import { scanAllShops, ShopRiskRow } from '../../lib/adminRisk';
import { shareFile } from '../../lib/platform';

type Filter = 'ALL' | 'HIGH' | 'NETWORK' | 'CLEAN';
type Sort = 'risk' | 'sales' | 'cash' | 'recent';

const SEV_CLS = {
  high: 'bg-rose-50 text-rose-800 border-rose-200',
  medium: 'bg-amber-50 text-amber-900 border-amber-200',
  low: 'bg-slate-100 text-slate-700 border-slate-200'
};

/** Fraud & risk across all shops: cross-shop signals + the same entry checks shops see. */
export const AdminRiskView: React.FC<{ onOpenShop: (id: string) => void }> = ({ onOpenShop }) => {
  const [rows, setRows] = useState<ShopRiskRow[] | null>(null);
  const [reads, setReads] = useState(0);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<[number, number] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('ALL');
  const [sort, setSort] = useState<Sort>('risk');
  const [code, setCode] = useState('');
  const [open, setOpen] = useState<string | null>(null);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await scanAllShops((d, t) => setProgress([d, t]));
      setRows(r.rows);
      setReads(r.reads);
    } catch (e: any) {
      setError(e?.message ?? 'Scan failed');
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  const codes = useMemo(() => {
    const m = new Map<string, { title: string; n: number }>();
    for (const r of rows ?? []) for (const i of r.issues) m.set(i.code, { title: i.title, n: (m.get(i.code)?.n ?? 0) + 1 });
    return [...m.entries()].sort((a, b) => b[1].n - a[1].n);
  }, [rows]);

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    let list = (rows ?? []).filter(r =>
      (!t || r.shop.name.toLowerCase().includes(t) || r.shop.gstin.toLowerCase().includes(t) || r.shop.owner_name.toLowerCase().includes(t)) &&
      (filter === 'ALL' || (filter === 'HIGH' && r.counts.high > 0) || (filter === 'NETWORK' && r.issues.some(i => i.source === 'network')) || (filter === 'CLEAN' && r.issues.length === 0)) &&
      (!code || r.issues.some(i => i.code === code)));
    list = [...list].sort((a, b) =>
      sort === 'sales' ? b.sales_paise - a.sales_paise
        : sort === 'cash' ? b.cash_received_paise - a.cash_received_paise
          : sort === 'recent' ? String(b.last_bill_date ?? '').localeCompare(String(a.last_bill_date ?? ''))
            : b.score - a.score);
    return list;
  }, [rows, q, filter, sort, code]);

  const exportCsv = async () => {
    const data = (rows ?? []).flatMap(r => (r.issues.length ? r.issues : [null]).map(i => ({
      shop: r.shop.name, gstin: r.shop.gstin, status: r.shop.status, risk_score: r.score,
      sales_rupees: r.sales_paise / 100, gst_collected_rupees: r.gst_collected_paise / 100, cash_received_rupees: r.cash_received_paise / 100,
      severity: i?.severity ?? '', check: i?.title ?? '', detail: i?.detail ?? ''
    })));
    const cols = ['shop', 'gstin', 'status', 'risk_score', 'sales_rupees', 'gst_collected_rupees', 'cash_received_rupees', 'severity', 'check', 'detail']
      .map(k => ({ key: k, label: k.replace(/_/g, ' ') }));
    const csv = toCsv({ shop: 'YorLedger admin', gstin: '-', report: 'Risk & fraud scan', period: new Date().toISOString().slice(0, 10) }, cols, data);
    await shareFile(new Blob([csv], { type: 'text/csv' }), `yorledger-risk-${new Date().toISOString().slice(0, 10)}.csv`, 'Risk & fraud scan');
  };

  const total = rows ? {
    high: rows.filter(r => r.counts.high > 0).length,
    network: rows.filter(r => r.issues.some(i => i.source === 'network')).length,
    sales: rows.reduce((a, r) => a + r.sales_paise, 0),
    gst: rows.reduce((a, r) => a + r.gst_collected_paise, 0)
  } : null;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Risk & fraud</h2>
          <p className="text-sm text-slate-600 max-w-2xl">
            Checks every approved shop: duplicate GSTINs, shared phones and emails, circular sales between shops, cash over legal limits,
            backdated or duplicate bills, wrong GST type, missing invoice numbers and sudden sales jumps.
          </p>
        </div>
        <div className="flex gap-2">
          {rows && <button type="button" onClick={exportCsv} className="h-11 px-4 rounded-xl border border-slate-300 text-sm font-bold flex items-center gap-1.5"><Download className="w-4 h-4" /> CSV</button>}
          <button type="button" onClick={run} disabled={busy} className="h-11 px-4 rounded-xl bg-indigo-700 text-white text-sm font-bold flex items-center gap-1.5 disabled:opacity-50">
            <ShieldAlert className="w-4 h-4" /> {busy ? (progress ? `Scanning ${progress[0]}/${progress[1]}…` : 'Scanning…') : rows ? 'Scan again' : 'Scan all shops'}
          </button>
        </div>
      </div>
      {!rows && !busy && <p className="text-sm text-slate-500">The scan reads every shop's bills, payments and parties once (about one read per record). Run it when you review.</p>}
      {error && <p role="alert" className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-sm font-semibold">{error}</p>}

      {rows && total && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {[
              ['Shops scanned', String(rows.length), `${reads.toLocaleString('en-IN')} records read`],
              ['Shops with serious issues', String(total.high), 'need a look now'],
              ['Cross-shop signals', String(total.network), 'GSTIN, phone, circular sales'],
              ['Sales on the platform', formatPaiseToINR(total.sales), `GST collected ${formatPaiseToINR(total.gst)}`]
            ].map(([l, v, s]) => (
              <div key={l} className="rounded-2xl border border-slate-200 bg-white p-4">
                <span className="block text-sm text-slate-500">{l}</span>
                <span className="block text-2xl font-bold text-slate-900 font-mono">{v}</span>
                <span className="block text-xs text-slate-500">{s}</span>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200 bg-white p-3">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input value={q} onChange={e => setQ(e.target.value)} placeholder="Shop, owner or GSTIN" className="w-full h-11 pl-9 pr-3 rounded-xl border border-slate-300 text-sm" />
            </div>
            <select value={filter} onChange={e => setFilter(e.target.value as Filter)} className="h-11 px-3 rounded-xl border border-slate-300 text-sm">
              <option value="ALL">All shops</option><option value="HIGH">Serious issues</option><option value="NETWORK">Cross-shop signals</option><option value="CLEAN">No issues</option>
            </select>
            <select value={code} onChange={e => setCode(e.target.value)} className="h-11 px-3 rounded-xl border border-slate-300 text-sm max-w-[260px]">
              <option value="">Any check</option>
              {codes.map(([c, v]) => <option key={c} value={c}>{v.title} ({v.n})</option>)}
            </select>
            <select value={sort} onChange={e => setSort(e.target.value as Sort)} className="h-11 px-3 rounded-xl border border-slate-300 text-sm">
              <option value="risk">Sort: risk</option><option value="sales">Sort: sales</option><option value="cash">Sort: cash received</option><option value="recent">Sort: last bill</option>
            </select>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-slate-600 border-b border-slate-200 bg-slate-50">
                  <th className="px-4 py-2.5">Shop</th><th className="px-3 py-2.5">Status</th><th className="px-3 py-2.5 text-right">Risk</th>
                  <th className="px-3 py-2.5 text-right">Bills</th><th className="px-3 py-2.5 text-right">Sales</th><th className="px-3 py-2.5 text-right">Cash in</th><th className="px-3 py-2.5">Last bill</th><th className="px-3 py-2.5" />
                </tr>
              </thead>
              <tbody>
                {shown.map(r => (
                  <React.Fragment key={r.shop.id}>
                    <tr className="border-b border-slate-100 hover:bg-slate-50 cursor-pointer" onClick={() => setOpen(open === r.shop.id ? null : r.shop.id)}>
                      <td className="px-4 py-2.5">
                        <span className="font-bold text-slate-900 block">{r.shop.name}</span>
                        <span className="text-xs text-slate-500 font-mono">{r.shop.gstin}</span>
                      </td>
                      <td className="px-3 py-2.5">{r.shop.status}</td>
                      <td className="px-3 py-2.5 text-right">
                        <span className="font-mono font-bold">{r.score}</span>
                        <span className="block text-xs">
                          {r.counts.high > 0 && <span className="text-rose-700">{r.counts.high} serious </span>}
                          {r.counts.medium > 0 && <span className="text-amber-800">{r.counts.medium} check</span>}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono">{r.bills}</td>
                      <td className="px-3 py-2.5 text-right font-mono">{formatPaiseToINR(r.sales_paise)}</td>
                      <td className="px-3 py-2.5 text-right font-mono">{formatPaiseToINR(r.cash_received_paise)}</td>
                      <td className="px-3 py-2.5">{r.last_bill_date ?? '—'}</td>
                      <td className="px-3 py-2.5 text-right">
                        <button type="button" onClick={e => { e.stopPropagation(); onOpenShop(r.shop.id); }} className="h-9 px-3 rounded-lg border border-slate-300 text-xs font-bold">Open shop</button>
                      </td>
                    </tr>
                    {open === r.shop.id && (
                      <tr className="border-b border-slate-200 bg-slate-50/60">
                        <td colSpan={8} className="px-4 py-3">
                          {r.issues.length === 0 ? <p className="text-emerald-700 font-semibold">No issues found.</p> : (
                            <ul className="space-y-2">
                              {r.issues.filter(i => !code || i.code === code).map((i, n) => (
                                <li key={n} className="flex items-start gap-2">
                                  <span className={`shrink-0 px-2 py-0.5 rounded-md border text-xs font-bold ${SEV_CLS[i.severity]}`}>{i.severity === 'high' ? 'Serious' : i.severity === 'medium' ? 'Check' : 'Note'}</span>
                                  <div>
                                    <span className="font-semibold text-slate-900">{i.title}</span>
                                    {i.source === 'network' && <span className="ml-1.5 text-xs text-indigo-800 font-semibold">across shops</span>}
                                    <p className="text-slate-600">{i.detail}</p>
                                  </div>
                                </li>
                              ))}
                            </ul>
                          )}
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                ))}
              </tbody>
            </table>
            {shown.length === 0 && <p className="p-6 text-center text-slate-500">No shops match.</p>}
          </div>
        </>
      )}
    </div>
  );
};
