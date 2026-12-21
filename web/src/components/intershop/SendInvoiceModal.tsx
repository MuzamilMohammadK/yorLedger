import React, { useEffect, useState } from 'react';
import { CheckCircle2, Loader2, Search, Send, ShieldCheck, AlertTriangle } from 'lucide-react';
import {
  buildInterShopExchangeId,
  formatPaiseToINR,
  InterShopInvoice,
  ShopDirectoryEntry,
  Transaction,
  validateGSTIN,
} from '@yorbalance/shared';
import { useAuth } from '../../context/AuthContext';
import { useInterShop } from '../../context/InterShopContext';
import {
  cancelSentInvoice,
  findRegisteredShopByGstin,
  searchRegisteredShops,
  sendInvoiceToShop,
} from '../../lib/data/interShop';
import { Sheet } from '../ui/Sheet';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  bill: Transaction;
  onSent?: (ex: InterShopInvoice) => void;
}

export const SendInvoiceModal: React.FC<Props> = ({ isOpen, onClose, bill, onSent }) => {
  const { shop } = useAuth();
  const { sentInvoices } = useInterShop();
  const [queryText, setQueryText] = useState('');
  const [results, setResults] = useState<ShopDirectoryEntry[]>([]);
  const [searching, setSearching] = useState(false);
  const [selectedBuyer, setSelectedBuyer] = useState<ShopDirectoryEntry | null>(null);
  const [paymentTerms, setPaymentTerms] = useState('');
  const [confirmStep, setConfirmStep] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const exchangeId = shop ? buildInterShopExchangeId(shop.id, bill.id) : '';
  const existingExchange = sentInvoices.find(x => x.exchange_id === exchangeId) ?? null;

  useEffect(() => {
    if (!isOpen || !shop) return;
    setError(null);
    setSuccess(null);
    setConfirmStep(false);
    setSelectedBuyer(null);
    let active = true;
    setSearching(true);
    searchRegisteredShops('', shop.id)
      .then(list => {
        if (active) setResults(list);
      })
      .catch(e => {
        if (active) setError(e?.message ?? 'Failed to load registered shops');
      })
      .finally(() => {
        if (active) setSearching(false);
      });
    return () => {
      active = false;
    };
  }, [isOpen, shop?.id]);

  if (!isOpen || !shop) return null;

  const handleSearch = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setError(null);
    setSearching(true);
    try {
      const trimmed = queryText.trim();
      if (trimmed.length === 15 && validateGSTIN(trimmed).valid) {
        const exact = await findRegisteredShopByGstin(trimmed, shop.id);
        setResults(exact ? [exact] : []);
        if (!exact) setError('No registered active YorLedger shop found for this GSTIN.');
      } else {
        const list = await searchRegisteredShops(trimmed, shop.id);
        setResults(list);
        if (!list.length) setError('No matching registered YorLedger shops found.');
      }
    } catch (err: any) {
      setError(err?.message ?? 'Search failed');
    } finally {
      setSearching(false);
    }
  };

  const handleSend = async () => {
    if (!selectedBuyer) return;
    setBusy(true);
    setError(null);
    try {
      const ex = await sendInvoiceToShop({
        sellerShop: shop,
        buyer: selectedBuyer,
        bill,
        paymentTerms,
      });
      setSuccess(`Invoice #${bill.invoice_number} delivered to ${selectedBuyer.name}.`);
      setConfirmStep(false);
      onSent?.(ex);
    } catch (err: any) {
      setError(err?.message ?? 'Failed to send invoice');
    } finally {
      setBusy(false);
    }
  };

  const handleCancelExchange = async () => {
    if (!existingExchange) return;
    setBusy(true);
    setError(null);
    try {
      await cancelSentInvoice({
        exchangeId: existingExchange.exchange_id,
        sellerShopId: shop.id,
        reason: 'Cancelled by seller before acceptance',
      });
      setSuccess('Sent invoice cancelled.');
    } catch (err: any) {
      setError(err?.message ?? 'Could not cancel sent invoice');
    } finally {
      setBusy(false);
    }
  };

  const rs = (p: number) => formatPaiseToINR(p, true);

  return (
    <Sheet title={`Send Invoice #${bill.invoice_number}`} onClose={onClose} wide>
      <div className="p-4 sm:p-6 space-y-4">
        {error && (
          <div role="alert" className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}
        {success && (
          <div role="status" className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-semibold flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{success}</span>
          </div>
        )}

        {existingExchange && existingExchange.status !== 'CANCELLED' ? (
          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-bold text-slate-900">Inter-Shop Delivery Status</span>
              <span className="px-2.5 py-0.5 rounded-full bg-indigo-100 text-indigo-800 font-bold">
                {existingExchange.status.replace('_', ' ')}
              </span>
            </div>
            <p className="text-slate-700">
              Recipient: <strong>{existingExchange.buyer_shop_name_snapshot}</strong> ({existingExchange.buyer_gstin_snapshot})
            </p>
            <p className="text-slate-500">Exchange ID: <span className="font-mono">{existingExchange.exchange_id}</span></p>
            {existingExchange.rejection_reason && (
              <p className="p-2 rounded-lg bg-rose-50 text-rose-800">
                Rejection reason: {existingExchange.rejection_reason}
              </p>
            )}
            {existingExchange.dispute_details && (
              <p className="p-2 rounded-lg bg-amber-50 text-amber-900">
                Dispute ({existingExchange.dispute_details.category}): {existingExchange.dispute_details.explanation}
              </p>
            )}
            {(existingExchange.status === 'PENDING_ACCEPTANCE' || existingExchange.status === 'DISPUTED') && (
              <button
                type="button"
                disabled={busy}
                onClick={handleCancelExchange}
                className="h-10 px-4 rounded-xl border border-rose-300 text-rose-700 font-bold hover:bg-rose-50"
              >
                {busy ? 'Cancelling…' : 'Cancel Sent Invoice'}
              </button>
            )}
          </div>
        ) : !confirmStep ? (
          <>
            <p className="text-xs text-slate-600">
              Search for a verified registered YorLedger buyer shop by GSTIN or Shop Name.
            </p>
            <form onSubmit={handleSearch} className="flex gap-2">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                <input
                  type="text"
                  data-testid="buyer-search-input"
                  value={queryText}
                  onChange={e => setQueryText(e.target.value)}
                  placeholder="Enter buyer GSTIN or shop name..."
                  className="w-full h-10 pl-9 pr-3 rounded-xl border border-slate-300 text-sm"
                />
              </div>
              <button
                type="submit"
                disabled={searching}
                className="h-10 px-4 rounded-xl bg-slate-800 text-white text-xs font-bold"
              >
                {searching ? 'Searching…' : 'Search'}
              </button>
            </form>

            <div className="max-h-60 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-xl">
              {searching ? (
                <div className="p-6 flex items-center justify-center gap-2 text-xs text-slate-500">
                  <Loader2 className="w-4 h-4 animate-spin" /> Loading registered shops…
                </div>
              ) : results.length === 0 ? (
                <p className="p-4 text-xs text-slate-500 text-center">No registered YorLedger shops found.</p>
              ) : (
                results.map(r => {
                  const active = selectedBuyer?.shop_id === r.shop_id;
                  return (
                    <button
                      key={r.shop_id}
                      type="button"
                      data-testid={`buyer-option-${r.shop_id}`}
                      onClick={() => setSelectedBuyer(r)}
                      className={`w-full p-3 text-left flex items-center justify-between gap-3 ${
                        active ? 'bg-indigo-50' : 'bg-white hover:bg-slate-50'
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-slate-900 truncate flex items-center gap-1.5">
                          <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                          <span>{r.name}</span>
                        </p>
                        <p className="text-xs font-mono text-slate-600">{r.gstin}</p>
                        <p className="text-[11px] text-slate-500 truncate">
                          {r.state} ({r.state_code}) {r.address ? `· ${r.address}` : ''}
                        </p>
                      </div>
                      {active && (
                        <span className="px-2 py-0.5 rounded bg-indigo-700 text-white text-[10px] font-bold shrink-0">
                          Selected
                        </span>
                      )}
                    </button>
                  );
                })
              )}
            </div>

            {selectedBuyer && (
              <div className="space-y-3 pt-2 border-t border-slate-200">
                <label className="block text-xs font-bold text-slate-700">
                  Payment Terms (optional)
                  <input
                    type="text"
                    value={paymentTerms}
                    onChange={e => setPaymentTerms(e.target.value)}
                    placeholder="e.g. Net 30 days"
                    className="mt-1 w-full h-10 px-3 rounded-xl border border-slate-300 text-xs font-normal"
                  />
                </label>
                <button
                  type="button"
                  data-testid="review-send-btn"
                  onClick={() => setConfirmStep(true)}
                  className="w-full h-11 rounded-xl bg-indigo-700 text-white text-sm font-bold"
                >
                  Review &amp; Confirm Delivery
                </button>
              </div>
            )}
          </>
        ) : (
          selectedBuyer && (
            <div className="space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <p className="font-bold text-slate-500 uppercase text-[10px]">Seller</p>
                  <p className="font-bold text-slate-900 mt-0.5">{shop.name}</p>
                  <p className="font-mono text-slate-600">{shop.gstin}</p>
                </div>
                <div className="p-3 rounded-xl bg-indigo-50 border border-indigo-200">
                  <p className="font-bold text-indigo-700 uppercase text-[10px]">Verified Recipient</p>
                  <p className="font-bold text-slate-900 mt-0.5">{selectedBuyer.name}</p>
                  <p className="font-mono text-slate-700">{selectedBuyer.gstin}</p>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 overflow-hidden">
                <div className="bg-slate-50 px-3 py-2 border-b border-slate-200 flex justify-between font-bold">
                  <span>Invoice #{bill.invoice_number}</span>
                  <span>{bill.invoice_date}</span>
                </div>
                <div className="divide-y divide-slate-100 max-h-40 overflow-y-auto">
                  {(bill.items ?? []).map((it, idx) => (
                    <div key={idx} className="px-3 py-2 flex justify-between">
                      <span>
                        {it.item_name} × {it.quantity}
                      </span>
                      <span className="font-semibold tabular-nums">{rs(it.amount_paise)}</span>
                    </div>
                  ))}
                </div>
                <div className="bg-slate-50 px-3 py-2 border-t border-slate-200 space-y-1">
                  <div className="flex justify-between"><span>Taxable</span><span>{rs(bill.subtotal_paise)}</span></div>
                  <div className="flex justify-between"><span>GST</span><span>{rs(bill.tax_paise)}</span></div>
                  <div className="flex justify-between font-bold text-sm text-slate-900">
                    <span>Grand Total</span><span>{rs(bill.grand_total_paise)}</span>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmStep(false)}
                  className="h-11 rounded-xl border border-slate-300 font-bold text-slate-700"
                >
                  Back
                </button>
                <button
                  type="button"
                  data-testid="confirm-send-invoice-btn"
                  disabled={busy}
                  onClick={handleSend}
                  className="h-11 rounded-xl bg-indigo-700 text-white font-bold flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                  {busy ? 'Sending…' : 'Confirm & Send'}
                </button>
              </div>
            </div>
          )
        )}
      </div>
    </Sheet>
  );
};
