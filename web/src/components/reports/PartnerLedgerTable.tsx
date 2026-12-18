import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { PartnerReportResult, formatPaiseToINR } from '@yorbalance/shared';
import { useI18n } from '../../i18n';

interface Props {
  report: PartnerReportResult | null;
  loading?: boolean;
  initialPartnerId?: string | null;
}

export const PartnerLedgerTable: React.FC<Props> = ({ report, loading, initialPartnerId }) => {
  const { fmtDate } = useI18n();
  const navigate = useNavigate();
  const [selectedPartner, setSelectedPartner] = useState<string>(initialPartnerId || '');
  const rs = (p: number) => formatPaiseToINR(p, true);

  const filteredTx = useMemo(() => {
    if (!report) return [];
    if (!selectedPartner) return report.transactions;
    return report.transactions.filter(tx => tx.partner_id === selectedPartner || `legacy:${tx.partner_name_snapshot.toLowerCase()}` === selectedPartner);
  }, [report, selectedPartner]);

  if (loading && !report) {
    return <div className="py-10 text-center text-sm text-slate-500">Loading partner transactions…</div>;
  }
  if (!report) return null;

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600">
        Figures below reflect <b>transaction handling responsibility</b> (money received or paid by a partner on behalf of the business), not capital contribution, ownership percentage, profit share, or personal bank balance.
      </div>

      {/* Partner Summary Table */}
      <div className="rounded-2xl border border-slate-200 bg-white overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs" data-testid="partner-summary-table">
          <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase text-slate-500">
            <tr>
              <th className="px-3 py-2.5">Partner</th>
              <th className="px-3 py-2.5 text-right">Money Received</th>
              <th className="px-3 py-2.5 text-right">Money Paid</th>
              <th className="px-3 py-2.5 text-right">Txns</th>
              <th className="px-3 py-2.5 text-right">Cash</th>
              <th className="px-3 py-2.5 text-right">Bank / NEFT</th>
              <th className="px-3 py-2.5 text-right">Cheque</th>
              <th className="px-3 py-2.5 whitespace-nowrap">Latest Date</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 text-slate-800">
            {report.rows.map(r => {
              const isSelected = selectedPartner === r.partner_id;
              return (
                <tr
                  key={r.partner_id}
                  onClick={() => setSelectedPartner(isSelected ? '' : r.partner_id)}
                  className={`cursor-pointer hover:bg-slate-50 ${isSelected ? 'bg-indigo-50/70' : ''}`}
                >
                  <td className="px-3 py-2.5 font-semibold text-slate-900">
                    {r.partner_name}
                    {!r.active && r.role !== 'LEGACY' && (
                      <span className="ml-1.5 px-1.5 py-0.5 rounded bg-slate-100 text-slate-500 text-[10px]">Inactive</span>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-right font-bold text-emerald-700 tabular-nums">{rs(r.total_received_paise)}</td>
                  <td className="px-3 py-2.5 text-right font-bold text-rose-700 tabular-nums">{rs(r.total_paid_paise)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{r.tx_count}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{rs(r.cash_paise)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{rs(r.bank_paise)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{rs(r.cheque_paise)}</td>
                  <td className="px-3 py-2.5 whitespace-nowrap text-slate-500">{r.latest_date ? fmtDate(r.latest_date) : '—'}</td>
                </tr>
              );
            })}
            {report.rows.length === 0 && (
              <tr>
                <td colSpan={8} className="px-3 py-6 text-center text-slate-500">No partner transactions in this period.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Detailed Partner Transactions */}
      <div className="rounded-2xl border border-slate-200 bg-white overflow-x-auto">
        <div className="px-3.5 py-2.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-bold text-slate-800">
            Transaction Log {selectedPartner ? `(${report.rows.find(r => r.partner_id === selectedPartner)?.partner_name ?? 'Filtered'})` : '(All Partners)'}
          </p>
          {selectedPartner && (
            <button
              type="button"
              onClick={() => setSelectedPartner('')}
              className="text-xs font-semibold text-indigo-700 hover:underline"
            >
              Show all partners
            </button>
          )}
        </div>
        <table className="w-full text-left border-collapse text-xs" data-testid="partner-transactions-table">
          <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase text-slate-500">
            <tr>
              <th className="px-3 py-2">Date</th>
              <th className="px-3 py-2">Partner (Snapshot)</th>
              <th className="px-3 py-2">Direction</th>
              <th className="px-3 py-2">Party / Bill</th>
              <th className="px-3 py-2">Mode</th>
              <th className="px-3 py-2 text-right">Amount</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 text-slate-800">
            {filteredTx.map(tx => (
              <tr key={tx.payment_id} className="hover:bg-slate-50">
                <td className="px-3 py-2 whitespace-nowrap text-slate-600">{fmtDate(tx.payment_date)}</td>
                <td className="px-3 py-2 font-semibold text-slate-900">{tx.partner_name_snapshot}</td>
                <td className="px-3 py-2">
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                    tx.payment_direction === 'IN' ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'
                  }`}>
                    {tx.payment_direction === 'IN' ? 'Received' : 'Paid'}
                  </span>
                </td>
                <td className="px-3 py-2">
                  <button
                    type="button"
                    onClick={() => tx.bill_id && navigate(`/history?bill=${tx.bill_id}`)}
                    className="text-left hover:text-indigo-700"
                  >
                    {tx.party_name} · #{tx.invoice_number}
                  </button>
                </td>
                <td className="px-3 py-2 text-slate-600">{tx.payment_mode}</td>
                <td className={`px-3 py-2 text-right font-bold tabular-nums ${
                  tx.payment_direction === 'IN' ? 'text-emerald-700' : 'text-rose-700'
                }`}>
                  {rs(tx.amount_paise)}
                </td>
              </tr>
            ))}
            {filteredTx.length === 0 && (
              <tr>
                <td colSpan={6} className="px-3 py-6 text-center text-slate-500">No transactions found.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
