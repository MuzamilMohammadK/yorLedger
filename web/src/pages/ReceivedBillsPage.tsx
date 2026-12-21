import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { jsPDF } from 'jspdf';
import {
  AlertTriangle,
  CheckCircle2,
  FileText,
  Inbox,
  Loader2,
  Search,
  Send,
  ShieldAlert,
  SlidersHorizontal,
  XCircle,
} from 'lucide-react';
import {
  canBuyerActOnExchange,
  canSellerCancelExchange,
  DISPUTE_CATEGORIES,
  DisputeCategory,
  formatPaiseToINR,
  InterShopEvent,
  InterShopInvoice,
  InterShopInvoiceStatus,
  REJECTION_REASONS_BUYER,
} from '@yorbalance/shared';
import { useAuth } from '../context/AuthContext';
import { useInterShop } from '../context/InterShopContext';
import { useBackHandler } from '../context/BackNavigationContext';
import {
  acceptReceivedInvoice,
  cancelSentInvoice,
  disputeReceivedInvoice,
  getExchangeEvents,
  rejectReceivedInvoice,
} from '../lib/data/interShop';
import { Sheet } from '../components/ui/Sheet';
import { useI18n } from '../i18n';

type InboxTab = 'PENDING' | 'ACCEPTED' | 'REJECTED' | 'DISPUTED' | 'ALL' | 'SENT';

const STATUS_STYLE: Record<InterShopInvoiceStatus, string> = {
  PENDING_ACCEPTANCE: 'bg-amber-100 text-amber-900',
  ACCEPTED: 'bg-emerald-100 text-emerald-900',
  REJECTED: 'bg-rose-100 text-rose-900',
  DISPUTED: 'bg-orange-100 text-orange-900',
  CANCELLED: 'bg-slate-200 text-slate-700',
};

const STATUS_LABEL: Record<InterShopInvoiceStatus, string> = {
  PENDING_ACCEPTANCE: 'Pending Review',
  ACCEPTED: 'Accepted',
  REJECTED: 'Rejected',
  DISPUTED: 'Disputed',
  CANCELLED: 'Cancelled',
};

export const ReceivedBillsPage: React.FC = () => {
  const { shop } = useAuth();
  const { receivedInvoices, sentInvoices, pendingReceivedCount, loading } = useInterShop();
  const { fmtDate } = useI18n();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();

  const [tab, setTab] = useState<InboxTab>('PENDING');
  const [q, setQ] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [minAmt, setMinAmt] = useState('');
  const [maxAmt, setMaxAmt] = useState('');

  const selectedExchangeId = params.get('exchange');
  const selectedInvoice = useMemo(
    () =>
      receivedInvoices.find(x => x.exchange_id === selectedExchangeId) ??
      sentInvoices.find(x => x.exchange_id === selectedExchangeId) ??
      null,
    [receivedInvoices, sentInvoices, selectedExchangeId]
  );

  const [events, setEvents] = useState<InterShopEvent[]>([]);
  const [acceptConfirmOpen, setAcceptConfirmOpen] = useState(false);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectChoice, setRejectChoice] = useState<string>(REJECTION_REASONS_BUYER[0]);
  const [rejectOther, setRejectOther] = useState('');
  const [disputeOpen, setDisputeOpen] = useState(false);
  const [disputeCat, setDisputeCat] = useState<DisputeCategory>('INCORRECT_ITEMS');
  const [disputeExp, setDisputeExp] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useBackHandler(showFilters, () => setShowFilters(false), 'overlay');
  useBackHandler(acceptConfirmOpen, () => setAcceptConfirmOpen(false), 'modal');
  useBackHandler(rejectOpen, () => setRejectOpen(false), 'modal');
  useBackHandler(disputeOpen, () => setDisputeOpen(false), 'modal');

  useEffect(() => {
    if (!selectedInvoice) {
      setEvents([]);
      return;
    }
    getExchangeEvents(selectedInvoice.exchange_id)
      .then(setEvents)
      .catch(() => setEvents([]));
  }, [selectedInvoice?.exchange_id, selectedInvoice?.status]);

  const rs = (p: number) => formatPaiseToINR(p, true);

  const filteredList = useMemo(() => {
    const base = tab === 'SENT' ? sentInvoices : receivedInvoices;
    const needle = q.trim().toLowerCase();
    const minP = minAmt ? Math.round(Number(minAmt) * 100) : null;
    const maxP = maxAmt ? Math.round(Number(maxAmt) * 100) : null;

    return base
      .filter(inv => {
        if (tab === 'PENDING') return inv.status === 'PENDING_ACCEPTANCE';
        if (tab === 'ACCEPTED') return inv.status === 'ACCEPTED';
        if (tab === 'REJECTED') return inv.status === 'REJECTED';
        if (tab === 'DISPUTED') return inv.status === 'DISPUTED';
        return true;
      })
      .filter(inv => {
        if (fromDate && inv.invoice_date < fromDate) return false;
        if (toDate && inv.invoice_date > toDate) return false;
        if (minP !== null && inv.invoice_total < minP) return false;
        if (maxP !== null && inv.invoice_total > maxP) return false;
        if (needle) {
          const hay = `${inv.original_invoice_number} ${inv.seller_shop_name_snapshot} ${inv.seller_gstin_snapshot} ${inv.buyer_shop_name_snapshot} ${inv.buyer_gstin_snapshot}`.toLowerCase();
          if (!hay.includes(needle)) return false;
        }
        return true;
      });
  }, [tab, receivedInvoices, sentInvoices, q, fromDate, toDate, minAmt, maxAmt]);

  const openInvoice = (inv: InterShopInvoice) => {
    setError(null);
    setNotice(null);
    setParams({ exchange: inv.exchange_id }, { replace: true });
  };

  const closeInvoice = () => {
    setAcceptConfirmOpen(false);
    setRejectOpen(false);
    setDisputeOpen(false);
    setParams({}, { replace: true });
  };

  const handleAccept = async () => {
    if (!selectedInvoice || !shop) return;
    setBusy(true);
    setError(null);
    try {
      const { purchaseId } = await acceptReceivedInvoice({
        exchangeId: selectedInvoice.exchange_id,
        buyerShop: shop,
      });
      setAcceptConfirmOpen(false);
      setNotice(`Accepted invoice #${selectedInvoice.original_invoice_number} and created Purchase entry (${purchaseId}).`);
    } catch (e: any) {
      setError(e?.message ?? 'Failed to accept invoice');
    } finally {
      setBusy(false);
    }
  };

  const handleReject = async () => {
    if (!selectedInvoice || !shop) return;
    const reason = rejectChoice === 'Other' ? rejectOther.trim() : rejectChoice;
    if (!reason) {
      setError('Please enter a rejection reason.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await rejectReceivedInvoice({
        exchangeId: selectedInvoice.exchange_id,
        buyerShopId: shop.id,
        reason,
      });
      setRejectOpen(false);
      setRejectOther('');
      setNotice(`Rejected invoice #${selectedInvoice.original_invoice_number}.`);
    } catch (e: any) {
      setError(e?.message ?? 'Failed to reject invoice');
    } finally {
      setBusy(false);
    }
  };

  const handleDispute = async () => {
    if (!selectedInvoice || !shop) return;
    if (!disputeExp.trim()) {
      setError('Please provide a dispute explanation.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await disputeReceivedInvoice({
        exchangeId: selectedInvoice.exchange_id,
        buyerShopId: shop.id,
        category: disputeCat,
        explanation: disputeExp.trim(),
      });
      setDisputeOpen(false);
      setDisputeExp('');
      setNotice(`Dispute raised for invoice #${selectedInvoice.original_invoice_number}.`);
    } catch (e: any) {
      setError(e?.message ?? 'Failed to raise dispute');
    } finally {
      setBusy(false);
    }
  };

  const handleCancelSent = async () => {
    if (!selectedInvoice || !shop) return;
    setBusy(true);
    setError(null);
    try {
      await cancelSentInvoice({
        exchangeId: selectedInvoice.exchange_id,
        sellerShopId: shop.id,
        reason: 'Cancelled by seller',
      });
      setNotice(`Cancelled sent invoice #${selectedInvoice.original_invoice_number}.`);
    } catch (e: any) {
      setError(e?.message ?? 'Failed to cancel sent invoice');
    } finally {
      setBusy(false);
    }
  };

  const printInvoicePdf = (inv: InterShopInvoice) => {
    const doc = new jsPDF({ unit: 'pt', format: 'a4' });
    doc.setFontSize(15);
    doc.text(`Tax Invoice #${inv.original_invoice_number}`, 40, 44);
    doc.setFontSize(10);
    doc.text(`Seller: ${inv.seller_shop_name_snapshot} (${inv.seller_gstin_snapshot})`, 40, 68);
    doc.text(`Buyer: ${inv.buyer_shop_name_snapshot} (${inv.buyer_gstin_snapshot})`, 40, 84);
    doc.text(`Date: ${inv.invoice_date} | Status: ${STATUS_LABEL[inv.status]}`, 40, 100);
    let y = 130;
    inv.invoice_snapshot.items.forEach((it, idx) => {
      doc.text(
        `${idx + 1}. ${it.name} (HSN: ${it.hsn_code || '—'}) × ${it.qty} = ${rs(it.line_total)}`,
        40,
        y
      );
      y += 18;
    });
    y += 12;
    doc.setFontSize(11);
    doc.text(`Grand Total: ${rs(inv.invoice_total)}`, 40, y);
    doc.save(`invoice-${inv.original_invoice_number}.pdf`);
  };

  const isBuyerOfSelected = Boolean(shop && selectedInvoice && selectedInvoice.buyer_shop_id === shop.id);
  const isSellerOfSelected = Boolean(shop && selectedInvoice && selectedInvoice.seller_shop_id === shop.id);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
            <Inbox className="w-6 h-6 text-indigo-700" />
            <span>Received Bills</span>
            {pendingReceivedCount > 0 && (
              <span
                data-testid="received-bills-badge"
                className="px-2.5 py-0.5 rounded-full bg-indigo-700 text-white text-xs font-bold"
              >
                {pendingReceivedCount}
              </span>
            )}
          </h1>
          <p className="text-sm text-slate-600">
            Real-time inter-shop invoice exchange, review, and purchase posting
          </p>
        </div>
      </div>

      {notice && (
        <div role="status" data-testid="received-bills-notice" className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-semibold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}
      {error && (
        <div role="alert" className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Tabs */}
      <div className="flex gap-2 overflow-x-auto pb-1">
        {(
          [
            { id: 'PENDING', label: `Pending (${pendingReceivedCount})` },
            { id: 'ACCEPTED', label: 'Accepted' },
            { id: 'REJECTED', label: 'Rejected' },
            { id: 'DISPUTED', label: 'Disputed' },
            { id: 'ALL', label: 'All Received' },
            { id: 'SENT', label: `Sent (${sentInvoices.length})` },
          ] as Array<{ id: InboxTab; label: string }>
        ).map(t => (
          <button
            key={t.id}
            type="button"
            data-testid={`inbox-tab-${t.id}`}
            onClick={() => setTab(t.id)}
            className={`h-10 px-4 shrink-0 rounded-full text-sm font-semibold ${
              tab === t.id
                ? 'bg-indigo-700 text-white'
                : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Search & Filter bar */}
      <div className="flex gap-2">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
          <input
            type="text"
            value={q}
            onChange={e => setQ(e.target.value)}
            placeholder="Search invoice number, shop name, or GSTIN..."
            className="w-full h-10 pl-9 pr-3 rounded-xl border border-slate-200 bg-white text-sm"
          />
        </div>
        <button
          type="button"
          onClick={() => setShowFilters(f => !f)}
          className={`h-10 px-3.5 rounded-xl border text-sm font-semibold flex items-center gap-2 ${
            fromDate || toDate || minAmt || maxAmt
              ? 'border-indigo-600 bg-indigo-50 text-indigo-800'
              : 'border-slate-200 bg-white text-slate-700'
          }`}
        >
          <SlidersHorizontal className="w-4 h-4" /> Filters
        </button>
      </div>

      {showFilters && (
        <div className="rounded-2xl bg-white border border-slate-200 p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <label className="font-bold text-slate-600">
            Invoice Date From
            <input type="date" value={fromDate} onChange={e => setFromDate(e.target.value)} className="mt-1 w-full h-10 px-3 rounded-xl border border-slate-200 font-normal" />
          </label>
          <label className="font-bold text-slate-600">
            Invoice Date To
            <input type="date" value={toDate} onChange={e => setToDate(e.target.value)} className="mt-1 w-full h-10 px-3 rounded-xl border border-slate-200 font-normal" />
          </label>
          <label className="font-bold text-slate-600">
            Min Amount (₹)
            <input type="number" min={0} value={minAmt} onChange={e => setMinAmt(e.target.value)} className="mt-1 w-full h-10 px-3 rounded-xl border border-slate-200 font-normal" />
          </label>
          <label className="font-bold text-slate-600">
            Max Amount (₹)
            <input type="number" min={0} value={maxAmt} onChange={e => setMaxAmt(e.target.value)} className="mt-1 w-full h-10 px-3 rounded-xl border border-slate-200 font-normal" />
          </label>
        </div>
      )}

      {/* List */}
      {loading && filteredList.length === 0 ? (
        <div className="py-16 flex flex-col items-center justify-center gap-2 text-slate-500">
          <Loader2 className="w-6 h-6 animate-spin" />
          <span className="text-xs font-semibold">Loading inter-shop invoices…</span>
        </div>
      ) : filteredList.length === 0 ? (
        <div className="rounded-2xl bg-white border border-dashed border-slate-300 p-10 text-center space-y-1">
          <Inbox className="w-10 h-10 text-slate-300 mx-auto" />
          <p className="text-sm font-bold text-slate-700">No invoices in this view</p>
          <p className="text-xs text-slate-500">
            {tab === 'SENT'
              ? 'Invoices you send to registered YorLedger buyers will appear here.'
              : 'Invoices sent to your shop by other registered YorLedger sellers appear here in real time.'}
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {filteredList.map(inv => {
            const totalQty = inv.invoice_snapshot.items.reduce((s, it) => s + it.qty, 0);
            const counterpartyName =
              tab === 'SENT' ? inv.buyer_shop_name_snapshot : inv.seller_shop_name_snapshot;
            const counterpartyGstin =
              tab === 'SENT' ? inv.buyer_gstin_snapshot : inv.seller_gstin_snapshot;
            return (
              <button
                key={inv.exchange_id}
                type="button"
                data-testid={`exchange-row-${inv.exchange_id}`}
                onClick={() => openInvoice(inv)}
                className="w-full text-left rounded-2xl bg-white border border-slate-200 hover:border-indigo-300 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-base font-bold text-slate-900">{counterpartyName}</span>
                    <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${STATUS_STYLE[inv.status]}`}>
                      {STATUS_LABEL[inv.status]}
                    </span>
                  </div>
                  <p className="text-xs font-mono text-slate-500">{counterpartyGstin}</p>
                  <p className="text-xs text-slate-600">
                    Invoice <strong>#{inv.original_invoice_number}</strong> · Date {fmtDate(inv.invoice_date)} ·{' '}
                    {inv.invoice_snapshot.items.length} item(s), {totalQty} qty · Received {fmtDate(inv.sent_at)}
                  </p>
                </div>
                <div className="text-left sm:text-right shrink-0">
                  <p className="text-lg font-extrabold text-slate-900 tabular-nums">{rs(inv.invoice_total)}</p>
                  {inv.purchase_entry_id && (
                    <p className="text-[11px] font-semibold text-emerald-700">Purchase recorded</p>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Invoice Preview Sheet */}
      {selectedInvoice && (
        <Sheet
          title={`Invoice #${selectedInvoice.original_invoice_number}`}
          onClose={closeInvoice}
          wide
        >
          <div className="p-4 sm:p-6 space-y-5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className={`px-2.5 py-1 rounded-full font-bold ${STATUS_STYLE[selectedInvoice.status]}`}>
                {STATUS_LABEL[selectedInvoice.status]}
              </span>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => printInvoicePdf(selectedInvoice)}
                  className="h-9 px-3 rounded-xl border border-slate-300 font-bold text-slate-700 inline-flex items-center gap-1.5"
                >
                  <FileText className="w-4 h-4" /> Print / PDF
                </button>
                {selectedInvoice.purchase_entry_id && isBuyerOfSelected && (
                  <button
                    type="button"
                    data-testid="view-created-purchase-btn"
                    onClick={() => {
                      const pid = selectedInvoice.purchase_entry_id!;
                      closeInvoice();
                      navigate(`/history?bill=${pid}`);
                    }}
                    className="h-9 px-3 rounded-xl bg-emerald-700 text-white font-bold"
                  >
                    Open Purchase in History →
                  </button>
                )}
              </div>
            </div>

            {/* Seller & Buyer Info */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-0.5">
                <p className="text-[10px] font-bold text-slate-500 uppercase">Seller</p>
                <p className="text-sm font-bold text-slate-900">{selectedInvoice.seller_shop_name_snapshot}</p>
                <p className="font-mono text-slate-700">{selectedInvoice.seller_gstin_snapshot}</p>
                <p className="text-slate-600">{selectedInvoice.seller_address_snapshot || '—'}</p>
                <p className="text-slate-600">
                  {selectedInvoice.seller_state_snapshot} ({selectedInvoice.seller_state_code_snapshot})
                </p>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-0.5">
                <p className="text-[10px] font-bold text-slate-500 uppercase">Buyer</p>
                <p className="text-sm font-bold text-slate-900">{selectedInvoice.buyer_shop_name_snapshot}</p>
                <p className="font-mono text-slate-700">{selectedInvoice.buyer_gstin_snapshot}</p>
                <p className="text-slate-600">{selectedInvoice.buyer_address_snapshot || '—'}</p>
                <p className="text-slate-600">
                  {selectedInvoice.buyer_state_snapshot} ({selectedInvoice.buyer_state_code_snapshot})
                </p>
              </div>
            </div>

            {/* Line Items */}
            <div className="rounded-xl border border-slate-200 overflow-x-auto">
              <table className="min-w-full text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="p-2.5 text-left">Item</th>
                    <th className="p-2.5 text-left">HSN</th>
                    <th className="p-2.5 text-right">Qty</th>
                    <th className="p-2.5 text-right">Rate</th>
                    <th className="p-2.5 text-right">Taxable</th>
                    <th className="p-2.5 text-right">GST</th>
                    <th className="p-2.5 text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {selectedInvoice.invoice_snapshot.items.map((it, idx) => (
                    <tr key={idx}>
                      <td className="p-2.5 font-semibold text-slate-900">
                        {it.name}
                        {it.description && <span className="block text-[11px] font-normal text-slate-500">{it.description}</span>}
                      </td>
                      <td className="p-2.5 font-mono">{it.hsn_code || '—'}</td>
                      <td className="p-2.5 text-right">{it.qty} {it.unit || 'Pcs'}</td>
                      <td className="p-2.5 text-right tabular-nums">{rs(it.rate)}</td>
                      <td className="p-2.5 text-right tabular-nums">{rs(it.taxable_paise ?? it.line_total)}</td>
                      <td className="p-2.5 text-right">{((it.gst_bp ?? selectedInvoice.invoice_snapshot.gst_bp) / 100).toFixed(1)}%</td>
                      <td className="p-2.5 text-right font-semibold tabular-nums">{rs(it.line_total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Totals */}
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 space-y-1.5">
              <div className="flex justify-between"><span>Taxable Amount</span><span className="tabular-nums">{rs(selectedInvoice.invoice_snapshot.subtotal)}</span></div>
              {selectedInvoice.invoice_snapshot.tax_mode === 'INTRA' ? (
                <>
                  <div className="flex justify-between"><span>CGST</span><span className="tabular-nums">{rs(selectedInvoice.invoice_snapshot.cgst)}</span></div>
                  <div className="flex justify-between"><span>SGST</span><span className="tabular-nums">{rs(selectedInvoice.invoice_snapshot.sgst)}</span></div>
                </>
              ) : (
                <div className="flex justify-between"><span>IGST</span><span className="tabular-nums">{rs(selectedInvoice.invoice_snapshot.igst)}</span></div>
              )}
              <div className="flex justify-between text-base font-extrabold text-slate-900 pt-1 border-t border-slate-200">
                <span>Grand Total</span>
                <span className="tabular-nums">{rs(selectedInvoice.invoice_total)}</span>
              </div>
            </div>

            {selectedInvoice.rejection_reason && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-900">
                <strong>Rejection Reason:</strong> {selectedInvoice.rejection_reason}
              </div>
            )}
            {selectedInvoice.dispute_details && (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900">
                <strong>Dispute ({selectedInvoice.dispute_details.category}):</strong>{' '}
                {selectedInvoice.dispute_details.explanation}
              </div>
            )}

            {/* Buyer Actions */}
            {isBuyerOfSelected && canBuyerActOnExchange(selectedInvoice.status) && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2">
                <button
                  type="button"
                  data-testid="accept-bill-btn"
                  disabled={busy}
                  onClick={() => setAcceptConfirmOpen(true)}
                  className="h-11 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold flex items-center justify-center gap-1.5"
                >
                  <CheckCircle2 className="w-4 h-4" /> Accept Bill
                </button>
                <button
                  type="button"
                  data-testid="reject-bill-btn"
                  disabled={busy}
                  onClick={() => setRejectOpen(true)}
                  className="h-11 rounded-xl bg-rose-700 hover:bg-rose-800 text-white font-bold flex items-center justify-center gap-1.5"
                >
                  <XCircle className="w-4 h-4" /> Reject Bill
                </button>
                <button
                  type="button"
                  data-testid="dispute-bill-btn"
                  disabled={busy}
                  onClick={() => setDisputeOpen(true)}
                  className="h-11 rounded-xl border-2 border-amber-400 text-amber-900 font-bold flex items-center justify-center gap-1.5"
                >
                  <ShieldAlert className="w-4 h-4" /> Raise Dispute
                </button>
              </div>
            )}

            {/* Seller Cancel Action */}
            {isSellerOfSelected && canSellerCancelExchange(selectedInvoice.status) && (
              <button
                type="button"
                disabled={busy}
                onClick={handleCancelSent}
                className="h-10 px-4 rounded-xl border border-rose-300 text-rose-700 font-bold flex items-center gap-1.5"
              >
                <Send className="w-4 h-4" /> Cancel Sent Invoice
              </button>
            )}

            {/* Event History */}
            {events.length > 0 && (
              <div className="pt-2 border-t border-slate-200 space-y-1.5">
                <p className="font-bold text-slate-700">Exchange Timeline</p>
                {events.map(ev => (
                  <p key={ev.id} className="text-[11px] text-slate-600">
                    <strong>{ev.type}</strong> · {ev.at ? fmtDate(ev.at) : ''} {ev.note ? `— ${ev.note}` : ''}
                  </p>
                ))}
              </div>
            )}
          </div>
        </Sheet>
      )}

      {/* Accept Confirmation Dialog */}
      {acceptConfirmOpen && selectedInvoice && (
        <div role="dialog" aria-modal="true" data-testid="accept-confirm-modal" className="fixed inset-0 z-[60] bg-slate-900/60 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-5 space-y-4 shadow-2xl">
            <h3 className="text-base font-bold text-slate-900">Accept Purchase Invoice?</h3>
            <p className="text-xs text-slate-700">
              Are you sure you want to accept this purchase invoice? This will create a purchase entry in your shop&apos;s records.
            </p>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={() => setAcceptConfirmOpen(false)} className="h-10 rounded-xl border border-slate-300 text-xs font-bold">Cancel</button>
              <button type="button" data-testid="confirm-accept-bill-btn" disabled={busy} onClick={handleAccept} className="h-10 rounded-xl bg-emerald-700 text-white text-xs font-bold disabled:opacity-50">
                {busy ? 'Accepting…' : 'Confirm Accept'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reject Reason Dialog */}
      {rejectOpen && selectedInvoice && (
        <div role="dialog" aria-modal="true" data-testid="reject-bill-modal" className="fixed inset-0 z-[60] bg-slate-900/60 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-5 space-y-4 shadow-2xl">
            <h3 className="text-base font-bold text-slate-900">Reject Received Invoice</h3>
            <label className="block text-xs font-bold text-slate-700">
              Rejection Reason
              <select value={rejectChoice} onChange={e => setRejectChoice(e.target.value)} className="mt-1 w-full h-10 px-3 rounded-xl border border-slate-300 font-normal">
                {REJECTION_REASONS_BUYER.map(r => <option key={r} value={r}>{r}</option>)}
              </select>
            </label>
            {rejectChoice === 'Other' && (
              <textarea rows={3} value={rejectOther} onChange={e => setRejectOther(e.target.value)} placeholder="Explain the rejection reason..." className="w-full p-2.5 rounded-xl border border-slate-300 text-xs" />
            )}
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={() => setRejectOpen(false)} className="h-10 rounded-xl border border-slate-300 text-xs font-bold">Cancel</button>
              <button type="button" data-testid="confirm-reject-bill-btn" disabled={busy} onClick={handleReject} className="h-10 rounded-xl bg-rose-700 text-white text-xs font-bold disabled:opacity-50">
                {busy ? 'Rejecting…' : 'Confirm Reject'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Dispute Dialog */}
      {disputeOpen && selectedInvoice && (
        <div role="dialog" aria-modal="true" data-testid="dispute-bill-modal" className="fixed inset-0 z-[60] bg-slate-900/60 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-5 space-y-4 shadow-2xl">
            <h3 className="text-base font-bold text-slate-900">Raise Invoice Dispute</h3>
            <label className="block text-xs font-bold text-slate-700">
              Category
              <select value={disputeCat} onChange={e => setDisputeCat(e.target.value as DisputeCategory)} className="mt-1 w-full h-10 px-3 rounded-xl border border-slate-300 font-normal">
                {DISPUTE_CATEGORIES.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
              </select>
            </label>
            <textarea rows={3} data-testid="dispute-explanation-input" value={disputeExp} onChange={e => setDisputeExp(e.target.value)} placeholder="Describe the discrepancy..." className="w-full p-2.5 rounded-xl border border-slate-300 text-xs" />
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={() => setDisputeOpen(false)} className="h-10 rounded-xl border border-slate-300 text-xs font-bold">Cancel</button>
              <button type="button" data-testid="confirm-dispute-bill-btn" disabled={busy} onClick={handleDispute} className="h-10 rounded-xl bg-amber-700 text-white text-xs font-bold disabled:opacity-50">
                {busy ? 'Submitting…' : 'Submit Dispute'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
