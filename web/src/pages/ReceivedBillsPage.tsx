import React, { useState } from 'react';
import { Inbox, CheckCircle2, EyeOff, Eye, AlertTriangle } from 'lucide-react';
import { formatPaiseToINR } from '@yorbalance/shared';
import { api } from '../lib/api';
import { useLive } from '../lib/useLiveData';
import { useAuth } from '../context/AuthContext';
import type { ReceivedBill } from '../lib/data/network';

/**
 * Sale bills that other YorLedger shops made out to this shop's GSTIN.
 * Add one as a purchase in one tap; bills already in the books are recognised.
 */
export const ReceivedBillsPage: React.FC = () => {
  const { shop } = useAuth();
  const [tick, setTick] = useState(0);
  const [showHidden, setShowHidden] = useState(false);
  const { data, error } = useLive(() => api.getReceivedBills(), [tick]);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ id: string; text: string; ok: boolean } | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  const all = data ?? [];
  const rows = all.filter(r => showHidden || !r.dismissed);
  const waiting = all.filter(r => !r.matched_bill_id && !r.cancelled && !r.dismissed).length;

  const add = async (r: ReceivedBill) => {
    setBusy(r.id);
    setMsg(null);
    try {
      await api.importReceivedBill(r);
      setMsg({ id: r.id, ok: true, text: 'Added to your purchases.' });
      setTick(t => t + 1);
    } catch (e: any) {
      setMsg({ id: r.id, ok: false, text: e?.message ?? 'Could not add this bill' });
    } finally {
      setBusy(null);
    }
  };
  const hide = async (r: ReceivedBill, dismissed: boolean) => {
    setBusy(r.id);
    try {
      await api.dismissReceivedBill(r.id, dismissed);
      setTick(t => t + 1);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-5 max-w-4xl">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Bills received</h1>
        <p className="text-base text-slate-600">
          Sale bills that other YorLedger shops made to your GSTIN <span className="font-mono">{shop?.gstin}</span>.
          Add them to your purchases without typing them again.
        </p>
      </div>

      {error && <p role="alert" className="p-3 rounded-xl border border-rose-200 bg-rose-50 text-rose-800 text-sm font-semibold">{error}</p>}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm font-semibold text-slate-700">
          {data == null ? 'Loading…' : waiting > 0 ? `${waiting} bill${waiting > 1 ? 's' : ''} not in your books yet` : 'All received bills are in your books'}
        </p>
        <label className="text-sm text-slate-600 flex items-center gap-2">
          <input type="checkbox" className="w-5 h-5" checked={showHidden} onChange={e => setShowHidden(e.target.checked)} /> Show hidden
        </label>
      </div>

      {data != null && rows.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center text-slate-500">
          <Inbox className="w-8 h-8 mx-auto mb-2" />
          <p className="font-semibold text-slate-700">No bills yet</p>
          <p className="text-sm">When a supplier on YorLedger makes a sale bill to your GSTIN, it appears here.</p>
        </div>
      ) : (
        <ul className="space-y-2">
          {rows.map(r => {
            const inBooks = Boolean(r.matched_bill_id);
            return (
              <li key={r.id} className={`rounded-2xl border bg-white p-4 ${r.cancelled ? 'border-slate-200 opacity-70' : 'border-slate-200'}`}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <button type="button" onClick={() => setOpen(open === r.id ? null : r.id)} className="text-left min-w-0" aria-expanded={open === r.id}>
                    <span className="block text-lg font-bold text-slate-900">{r.seller_name}</span>
                    <span className="block text-sm text-slate-600">
                      Bill {r.invoice_ref} · {r.bill_date} · <span className="font-mono">{r.seller_gstin}</span>
                    </span>
                  </button>
                  <div className="text-right">
                    <span className="block text-lg font-bold font-mono text-slate-900">{formatPaiseToINR(r.grand_total)}</span>
                    <span className="block text-xs text-slate-500">GST {formatPaiseToINR(r.tax)}</span>
                  </div>
                </div>

                {open === r.id && (
                  <table className="mt-3 w-full text-sm">
                    <thead><tr className="text-left text-slate-500 border-b border-slate-200"><th className="py-1.5">Item</th><th className="py-1.5 text-right">Qty</th><th className="py-1.5 text-right">Rate</th><th className="py-1.5 text-right">Amount</th></tr></thead>
                    <tbody>
                      {r.items.map((it, i) => (
                        <tr key={i} className="border-b border-slate-100">
                          <td className="py-1.5">{it.name}{it.hsn_code ? <span className="text-slate-500"> · HSN {it.hsn_code}</span> : null}</td>
                          <td className="py-1.5 text-right font-mono">{it.qty}</td>
                          <td className="py-1.5 text-right font-mono">{formatPaiseToINR(it.rate)}</td>
                          <td className="py-1.5 text-right font-mono">{formatPaiseToINR(it.line_total ?? it.qty * it.rate)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}

                <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-semibold">
                    {r.cancelled ? <span className="text-slate-600 flex items-center gap-1"><AlertTriangle className="w-4 h-4" /> Cancelled by the supplier</span>
                      : inBooks ? <span className="text-emerald-700 flex items-center gap-1"><CheckCircle2 className="w-4 h-4" /> In your purchases</span>
                      : <span className="text-amber-800">Not in your books</span>}
                  </span>
                  <div className="flex gap-2">
                    {!r.cancelled && !inBooks && (
                      <button type="button" disabled={busy === r.id} onClick={() => add(r)}
                        className="h-11 px-4 rounded-xl bg-indigo-700 text-white text-sm font-bold disabled:opacity-50">
                        {busy === r.id ? 'Adding…' : 'Add to purchases'}
                      </button>
                    )}
                    <button type="button" disabled={busy === r.id} onClick={() => hide(r, !r.dismissed)}
                      className="h-11 px-3 rounded-xl border border-slate-300 text-sm font-semibold text-slate-700 flex items-center gap-1.5">
                      {r.dismissed ? <><Eye className="w-4 h-4" /> Show</> : <><EyeOff className="w-4 h-4" /> Hide</>}
                    </button>
                  </div>
                </div>
                {msg?.id === r.id && (
                  <p role="status" className={`mt-2 text-sm font-semibold ${msg.ok ? 'text-emerald-700' : 'text-rose-700'}`}>{msg.text}</p>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
};
