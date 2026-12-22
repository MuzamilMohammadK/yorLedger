import React, { useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  BookOpen,
  Calendar,
  MapPin,
  MessageCircle,
  Pencil,
  Phone,
  Plus,
  Receipt,
  User as UserIcon
} from 'lucide-react';
import { Party, Transaction, formatPaiseToINR, getStateByCode } from '@yorbalance/shared';
import { useI18n } from '../i18n';
import { api } from '../lib/api';
import { useLive } from '../lib/useLiveData';
import { useShell } from '../components/layout/AppShell';
import { PartyFormModal } from '../components/parties/PartyFormModal';
import { TransactionsTable } from '../components/simple/TransactionsTable';
import { BillDetailsSheet } from '../components/simple/BillDetailsSheet';

export const CustomerProfilePage: React.FC = () => {
  const { partyId } = useParams<{ partyId: string }>();
  const { t, fmtDate } = useI18n();
  const navigate = useNavigate();
  const shell = useShell();

  const [editing, setEditing] = useState(false);
  const [selectedBill, setSelectedBill] = useState<Transaction | null>(null);
  const [historyTab, setHistoryTab] = useState<'ALL' | 'SALES' | 'DUES' | 'PAYMENTS' | 'RETURNS'>('ALL');

  const { data: partyData, error: partiesError } = useLive(() => api.getParties(), []);
  const { data: bills, error: billsError } = useLive(() => api.getAllBills(), []);
  const partiesLoading = partyData === null && !partiesError;
  const billsLoading = bills === null && !billsError;

  const party: Party | null = useMemo(
    () => (partyData?.parties ?? []).find(p => p.id === partyId) ?? null,
    [partyData, partyId]
  );

  const partyBills = useMemo(
    () =>
      (bills ?? [])
        .filter(b => b.party_id === partyId)
        .sort((a, b) => (b.invoice_date || '').localeCompare(a.invoice_date || '')),
    [bills, partyId]
  );

  const relationship = useMemo(() => {
    let salesCount = 0;
    let totalBilledPaise = 0;
    let totalReceivedPaise = 0;
    let saleNet = 0;
    let purNet = 0;
    let lastTxDate: string | null = null;

    const paymentRows: Array<{ id: string; billNo: string; date: string; mode: string; amount: number }> = [];
    const returnRows: Array<{ id: string; billNo: string; date: string; reason: string; amount: number }> = [];

    for (const b of partyBills) {
      if (!lastTxDate || (b.invoice_date && b.invoice_date > lastTxDate)) {
        lastTxDate = b.invoice_date;
      }
      const due = b.grand_total_paise - (b.return_paise ?? 0) - b.paid_paise;
      if (b.type === 'SALE') {
        salesCount += 1;
        totalBilledPaise += Math.max(0, b.grand_total_paise - (b.return_paise ?? 0));
        totalReceivedPaise += b.paid_paise;
        saleNet += due;
      } else {
        purNet += due;
      }

      for (const p of b.payments ?? []) {
        paymentRows.push({
          id: p.id,
          billNo: `${b.invoice_prefix ?? ''}${b.invoice_number}`,
          date: p.payment_date || b.invoice_date,
          mode: p.payment_mode || '—',
          amount: p.amount_paise
        });
      }
      for (const r of b.returns ?? []) {
        returnRows.push({
          id: r.id,
          billNo: `${b.invoice_prefix ?? ''}${b.invoice_number}`,
          date: r.return_date || b.invoice_date,
          reason: r.reason || 'Return',
          amount: r.amount_paise
        });
      }
    }

    const outstandingBalance = Math.max(0, saleNet) - Math.max(0, purNet);
    const creditBalance = Math.max(0, -saleNet) + Math.max(0, -purNet);

    return {
      salesCount,
      totalBilledPaise,
      totalReceivedPaise,
      outstandingBalance,
      creditBalance,
      lastTxDate,
      paymentRows: paymentRows.sort((a, b) => (b.date || '').localeCompare(a.date || '')),
      returnRows: returnRows.sort((a, b) => (b.date || '').localeCompare(a.date || ''))
    };
  }, [partyBills]);

  const rs = (p: number) => formatPaiseToINR(p, true);

  if (partiesLoading && !party) {
    return (
      <div className="p-8 flex justify-center">
        <div className="w-8 h-8 border-4 border-indigo-700 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (!party) {
    return (
      <div className="max-w-xl mx-auto rounded-2xl bg-white border border-slate-200 p-6 text-center space-y-4" data-testid="customer-not-found">
        <UserIcon className="w-10 h-10 text-slate-400 mx-auto" />
        <div>
          <h1 className="text-lg font-bold text-slate-900">Customer Profile Not Found</h1>
          <p className="text-xs text-slate-500 mt-1">
            This customer record may have been removed or belongs to another shop.
          </p>
        </div>
        <button
          type="button"
          onClick={() => navigate('/parties')}
          className="h-10 px-4 rounded-xl bg-indigo-700 text-white text-xs font-bold inline-flex items-center gap-1.5"
        >
          <ArrowLeft className="w-4 h-4" /> Back to Parties
        </button>
      </div>
    );
  }

  const stateName = getStateByCode(party.state_code)?.name ?? party.state ?? '—';
  const filteredBills =
    historyTab === 'SALES'
      ? partyBills.filter(b => b.type === 'SALE')
      : historyTab === 'DUES'
        ? partyBills.filter(b => b.pending_paise > 0)
        : partyBills;

  return (
    <div className="space-y-5" data-testid="customer-profile-page">
      {/* Top Back Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          data-testid="back-to-parties-btn"
          onClick={() => navigate('/parties')}
          className="h-9 px-3 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 inline-flex items-center gap-1.5"
        >
          <ArrowLeft className="w-4 h-4" /> Back to Parties
        </button>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="edit-customer-btn"
            onClick={() => setEditing(true)}
            className="h-9 px-3.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 inline-flex items-center gap-1.5"
          >
            <Pencil className="w-3.5 h-3.5" /> {t('edit')}
          </button>
          <button
            type="button"
            onClick={() => navigate(`/ledger?party=${party.id}`)}
            className="h-9 px-3.5 rounded-xl bg-indigo-700 hover:bg-indigo-800 text-white text-xs font-bold inline-flex items-center gap-1.5"
          >
            <BookOpen className="w-3.5 h-3.5" /> {t('open_ledger')}
          </button>
          <button
            type="button"
            onClick={() => shell.openNewBill({ partyId: party.id })}
            className="h-9 px-3.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold inline-flex items-center gap-1.5"
          >
            <Plus className="w-3.5 h-3.5" /> {t('new_bill')}
          </button>
        </div>
      </div>

      {/* Customer Identity Header */}
      <div className="rounded-2xl bg-white border border-slate-200 p-5 space-y-4 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="w-14 h-14 rounded-full bg-indigo-100 text-indigo-800 flex items-center justify-center text-xl font-extrabold shrink-0">
              {party.name.trim().charAt(0).toUpperCase()}
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-xl font-extrabold text-slate-900" data-testid="customer-profile-name">
                  {party.name}
                </h1>
                <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-indigo-50 text-indigo-800 border border-indigo-100">
                  {t(`type_${party.type}` as any)}
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Owner: <strong className="text-slate-700">{party.owner_name}</strong> · ID: <span className="font-mono">{party.id}</span>
              </p>
              <p className="text-xs text-slate-500 flex items-center gap-1.5 mt-0.5">
                <Calendar className="w-3.5 h-3.5" />
                Joined {fmtDate(party.joined_on)}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <a
              href={`tel:${party.phone}`}
              className="h-9 px-3 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5"
            >
              <Phone className="w-3.5 h-3.5" /> {t('call')}
            </a>
            <a
              href={`https://wa.me/91${party.phone}`}
              target="_blank"
              rel="noopener noreferrer"
              className="h-9 px-3 rounded-xl bg-[#25D366] text-white text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <MessageCircle className="w-3.5 h-3.5" /> {t('whatsapp')}
            </a>
          </div>
        </div>

        {/* Contact Information */}
        <div className="pt-3 border-t border-slate-100 grid sm:grid-cols-3 gap-3 text-xs">
          <div className="flex items-start gap-2">
            <Phone className="w-4 h-4 text-slate-400 mt-0.5 shrink-0" />
            <div>
              <p className="text-slate-500">Phone</p>
              <p className="font-semibold text-slate-900">
                {[party.phone, ...(party.additional_phones ?? [])].join(', ')}
              </p>
            </div>
          </div>
          <div className="flex items-start gap-2">
            <Receipt className="w-4 h-4 text-slate-400 mt-0.5 shrink-0" />
            <div>
              <p className="text-slate-500">GSTIN</p>
              <p className="font-mono font-semibold text-slate-900">{party.gstin || 'Unregistered'}</p>
            </div>
          </div>
          <div className="flex items-start gap-2">
            <MapPin className="w-4 h-4 text-slate-400 mt-0.5 shrink-0" />
            <div>
              <p className="text-slate-500">Address &amp; State</p>
              <p className="font-semibold text-slate-900">
                {[party.address, stateName, party.pin_code].filter(Boolean).join(', ')}
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Business Relationship Summary */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3" data-testid="customer-relationship-cards">
        <div className="rounded-2xl bg-white border border-slate-200 p-3.5">
          <p className="text-[11px] font-bold uppercase text-slate-400">Sales Invoices</p>
          <p className="text-lg font-extrabold text-slate-900 mt-1 tabular-nums">{relationship.salesCount}</p>
        </div>
        <div className="rounded-2xl bg-white border border-slate-200 p-3.5">
          <p className="text-[11px] font-bold uppercase text-slate-400">Total Billed</p>
          <p className="text-lg font-extrabold text-slate-900 mt-1 tabular-nums">{rs(relationship.totalBilledPaise)}</p>
        </div>
        <div className="rounded-2xl bg-white border border-slate-200 p-3.5">
          <p className="text-[11px] font-bold uppercase text-slate-400">Total Received</p>
          <p className="text-lg font-extrabold text-emerald-700 mt-1 tabular-nums">{rs(relationship.totalReceivedPaise)}</p>
        </div>
        <div className="rounded-2xl bg-white border border-slate-200 p-3.5">
          <p className="text-[11px] font-bold uppercase text-slate-400">Outstanding</p>
          <p className={`text-lg font-extrabold mt-1 tabular-nums ${relationship.outstandingBalance > 0 ? 'text-rose-700' : 'text-slate-900'}`}>
            {relationship.creditBalance > 0 ? `Credit ${rs(relationship.creditBalance)}` : rs(relationship.outstandingBalance)}
          </p>
        </div>
        <div className="rounded-2xl bg-white border border-slate-200 p-3.5 col-span-2 lg:col-span-1">
          <p className="text-[11px] font-bold uppercase text-slate-400">Last Transaction</p>
          <p className="text-sm font-bold text-slate-900 mt-1.5">
            {relationship.lastTxDate ? fmtDate(relationship.lastTxDate) : 'No transactions'}
          </p>
        </div>
      </div>

      {/* Transaction History */}
      <div className="rounded-2xl bg-white border border-slate-200 p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-bold text-slate-900">Transaction History</h2>
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                { id: 'ALL', label: `All (${partyBills.length})` },
                { id: 'SALES', label: `Sales (${relationship.salesCount})` },
                { id: 'DUES', label: `Dues (${partyBills.filter(b => b.pending_paise > 0).length})` },
                { id: 'PAYMENTS', label: `Payments (${relationship.paymentRows.length})` },
                { id: 'RETURNS', label: `Returns (${relationship.returnRows.length})` }
              ] as const
            ).map(tb => (
              <button
                key={tb.id}
                type="button"
                onClick={() => setHistoryTab(tb.id)}
                className={`h-8 px-3 rounded-full text-xs font-semibold ${
                  historyTab === tb.id
                    ? 'bg-indigo-700 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {tb.label}
              </button>
            ))}
          </div>
        </div>

        {billsLoading && partyBills.length === 0 ? (
          <p className="text-xs text-slate-500 py-4">Loading transactions…</p>
        ) : historyTab === 'PAYMENTS' ? (
          relationship.paymentRows.length === 0 ? (
            <p className="text-xs text-slate-500 py-4">No payments recorded for this customer yet.</p>
          ) : (
            <div className="divide-y divide-slate-100 text-xs">
              {relationship.paymentRows.map(p => (
                <div key={p.id} className="py-2.5 flex items-center justify-between gap-2">
                  <div>
                    <p className="font-bold text-slate-900">Invoice #{p.billNo}</p>
                    <p className="text-slate-500">{fmtDate(p.date)} · {p.mode}</p>
                  </div>
                  <span className="font-bold text-emerald-700 tabular-nums">{rs(p.amount)}</span>
                </div>
              ))}
            </div>
          )
        ) : historyTab === 'RETURNS' ? (
          relationship.returnRows.length === 0 ? (
            <p className="text-xs text-slate-500 py-4">No returns or adjustments recorded.</p>
          ) : (
            <div className="divide-y divide-slate-100 text-xs">
              {relationship.returnRows.map(r => (
                <div key={r.id} className="py-2.5 flex items-center justify-between gap-2">
                  <div>
                    <p className="font-bold text-slate-900">Invoice #{r.billNo}</p>
                    <p className="text-slate-500">{fmtDate(r.date)} · {r.reason}</p>
                  </div>
                  <span className="font-bold text-amber-800 tabular-nums">{rs(r.amount)}</span>
                </div>
              ))}
            </div>
          )
        ) : (
          <TransactionsTable rows={filteredBills} detailed onOpen={r => { const found = partyBills.find(b => b.id === r.id); if (found) setSelectedBill(found); }} />
        )}
      </div>

      {selectedBill && <BillDetailsSheet bill={selectedBill} onClose={() => setSelectedBill(null)} />}

      <PartyFormModal
        isOpen={editing}
        onClose={() => setEditing(false)}
        initialParty={party}
        onSuccess={() => setEditing(false)}
      />
    </div>
  );
};
