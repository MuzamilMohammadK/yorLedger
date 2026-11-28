import React, { useState } from 'react';
import { SalesLedgerReport, formatINR } from '@yorbalance/shared';
import { TrendingUp, MapPin, Globe } from 'lucide-react';
import { useI18n } from '../../i18n';
import { StatusBadge } from '../ui/StatusBadge';

interface SalesLedgerTableProps {
  report: SalesLedgerReport | null;
  loading?: boolean;
}

export const SalesLedgerTable: React.FC<SalesLedgerTableProps> = ({ report, loading = false }) => {
  const { fmtDate } = useI18n();
  const [activeTab, setActiveTab] = useState<'ALL' | 'INTRA_STATE' | 'INTER_STATE'>('ALL');

  if (loading) {
    return (
      <div className="bg-white rounded-3xl p-6 border border-slate-200 animate-pulse space-y-4">
        <div className="h-20 bg-slate-100 rounded-2xl" />
        <div className="h-64 bg-slate-100 rounded-2xl" />
      </div>
    );
  }

  if (!report || report.items.length === 0) {
    return (
      <div className="bg-white rounded-3xl p-12 border border-slate-200 text-center space-y-3">
        <div className="w-12 h-12 rounded-2xl bg-slate-50 text-slate-400 flex items-center justify-center mx-auto">
          <TrendingUp className="w-6 h-6" />
        </div>
        <h3 className="tabular-nums text-base font-bold text-slate-800">No Sales Bills Recorded</h3>
        <p className="text-sm text-slate-500 max-w-sm mx-auto">
          There are no sales transactions matching the selected filters or time period.
        </p>
      </div>
    );
  }

  const { totals, items } = report;

  const filteredItems = items.filter(item => {
    if (activeTab === 'INTRA_STATE') return !item.is_inter_state;
    if (activeTab === 'INTER_STATE') return item.is_inter_state;
    return true;
  });

  const intraCount = items.filter(it => !it.is_inter_state).length;
  const interCount = items.filter(it => it.is_inter_state).length;

  return (
    <div className="space-y-6">
      {/* Summary KPI Metrics */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="bg-white p-3.5 rounded-2xl border border-slate-200/80 shadow-xs">
          <span className="text-sm font-bold uppercase tracking-wider text-slate-400 block">Total Sales</span>
          <span className="tabular-nums text-base font-bold text-slate-900 block mt-0.5">
            {formatINR(totals.total_sales_value, true)}
          </span>
          <span className="text-sm text-slate-500">{items.length} Invoices</span>
        </div>

        <div className="bg-white p-3.5 rounded-2xl border border-slate-200/80 shadow-xs">
          <span className="text-sm font-bold uppercase tracking-wider text-slate-400 block">Taxable Base</span>
          <span className="tabular-nums text-base font-bold text-slate-800 block mt-0.5">
            {formatINR(totals.total_taxable_sales, true)}
          </span>
          <span className="text-sm text-slate-500">Net Sales Base</span>
        </div>

        <div className="bg-white p-3.5 rounded-2xl border border-slate-200/80 shadow-xs">
          <span className="text-sm font-bold uppercase tracking-wider text-purple-700 block">Output Tax (GST)</span>
          <span className="font-mono text-sm font-semibold text-purple-900 block mt-0.5">
            {formatINR(totals.total_output_gst, true)}
          </span>
          <span className="text-sm text-purple-600 font-medium">GSTR-1 Liability</span>
        </div>

        <div className="bg-white p-3.5 rounded-2xl border border-slate-200/80 shadow-xs">
          <span className="text-sm font-bold uppercase tracking-wider text-emerald-600 block">Amount Collected</span>
          <span className="font-mono text-sm font-semibold text-emerald-700 block mt-0.5">
            {formatINR(totals.total_paid, true)}
          </span>
          <span className="text-sm text-slate-400">Cash / Bank Inflows</span>
        </div>

        <div className="bg-white p-3.5 rounded-2xl border border-slate-200/80 shadow-xs">
          <span className="text-sm font-bold uppercase tracking-wider text-rose-500 block">Remaining Due</span>
          <span className="tabular-nums text-base font-bold text-rose-600 block mt-0.5">
            {formatINR(totals.total_outstanding_due, true)}
          </span>
          <span className="text-sm text-slate-400">Customer Balances</span>
        </div>

        <div className="bg-slate-50 p-3.5 rounded-2xl border border-slate-200/80 shadow-xs">
          <span className="text-sm font-bold uppercase tracking-wider text-slate-500 block">State Distribution</span>
          <div className="text-sm text-slate-700 mt-1 space-y-0.5">
            <div className="flex justify-between">
              <span>Local:</span>
              <span className="font-bold">{formatINR(totals.intra_state_sales, true)}</span>
            </div>
            <div className="flex justify-between">
              <span>Inter-State:</span>
              <span className="font-bold">{formatINR(totals.inter_state_sales, true)}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Tabs: All / Intra-State / Inter-State */}
      <div className="flex items-center gap-2 border-b border-slate-200 pb-2">
        <button
          onClick={() => setActiveTab('ALL')}
          className={`px-3 py-1.5 rounded-xl text-sm font-semibold transition-all ${
            activeTab === 'ALL'
              ? 'bg-purple-600 text-white shadow-xs'
              : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
          }`}
        >
          All Sales ({items.length})
        </button>
        <button
          onClick={() => setActiveTab('INTRA_STATE')}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-sm font-semibold transition-all ${
            activeTab === 'INTRA_STATE'
              ? 'bg-purple-600 text-white shadow-xs'
              : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
          }`}
        >
          <MapPin className="w-3 h-3" />
          <span>Retail / Same-State ({intraCount})</span>
        </button>
        <button
          onClick={() => setActiveTab('INTER_STATE')}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-sm font-semibold transition-all ${
            activeTab === 'INTER_STATE'
              ? 'bg-purple-600 text-white shadow-xs'
              : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
          }`}
        >
          <Globe className="w-3 h-3" />
          <span>Inter-State (IGST) ({interCount})</span>
        </button>
      </div>

      {/* Desktop Table */}
      <div className="hidden md:block bg-white rounded-3xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50/80 text-slate-500 font-semibold border-b border-slate-100 uppercase tracking-wider text-sm">
              <tr>
                <th className="py-3 px-4">Date / Invoice #</th>
                <th className="py-3 px-4">Customer & GSTIN</th>
                <th className="py-3 px-4">Jurisdiction</th>
                <th className="py-3 px-4 text-right">Taxable Val</th>
                <th className="py-3 px-4 text-right">CGST</th>
                <th className="py-3 px-4 text-right">SGST</th>
                <th className="py-3 px-4 text-right">IGST</th>
                <th className="py-3 px-4 text-right">Grand Total</th>
                <th className="py-3 px-4 text-right">Paid</th>
                <th className="py-3 px-4 text-right">Remaining Due</th>
                <th className="py-3 px-4 text-center">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredItems.map(item => (
                <tr key={item.id} className="hover:bg-slate-50/50 transition-colors">
                  <td className="py-3 px-4">
                    <span className="font-semibold text-slate-900 block font-mono">
                      {item.invoice_number || 'N/A'}
                    </span>
                    <span className="text-sm text-slate-400 tabular-nums">
                      {fmtDate(item.bill_date)}
                    </span>
                  </td>
                  <td className="py-3 px-4 max-w-[180px]">
                    <span className="font-semibold text-slate-900 block truncate" title={item.customer_name}>
                      {item.customer_name}
                    </span>
                    {item.customer_gstin ? (
                      <span className="font-mono text-sm text-purple-700 bg-purple-50 px-1.5 py-0.5 rounded border border-purple-200 inline-block mt-0.5">
                        {item.customer_gstin}
                      </span>
                    ) : (
                      <span className="text-sm text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded inline-block mt-0.5">
                        Consumer / B2C
                      </span>
                    )}
                  </td>
                  <td className="py-3 px-4">
                    {!item.is_inter_state ? (
                      <span className="inline-flex items-center gap-1 text-sm font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">
                        <MapPin className="w-2.5 h-2.5" /> Intra-State
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-sm font-semibold text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded-full border border-indigo-200">
                        <Globe className="w-2.5 h-2.5" /> Inter-State (IGST)
                      </span>
                    )}
                  </td>
                  <td className="py-3 px-4 text-right font-mono text-slate-800">
                    {formatINR(item.taxable_value, true)}
                  </td>
                  <td className="py-3 px-4 text-right font-mono text-slate-600">
                    {item.cgst > 0 ? formatINR(item.cgst, true) : '—'}
                  </td>
                  <td className="py-3 px-4 text-right font-mono text-slate-600">
                    {item.sgst > 0 ? formatINR(item.sgst, true) : '—'}
                  </td>
                  <td className="py-3 px-4 text-right font-mono text-slate-600">
                    {item.igst > 0 ? formatINR(item.igst, true) : '—'}
                  </td>
                  <td className="py-3 px-4 text-right font-semibold font-mono text-slate-900">
                    {formatINR(item.grand_total, true)}
                  </td>
                  <td className="py-3 px-4 text-right font-mono text-emerald-700">
                    {formatINR(item.amount_paid, true)}
                  </td>
                  <td className="py-3 px-4 text-right font-mono font-bold text-rose-600">
                    {item.remaining_due > 0 ? formatINR(item.remaining_due, true) : '—'}
                  </td>
                  <td className="py-3 px-4 text-center">
                    <StatusBadge status={item.payment_status} />
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot className="bg-slate-50 font-bold border-t-2 border-slate-200 text-slate-900">
              <tr>
                <td className="py-3 px-4" colSpan={3}>Totals ({filteredItems.length} Shown)</td>
                <td className="py-3 px-4 text-right font-mono">{formatINR(totals.total_taxable_sales, true)}</td>
                <td className="py-3 px-4 text-right font-mono">{formatINR(totals.total_cgst, true)}</td>
                <td className="py-3 px-4 text-right font-mono">{formatINR(totals.total_sgst, true)}</td>
                <td className="py-3 px-4 text-right font-mono">{formatINR(totals.total_igst, true)}</td>
                <td className="py-3 px-4 text-right font-mono">{formatINR(totals.total_sales_value, true)}</td>
                <td className="py-3 px-4 text-right font-mono text-emerald-700">{formatINR(totals.total_paid, true)}</td>
                <td className="py-3 px-4 text-right font-mono text-rose-600">{formatINR(totals.total_outstanding_due, true)}</td>
                <td className="py-3 px-4"></td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      {/* Mobile Cards */}
      <div className="md:hidden space-y-3">
        {filteredItems.map(item => (
          <div key={item.id} className="bg-white p-4 rounded-2xl border border-slate-200/90 shadow-xs space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <span className="font-mono font-bold text-sm text-slate-900 block">{item.invoice_number || 'N/A'}</span>
                <span className="text-sm text-slate-400 tabular-nums">
                  {fmtDate(item.bill_date)}
                </span>
              </div>
              <StatusBadge status={item.payment_status} />
            </div>

            <div className="pt-1 border-t border-slate-100 flex items-center justify-between">
              <div>
                <span className="font-medium text-sm text-slate-900 block">{item.customer_name}</span>
                <span className="text-sm text-slate-400">
                  {item.customer_gstin ? `GSTIN: ${item.customer_gstin}` : 'Consumer / B2C'}
                </span>
              </div>
              <span className={`text-sm font-semibold px-2 py-0.5 rounded-full ${
                !item.is_inter_state ? 'bg-emerald-50 text-emerald-700' : 'bg-indigo-50 text-indigo-700'
              }`}>
                {!item.is_inter_state ? 'Intra-State' : 'Inter-State'}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2 text-sm pt-1 border-t border-slate-100">
              <div>
                <span className="text-sm text-slate-400 block">Total Bill</span>
                <span className="font-mono font-bold text-slate-900">{formatINR(item.grand_total, true)}</span>
              </div>
              <div>
                <span className="text-sm text-slate-400 block">Output Tax</span>
                <span className="font-mono font-medium text-purple-700">{formatINR(item.total_gst, true)}</span>
              </div>
              <div>
                <span className="text-sm text-slate-400 block">Paid</span>
                <span className="font-mono font-medium text-emerald-700">{formatINR(item.amount_paid, true)}</span>
              </div>
              <div>
                <span className="text-sm text-slate-400 block">Remaining Due</span>
                <span className="font-mono font-bold text-rose-600">{formatINR(item.remaining_due, true)}</span>
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Sales Returns / Credit Notes */}
      {(report.sales_returns?.length ?? 0) > 0 && (
        <div className="bg-white rounded-3xl border border-amber-200 shadow-xs overflow-hidden">
          <div className="px-6 py-4 border-b border-amber-100 bg-amber-50/60 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="tabular-nums text-sm font-bold text-slate-900">Sales Returns / Credit Notes</h3>
              <p className="text-xs text-slate-600">Returns in this period reduce taxable sales and output GST.</p>
            </div>
            <div className="text-sm font-bold text-amber-900 font-mono">
              Goods −{formatINR(totals.return_taxable ?? 0, true)} · GST −{formatINR(totals.return_gst ?? 0, true)} · Total −{formatINR(totals.total_returns ?? 0, true)}
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-slate-500 font-semibold border-b border-slate-100 text-xs uppercase">
                <tr>
                  <th className="py-3 px-4">Return Date</th>
                  <th className="py-3 px-4">Invoice No.</th>
                  <th className="py-3 px-4">Customer</th>
                  <th className="py-3 px-4">Reason</th>
                  <th className="py-3 px-4 text-right">Goods Value</th>
                  <th className="py-3 px-4 text-right">GST on Return</th>
                  <th className="py-3 px-4 text-right">Total Credit Note</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {report.sales_returns!.map(ret => (
                  <tr key={ret.id} className="hover:bg-slate-50/50">
                    <td className="py-2.5 px-4 font-mono text-slate-700 tabular-nums">{fmtDate(ret.return_date)}</td>
                    <td className="py-2.5 px-4 font-mono font-semibold text-slate-900">#{ret.invoice_number}</td>
                    <td className="py-2.5 px-4 text-slate-800">{ret.customer_name}</td>
                    <td className="py-2.5 px-4 text-slate-500">{ret.reason || '—'}</td>
                    <td className="py-2.5 px-4 text-right font-mono text-slate-800 tabular-nums">− {formatINR(ret.taxable_value, true)}</td>
                    <td className="py-2.5 px-4 text-right font-mono text-amber-800 tabular-nums">− {formatINR(ret.total_gst, true)}</td>
                    <td className="py-2.5 px-4 text-right font-mono font-bold text-slate-900 tabular-nums">
                      − {formatINR(ret.total_amount, true)}
                      {ret.total_gst > 0 && <span className="block text-[11px] font-normal text-slate-500">incl. GST {formatINR(ret.total_gst, true)}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
