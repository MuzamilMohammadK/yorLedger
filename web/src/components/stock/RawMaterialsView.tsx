import React, { useState } from 'react';
import { Plus, Scale, Layers, Search } from 'lucide-react';
import { RawMaterialSummary, Weaver, formatPaiseToINR, RawMaterialTxType } from '@yorbalance/shared';
import { api } from '../../lib/api';
import { useLive } from '../../lib/useLiveData';
import { todayIST } from '../../lib/data/util';

const TX_LABEL: Record<string, string> = {
  PURCHASE: 'Purchase', ISSUE_WEAVER: 'Given to weaver / loom', RETURN: 'Returned', WASTAGE: 'Wastage', SOLD: 'Sold'
};

interface Props {
  materials: RawMaterialSummary[];
  weavers: Weaver[];
  onRefresh: () => void;
}

export const RawMaterialsView: React.FC<Props> = ({ materials, weavers, onRefresh }) => {
  const [search, setSearch] = useState('');
  const [addMaterialOpen, setAddMaterialOpen] = useState(false);
  const [recordTxOpen, setRecordTxOpen] = useState(false);
  const [materialForm, setMaterialForm] = useState({ name: '', unit_price: '', low_stock_threshold_kg: '5' });
  const emptyTx = {
    material_id: '',
    tx_type: 'PURCHASE' as RawMaterialTxType,
    qty_kg: '',
    rate_per_kg: '',
    weaver_id: '',
    party_id: '',
    bill_no: '',
    make_bill: false,
    gst_pct: '5',
    hsn: '5004',
    date: todayIST(),
    notes: ''
  };
  const [txForm, setTxForm] = useState(emptyTx);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showVoided, setShowVoided] = useState(false);
  const [historyFor, setHistoryFor] = useState<string>('');
  const [voidTarget, setVoidTarget] = useState<{ id: string; label: string } | null>(null);
  const [voidReason, setVoidReason] = useState('');

  const { data: partiesRes } = useLive(() => api.getParties(), []);
  const parties = partiesRes && !Array.isArray(partiesRes) ? partiesRes.parties : [];
  const { data: history } = useLive(() => api.getRawMaterialHistory(showVoided), [showVoided]);
  const suppliers = parties.filter(p => p.type === 'SUPPLIER');
  const buyers = parties.filter(p => p.type !== 'ARTISAN');
  const rows = (history ?? []).filter(h => !historyFor || h.material_id === historyFor).slice(0, 200);

  const totalKg = materials.reduce((sum, m) => sum + m.balance_kg, 0);
  const totalValuationPaise = materials.reduce((sum, m) => sum + m.stock_value_paise, 0);
  const lowStockCount = materials.filter(m => m.balance_kg <= (m.material.low_stock_threshold_kg ?? 5)).length;
  const negativeCount = materials.filter(m => m.balance_kg < 0).length;

  const filtered = materials.filter(m =>
    m.material.name.toLowerCase().includes(search.toLowerCase())
  );

  const handleCreateMaterial = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!materialForm.name.trim() || !materialForm.unit_price) {
      setError('Please provide material name and unit price per kg');
      return;
    }
    const unitPricePaise = Math.round(parseFloat(materialForm.unit_price) * 100);
    const threshold = parseFloat(materialForm.low_stock_threshold_kg) || 5;

    setBusy(true);
    setError(null);
    try {
      await api.createRawMaterial({
        name: materialForm.name.trim(),
        unit: 'kg',
        unit_price_paise: unitPricePaise,
        low_stock_threshold_kg: threshold
      });
      setAddMaterialOpen(false);
      setMaterialForm({ name: '', unit_price: '', low_stock_threshold_kg: '5' });
      onRefresh();
    } catch (err: any) {
      setError(err?.message || 'Failed to add raw material');
    } finally {
      setBusy(false);
    }
  };

  const handleRecordTx = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!txForm.material_id || !txForm.qty_kg) {
      setError('Please select material and enter quantity in kg');
      return;
    }
    const qty = parseFloat(txForm.qty_kg);
    if (!(qty > 0)) {
      setError('Quantity must be greater than zero');
      return;
    }

    const mat = materials.find(m => m.material.id === txForm.material_id);
    const ratePaise = txForm.rate_per_kg
      ? Math.round(parseFloat(txForm.rate_per_kg) * 100)
      : (mat?.material.unit_price_paise ?? 0);

    const gstBp = Math.round((parseFloat(txForm.gst_pct) || 0) * 100);
    setBusy(true);
    setError(null);
    try {
      if (txForm.tx_type === 'PURCHASE') {
        await api.addRawStockPurchase({
          date: txForm.date,
          material_id: txForm.material_id,
          supplier_id: txForm.party_id || null,
          qty_kg: qty,
          rate_per_kg_paise: ratePaise,
          bill_no: txForm.bill_no.trim() || null,
          create_payable_bill: txForm.make_bill,
          gst_bp: gstBp,
          hsn_code: txForm.hsn.trim() || null,
          notes: txForm.notes.trim() || null
        });
      } else if (txForm.tx_type === 'SOLD') {
        await api.sellRawMaterial({
          date: txForm.date,
          party_id: txForm.party_id,
          material_id: txForm.material_id,
          qty_kg: qty,
          rate_per_kg_paise: ratePaise,
          create_sale_bill: txForm.make_bill,
          gst_bp: gstBp,
          hsn_code: txForm.hsn.trim() || null,
          notes: txForm.notes.trim() || null
        });
      } else if (txForm.tx_type === 'ISSUE_WEAVER') {
        if (!txForm.weaver_id) throw new Error('Choose the weaver. For your own looms, use the Looms tab.');
        // Goes through the weaver account so their pending yarn and history stay correct.
        await api.issueYarnToWeaver({
          weaver_id: txForm.weaver_id,
          material_id: txForm.material_id,
          qty_kg: qty,
          mode: 'JOBWORK',
          rate_per_kg_paise: ratePaise,
          date: txForm.date,
          notes: txForm.notes.trim() || null
        });
      } else {
        await api.recordRawMaterialTx({
          material_id: txForm.material_id,
          tx_type: txForm.tx_type,
          qty_kg: qty,
          rate_per_kg_paise: ratePaise,
          weaver_id: txForm.weaver_id || null,
          date: txForm.date,
          notes: txForm.notes.trim() || null
        });
      }
      setRecordTxOpen(false);
      setTxForm(emptyTx);
      onRefresh();
    } catch (err: any) {
      setError(err?.message || 'Failed to record transaction');
    } finally {
      setBusy(false);
    }
  };

  const handleVoid = async () => {
    if (!voidTarget || !voidReason.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await api.voidRawMaterialTx(voidTarget.id, voidReason.trim());
      setVoidTarget(null);
      setVoidReason('');
      onRefresh();
    } catch (err: any) {
      setError(err?.message || 'Could not void');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200 shadow-sm">
          <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider block">Raw Material Types</span>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-2xl sm:text-3xl font-extrabold text-slate-900">{materials.length}</span>
            <span className="text-xs font-medium text-slate-500">yarn, zari, etc.</span>
          </div>
        </div>

        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200 shadow-sm">
          <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider block">Raw Stock in Hand</span>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-2xl sm:text-3xl font-extrabold text-brand-900">{totalKg.toFixed(2)}</span>
            <span className="text-xs font-medium text-slate-500">kg total</span>
          </div>
        </div>

        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200 shadow-sm">
          <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider block">Raw Material Value</span>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-xl sm:text-2xl font-extrabold text-slate-900">{formatPaiseToINR(totalValuationPaise)}</span>
            <span className="text-xs font-medium text-slate-500">kg &times; rate</span>
          </div>
        </div>

        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200 shadow-sm">
          <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider block">Low Stock Alert</span>
          <div className="mt-2 flex items-baseline justify-between">
            <span className={`text-2xl sm:text-3xl font-extrabold ${lowStockCount > 0 ? 'text-rose-600' : 'text-emerald-600'}`}>
              {lowStockCount}
            </span>
            <span className="text-xs font-medium text-slate-500">{negativeCount > 0 ? `${negativeCount} below zero` : 'near reorder level'}</span>
          </div>
        </div>
      </div>

      {/* Filter and Action Bar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 bg-white p-4 rounded-2xl border border-slate-200 shadow-sm">
        <div className="relative flex-1">
          <Search className="w-5 h-5 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search raw material name..."
            className="w-full h-11 pl-11 pr-4 rounded-xl border border-slate-200 text-sm focus:border-brand-700 focus:outline-none"
          />
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setRecordTxOpen(true)}
            className="h-11 px-4 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-sm font-bold flex items-center gap-2 shadow-sm transition-colors"
          >
            <Scale className="w-4 h-4 text-brand-900" />
            <span>Record Movement</span>
          </button>

          <button
            type="button"
            onClick={() => setAddMaterialOpen(true)}
            className="h-11 px-4 rounded-xl bg-brand-900 hover:bg-brand-950 text-white text-sm font-bold flex items-center gap-2 shadow-sm transition-colors"
          >
            <Plus className="w-4 h-4" />
            <span>Add Raw Material</span>
          </button>
        </div>
      </div>

      {/* Raw Materials Table */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="bg-slate-50/80 border-b border-slate-200 text-xs font-bold text-slate-600 uppercase tracking-wider">
                <th className="py-3.5 px-4">Material Name</th>
                <th className="py-3.5 px-3 text-right">Unit Price (₹/kg)</th>
                <th className="py-3.5 px-3 text-right">Purchased (kg)</th>
                <th className="py-3.5 px-3 text-right">Issued to Weaver (kg)</th>
                <th className="py-3.5 px-3 text-right">Returned (kg)</th>
                <th className="py-3.5 px-3 text-right">Wastage (kg)</th>
                <th className="py-3.5 px-3 text-right">Sold (kg)</th>
                <th className="py-3.5 px-3 text-right">Current Balance</th>
                <th className="py-3.5 px-4 text-right">Stock Value (₹)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-medium text-slate-800">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-12 text-center text-slate-400">
                    <Layers className="w-10 h-10 mx-auto mb-2 opacity-40" />
                    <p className="text-base font-semibold">No raw materials added yet.</p>
                    <p className="text-xs">Click "Add Raw Material" to define silk yarn, zari, and other supplies.</p>
                  </td>
                </tr>
              ) : (
                filtered.map(m => {
                  const isLow = m.balance_kg <= (m.material.low_stock_threshold_kg ?? 5);
                  return (
                    <tr key={m.material.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-3.5 px-4 font-bold text-slate-900">
                        <div className="flex items-center gap-2">
                          <span>{m.material.name}</span>
                          {isLow && (
                            <span className="px-2 py-0.5 text-[10px] font-extrabold bg-rose-50 border border-rose-200 text-rose-600 rounded-md">
                              LOW
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3.5 px-3 text-right text-slate-600 font-mono">
                        {formatPaiseToINR(m.material.unit_price_paise)}
                      </td>
                      <td className="py-3.5 px-3 text-right text-sky-700 font-bold font-mono">
                        +{m.purchased_kg.toFixed(2)}
                      </td>
                      <td className="py-3.5 px-3 text-right text-amber-700 font-bold font-mono">
                        -{m.issued_kg.toFixed(2)}
                      </td>
                      <td className="py-3.5 px-3 text-right text-indigo-700 font-mono">
                        {m.returned_kg > 0 ? `+${m.returned_kg.toFixed(2)}` : '0'}
                      </td>
                      <td className="py-3.5 px-3 text-right text-rose-600 font-mono">
                        {m.wastage_kg > 0 ? `-${m.wastage_kg.toFixed(2)}` : '0'}
                      </td>
                      <td className="py-3.5 px-3 text-right text-slate-600 font-mono">
                        {(m.sold_kg ?? 0) > 0 ? `-${(m.sold_kg ?? 0).toFixed(2)}` : '0'}
                      </td>
                      <td className={`py-3.5 px-3 text-right font-black text-base font-mono ${m.balance_kg < 0 ? 'text-rose-600' : 'text-slate-900'}`}>
                        {m.balance_kg.toFixed(2)} kg
                        {m.balance_kg < 0 && <span className="block text-[10px] font-semibold">a purchase is missing</span>}
                      </td>
                      <td className="py-3.5 px-4 text-right font-extrabold text-emerald-700 font-mono">
                        {formatPaiseToINR(m.stock_value_paise)}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Movement history */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-base font-bold text-slate-900">Yarn movements</h4>
          <div className="flex items-center gap-3">
            <select value={historyFor} onChange={e => setHistoryFor(e.target.value)} className="h-10 px-3 rounded-xl border border-slate-300 text-sm">
              <option value="">All materials</option>
              {materials.map(m => <option key={m.material.id} value={m.material.id}>{m.material.name}</option>)}
            </select>
            <label className="text-xs text-slate-600 flex items-center gap-1.5">
              <input type="checkbox" checked={showVoided} onChange={e => setShowVoided(e.target.checked)} /> Show voided
            </label>
          </div>
        </div>
        {error && !recordTxOpen && !addMaterialOpen && (
          <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold">{error}</div>
        )}
        {voidTarget && (
          <div className="p-3 rounded-2xl border border-rose-200 bg-rose-50 space-y-2">
            <p className="text-xs font-bold text-rose-800">Void {voidTarget.label}?</p>
            <input value={voidReason} onChange={e => setVoidReason(e.target.value)} placeholder="Reason (required)" className="w-full h-11 px-3 rounded-xl border border-rose-300 text-sm" />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setVoidTarget(null)} className="px-3 h-10 rounded-xl border border-slate-300 text-xs font-bold">Cancel</button>
              <button type="button" disabled={busy || !voidReason.trim()} onClick={handleVoid} className="px-3 h-10 rounded-xl bg-rose-600 text-white text-xs font-bold disabled:opacity-50">Void</button>
            </div>
          </div>
        )}
        {rows.length === 0 ? (
          <p className="text-xs text-slate-400 text-center py-4">No yarn movements yet.</p>
        ) : (
          <ul className="divide-y divide-slate-100 border border-slate-200 rounded-2xl">
            {rows.map(t => {
              const isVoid = t.status === 'VOID';
              const linked = Boolean(t.source_type && t.source_id);
              const kg = Number(t.qty_kg ?? 0);
              const label = `${TX_LABEL[t.tx_type] ?? t.tx_type} · ${t.material_name ?? 'Yarn'} ${kg.toFixed(3)} kg`;
              return (
                <li key={t.id} className={`p-3 text-xs flex items-start justify-between gap-2 ${isVoid ? 'opacity-50' : ''}`}>
                  <div className="min-w-0">
                    <span className={`font-bold text-slate-900 ${isVoid ? 'line-through' : ''}`}>{label}</span>
                    <span className="block text-slate-500">
                      {t.date}{t.weaver_name ? ` · ${t.weaver_name}` : ''}{Number(t.total_amount_paise) > 0 ? ` · ${formatPaiseToINR(Number(t.total_amount_paise))}` : ''}
                      {t.bill_id ? ' · bill made' : ''}{linked ? ' · from weaver / loom entry' : ''}
                    </span>
                    {isVoid && t.void_reason && <span className="block text-rose-600">Void: {t.void_reason}</span>}
                  </div>
                  {!isVoid && !linked && (
                    <button type="button" onClick={() => { setVoidTarget({ id: t.id, label }); setVoidReason(''); setError(null); }}
                      className="shrink-0 h-9 px-2.5 rounded-lg border border-rose-200 text-rose-700 font-bold hover:bg-rose-50">Void</button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Add Raw Material Master Modal */}
      {addMaterialOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-fadeIn">
          <div className="w-full max-w-md bg-white rounded-3xl p-6 shadow-2xl border border-slate-200 max-h-[90dvh] overflow-y-auto">
            <h3 className="text-xl font-bold text-slate-900 mb-1">Add Raw Material</h3>
            <p className="text-xs text-slate-500 mb-4">Add a raw yarn, zari, or material to your stock inventory.</p>

            {error && (
              <div className="mb-4 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold">
                {error}
              </div>
            )}

            <form onSubmit={handleCreateMaterial} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase mb-1">Material Name</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Mulberry Silk Yarn 20/22, Silver Zari"
                  value={materialForm.name}
                  onChange={e => setMaterialForm({ ...materialForm, name: e.target.value })}
                  className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm focus:border-brand-700 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase mb-1">Unit Price (₹/kg)</label>
                  <input
                    type="number"
                    step="0.01"
                    required
                    placeholder="Rate per kg"
                    value={materialForm.unit_price}
                    onChange={e => setMaterialForm({ ...materialForm, unit_price: e.target.value })}
                    className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm focus:border-brand-700 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase mb-1">Low Stock Threshold (kg)</label>
                  <input
                    type="number"
                    step="0.1"
                    placeholder="e.g. 5"
                    value={materialForm.low_stock_threshold_kg}
                    onChange={e => setMaterialForm({ ...materialForm, low_stock_threshold_kg: e.target.value })}
                    className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm focus:border-brand-700 focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setAddMaterialOpen(false)}
                  className="px-4 py-2.5 rounded-xl border border-slate-300 text-slate-700 text-sm font-semibold hover:bg-slate-50 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-5 py-2.5 rounded-xl bg-brand-900 hover:bg-brand-950 text-white text-sm font-bold shadow-md transition-colors disabled:opacity-50"
                >
                  {busy ? 'Saving...' : 'Add Material'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Record Movement Modal */}
      {recordTxOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-fadeIn">
          <div className="w-full max-w-lg bg-white rounded-3xl p-6 shadow-2xl border border-slate-200 max-h-[90dvh] overflow-y-auto">
            <h3 className="text-xl font-bold text-slate-900 mb-1">Record Raw Material Movement</h3>
            <p className="text-xs text-slate-500 mb-4">Record purchases, weaver issues, returns, or wastage.</p>

            {error && (
              <div className="mb-4 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold">
                {error}
              </div>
            )}

            <form onSubmit={handleRecordTx} className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase mb-1">Movement Type</label>
                  <select
                    value={txForm.tx_type}
                    onChange={e => setTxForm({ ...txForm, tx_type: e.target.value as RawMaterialTxType })}
                    className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm focus:border-brand-700 focus:outline-none"
                  >
                    <option value="PURCHASE">Purchase (+)</option>
                    <option value="ISSUE_WEAVER">Issue to Weaver (-)</option>
                    <option value="RETURN">Return (+)</option>
                    <option value="WASTAGE">Wastage (-)</option>
                    <option value="SOLD">Sell yarn (-)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase mb-1">Date</label>
                  <input
                    type="date"
                    required
                    value={txForm.date}
                    onChange={e => setTxForm({ ...txForm, date: e.target.value })}
                    className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm focus:border-brand-700 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase mb-1">Raw Material</label>
                <select
                  required
                  value={txForm.material_id}
                  onChange={e => setTxForm({ ...txForm, material_id: e.target.value })}
                  className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm focus:border-brand-700 focus:outline-none"
                >
                  <option value="">Select Material...</option>
                  {materials.map(m => (
                    <option key={m.material.id} value={m.material.id}>
                      {m.material.name} (Balance: {m.balance_kg.toFixed(2)} kg)
                    </option>
                  ))}
                </select>
              </div>

              {(txForm.tx_type === 'ISSUE_WEAVER' || txForm.tx_type === 'RETURN') && (
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase mb-1">Weaver</label>
                  <select
                    value={txForm.weaver_id}
                    onChange={e => setTxForm({ ...txForm, weaver_id: e.target.value })}
                    className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm focus:border-brand-700 focus:outline-none"
                  >
                    <option value="">Select Weaver...</option>
                    {weavers.map(w => (
                      <option key={w.id} value={w.id}>
                        {w.name} ({w.type} &middot; {w.looms_count} looms)
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {(txForm.tx_type === 'PURCHASE' || txForm.tx_type === 'SOLD') && (
                <div className="space-y-3 p-3 rounded-2xl bg-slate-50 border border-slate-200">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 uppercase mb-1">{txForm.tx_type === 'PURCHASE' ? 'Supplier' : 'Buyer'}</label>
                    <select value={txForm.party_id} required={txForm.tx_type === 'SOLD' || txForm.make_bill}
                      onChange={e => setTxForm({ ...txForm, party_id: e.target.value })} className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm focus:border-brand-700 focus:outline-none">
                      <option value="">{txForm.tx_type === 'PURCHASE' ? 'Select supplier (optional)…' : 'Select buyer…'}</option>
                      {(txForm.tx_type === 'PURCHASE' ? suppliers : buyers).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                    </select>
                  </div>
                  <label className="flex items-center gap-2 text-sm font-semibold text-slate-800">
                    <input type="checkbox" className="w-5 h-5" checked={txForm.make_bill} onChange={e => setTxForm({ ...txForm, make_bill: e.target.checked })} />
                    {txForm.tx_type === 'PURCHASE' ? 'Also make a purchase bill (shows in Dues & GST)' : 'Also make a sale bill (shows in Dues & GST)'}
                  </label>
                  {txForm.make_bill && (
                    <div className="grid grid-cols-3 gap-2">
                      {txForm.tx_type === 'PURCHASE' && (
                        <div>
                          <label className="block text-xs font-bold text-slate-700 uppercase mb-1">Bill No.</label>
                          <input value={txForm.bill_no} onChange={e => setTxForm({ ...txForm, bill_no: e.target.value })} placeholder="Supplier bill" className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm focus:border-brand-700 focus:outline-none" />
                        </div>
                      )}
                      <div>
                        <label className="block text-xs font-bold text-slate-700 uppercase mb-1">GST %</label>
                        <select value={txForm.gst_pct} onChange={e => setTxForm({ ...txForm, gst_pct: e.target.value })} className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm focus:border-brand-700 focus:outline-none">
                          {['0', '5', '12', '18'].map(g => <option key={g} value={g}>{g}%</option>)}
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-bold text-slate-700 uppercase mb-1">HSN</label>
                        <input value={txForm.hsn} inputMode="numeric" onChange={e => setTxForm({ ...txForm, hsn: e.target.value })} className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm focus:border-brand-700 focus:outline-none" />
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase mb-1">Quantity (kg)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    placeholder="e.g. 10.5"
                    value={txForm.qty_kg}
                    onChange={e => setTxForm({ ...txForm, qty_kg: e.target.value })}
                    className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm focus:border-brand-700 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase mb-1">Rate (₹/kg)</label>
                  <input
                    type="number"
                    step="0.01"
                    placeholder="Leave blank for master rate"
                    value={txForm.rate_per_kg}
                    onChange={e => setTxForm({ ...txForm, rate_per_kg: e.target.value })}
                    className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm focus:border-brand-700 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase mb-1">Notes / Voucher Reference</label>
                <textarea
                  rows={2}
                  placeholder="Optional details or batch notes"
                  value={txForm.notes}
                  onChange={e => setTxForm({ ...txForm, notes: e.target.value })}
                  className="w-full p-3 rounded-xl border border-slate-300 text-sm focus:border-brand-700 focus:outline-none"
                />
              </div>

              {(() => {
                const q = parseFloat(txForm.qty_kg) || 0;
                const mat = materials.find(m => m.material.id === txForm.material_id);
                const r = txForm.rate_per_kg ? parseFloat(txForm.rate_per_kg) : (mat ? mat.material.unit_price_paise / 100 : 0);
                if (!(q > 0) || !(r > 0)) return null;
                const base = q * r;
                const gst = txForm.make_bill ? base * (parseFloat(txForm.gst_pct) || 0) / 100 : 0;
                return (
                  <p className="text-sm font-bold text-slate-800">
                    {q} kg × ₹{r.toFixed(2)} = ₹{base.toFixed(2)}{gst > 0 && ` + GST ₹${gst.toFixed(2)} = ₹${(base + gst).toFixed(2)}`}
                  </p>
                );
              })()}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setRecordTxOpen(false)}
                  className="px-4 py-2.5 rounded-xl border border-slate-300 text-slate-700 text-sm font-semibold hover:bg-slate-50 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-5 py-2.5 rounded-xl bg-brand-900 hover:bg-brand-950 text-white text-sm font-bold shadow-md transition-colors disabled:opacity-50"
                >
                  {busy ? 'Saving...' : 'Record Entry'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
