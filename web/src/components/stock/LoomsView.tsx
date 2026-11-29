import React, { useEffect, useMemo, useState } from 'react';
import {
  Plus, Factory, Wrench, PauseCircle, PlayCircle, Users, Scale, Package, IndianRupee, Receipt,
  AlertTriangle, ClipboardList, Edit3, Trash2, CalendarCheck, Undo2, Handshake
} from 'lucide-react';
import {
  Loom, LoomAccount, LoomLog, LoomStatus, LoomLease, LoomLogKind, LoomAttendance, LoomType, LoomWageType,
  RawMaterialSummary, Weaver, formatPaiseToINR, formatGramsAsKg, kgToGrams, checkOutputAgainstYarn,
  computeRentCharge, unchargedRentMonths, LOOM_DEFAULT_ALLOWED_WASTAGE_BP
} from '@yorbalance/shared';
import { api } from '../../lib/api';
import { useLive } from '../../lib/useLiveData';
import { todayIST } from '../../lib/data/util';
import { Sheet } from '../ui/Sheet';
import { useAuth } from '../../context/AuthContext';

export interface LoomRow { loom: Loom; account: LoomAccount; all_time: LoomAccount }

interface Props {
  looms: LoomRow[];
  weavers: Weaver[];
  rawMaterials: RawMaterialSummary[];
  range: { from: string; to: string };
  onRangeChange: (r: { from: string; to: string }) => void;
  onRefresh: () => void;
}

const INPUT = 'w-full h-12 px-3 rounded-xl border border-slate-300 text-base bg-white focus:border-brand-700 focus:outline-none';
const LABEL = 'block text-xs font-bold text-slate-700 mb-1';

const STATUS_META: Record<LoomStatus, { label: string; cls: string; icon: typeof PlayCircle }> = {
  WORKING: { label: 'Working', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200', icon: PlayCircle },
  IDLE: { label: 'Idle', cls: 'bg-amber-50 text-amber-800 border-amber-200', icon: PauseCircle },
  REPAIR: { label: 'Under repair', cls: 'bg-rose-50 text-rose-800 border-rose-200', icon: Wrench }
};

const KIND_LABEL: Record<LoomLogKind, string> = {
  STATUS: 'Status changed', ATTENDANCE: 'Attendance', WORK: 'Work done', YARN_ISSUE: 'Yarn given',
  YARN_RETURN: 'Yarn returned', OUTPUT: 'Sarees off loom', WAGE_PAYMENT: 'Wages paid', RENT_CHARGE: 'Rent charged',
  RENT_RECEIPT: 'Money received', EXPENSE: 'Expense'
};

/** YYYY-MM-DD → DD/MM/YYYY (how the rest of the app shows dates). */
const dmy = (d?: string | null) => (d && /^\d{4}-\d{2}-\d{2}/.test(d) ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : d ?? '');
const rupeesToPaise = (v: string) => Math.round((parseFloat(v) || 0) * 100);
const paiseToRupees = (p: number) => (p ? (p / 100).toString() : '');
const bpToPct = (bp: number) => (bp / 100).toString();
const pctToBp = (v: string) => Math.round((parseFloat(v) || 0) * 100);
const monthLabel = (ym: string) => {
  const [y, m] = ym.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleString('en-IN', { month: 'short', year: 'numeric' });
};

/**
 * A labelled field. Inputs / selects get an explicit <label for> (wrapping a <select> in a label
 * adds the chosen option to its name). `group` is for button groups, which a label cannot name.
 */
function Field({ label, children, hint, group }: { label: string; children: React.ReactNode; hint?: string; group?: boolean }) {
  const id = React.useId();
  const hintEl = hint && <span id={`${id}-hint`} className="block text-xs text-slate-500 mt-1">{hint}</span>;
  if (group || !React.isValidElement(children)) {
    return (
      <div role={group ? 'group' : undefined} aria-labelledby={`${id}-l`}>
        <span id={`${id}-l`} className={LABEL}>{label}</span>
        {children}
        {hintEl}
      </div>
    );
  }
  const child = React.cloneElement(children as React.ReactElement<any>, { id, 'aria-describedby': hint ? `${id}-hint` : undefined });
  return (
    <div>
      <label htmlFor={id} className={LABEL}>{label}</label>
      {child}
      {hintEl}
    </div>
  );
}

function Choice<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: Array<[T, string]>; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-2">
      {options.map(([v, t]) => (
        <button key={v} type="button" role="radio" aria-checked={value === v} onClick={() => onChange(v)}
          className={`h-11 px-4 rounded-xl border text-sm font-bold ${value === v ? 'border-brand-800 bg-brand-900 text-white' : 'border-slate-300 text-slate-700 bg-white hover:bg-slate-50'}`}>
          {t}
        </button>
      ))}
    </div>
  );
}

function ErrorBox({ error }: { error: string | null }) {
  if (!error) return null;
  return <div role="alert" className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-sm font-semibold">{error}</div>;
}

// ---------------- Add / edit loom ----------------

const defaultLease = (): LoomLease => ({
  lessee_name: '', lessee_phone: '', lessee_gstin: '', lessee_state_code: null, start_date: todayIST(), end_date: null,
  rent_paise: 0, rent_period: 'MONTHLY', rent_gst_bp: 1800, rent_gst_inclusive: false,
  yarn_supply: 'SHOP_FREE', yarn_gst_bp: 500, wages_paid_by: 'SHOP', output_owner: 'LESSEE'
});

const LoomFormSheet: React.FC<{ loom: Loom | null; weavers: Weaver[]; onClose: () => void; onSaved: () => void }> = ({ loom, weavers, onClose, onSaved }) => {
  const [f, setF] = useState({
    loom_no: loom?.loom_no ?? '',
    loom_type: (loom?.loom_type ?? 'HANDLOOM') as LoomType,
    status: (loom?.status ?? 'IDLE') as LoomStatus,
    operation: loom?.operation ?? 'IN_HOUSE',
    location: loom?.location ?? '',
    weaver_id: loom?.weaver_id ?? '',
    worker_name: loom?.worker_name ?? '',
    worker_phone: loom?.worker_phone ?? '',
    wage_type: (loom?.wage_type ?? 'DAILY') as LoomWageType,
    wage_rate: paiseToRupees(loom?.wage_rate_paise ?? 0),
    wage_gst: bpToPct(loom?.wage_gst_bp ?? 0),
    std_kg: loom?.std_grams_per_saree ? (loom.std_grams_per_saree / 1000).toString() : '',
    allowed_pct: bpToPct(loom?.allowed_wastage_bp ?? LOOM_DEFAULT_ALLOWED_WASTAGE_BP),
    default_item_name: loom?.default_item_name ?? 'Silk Saree',
    notes: loom?.notes ?? ''
  });
  const [lease, setLease] = useState<LoomLease>(loom?.lease ?? defaultLease());
  const [rent, setRent] = useState(paiseToRupees(loom?.lease?.rent_paise ?? 0));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (p: Partial<typeof f>) => setF(x => ({ ...x, ...p }));
  const setL = (p: Partial<LoomLease>) => setLease(x => ({ ...x, ...p }));

  const rentPreview = computeRentCharge({ rent_paise: rupeesToPaise(rent), rent_gst_bp: lease.rent_gst_bp, rent_gst_inclusive: lease.rent_gst_inclusive }, 1);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const payload = {
        loom_no: f.loom_no,
        loom_type: f.loom_type,
        status: f.status,
        operation: f.operation,
        location: f.location,
        weaver_id: f.weaver_id || null,
        worker_name: f.worker_name,
        worker_phone: f.worker_phone,
        wage_type: f.wage_type,
        wage_rate_paise: rupeesToPaise(f.wage_rate),
        wage_gst_bp: pctToBp(f.wage_gst),
        std_grams_per_saree: kgToGrams(f.std_kg || '0'),
        allowed_wastage_bp: pctToBp(f.allowed_pct),
        default_item_name: f.default_item_name,
        lease: f.operation === 'RENTED_OUT' ? { ...lease, rent_paise: rupeesToPaise(rent) } : null,
        notes: f.notes
      };
      if (loom) await api.updateLoom(loom.id, payload);
      else await api.createLoom(payload);
      onSaved();
    } catch (err: any) {
      const fields = err?.fields ? Object.entries(err.fields).map(([k, v]) => `${k}: ${v}`).join(', ') : '';
      setError(`${err?.message || 'Could not save loom'}${fields ? ` (${fields})` : ''}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet title={loom ? `Edit loom ${loom.loom_no}` : 'Add a loom'} onClose={onClose} wide>
      <form onSubmit={save} className="p-4 sm:p-6 space-y-5">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Loom number"><input required className={INPUT} value={f.loom_no} onChange={e => set({ loom_no: e.target.value })} placeholder="e.g. 1, H-2, P-5" /></Field>
          <Field label="Where"><input className={INPUT} value={f.location} onChange={e => set({ location: e.target.value })} placeholder="Shed / village" /></Field>
        </div>
        <Field group label="Loom type"><Choice label="Loom type" value={f.loom_type} onChange={v => set({ loom_type: v })} options={[['HANDLOOM', 'Handloom'], ['POWERLOOM', 'Powerloom']]} /></Field>
        {!loom && (
          <Field group label="Status now"><Choice label="Status" value={f.status} onChange={v => set({ status: v })} options={[['WORKING', 'Working'], ['IDLE', 'Idle'], ['REPAIR', 'Under repair']]} /></Field>
        )}
        <Field group label="Who runs it"><Choice label="Operation" value={f.operation} onChange={v => set({ operation: v })} options={[['IN_HOUSE', 'We run it'], ['RENTED_OUT', 'Rented to someone']]} /></Field>

        {f.operation === 'RENTED_OUT' && (
          <div className="p-4 rounded-2xl bg-sky-50 border border-sky-200 space-y-4">
            <h4 className="text-sm font-black text-sky-900 flex items-center gap-2"><Handshake className="w-4 h-4" /> Rent-out details</h4>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Rented to (name)"><input required className={INPUT} value={lease.lessee_name} onChange={e => setL({ lessee_name: e.target.value })} /></Field>
              <Field label="Phone"><input required inputMode="numeric" className={INPUT} value={lease.lessee_phone} onChange={e => setL({ lessee_phone: e.target.value })} /></Field>
              <Field label="GSTIN (if any)" hint="Other state → IGST"><input className={INPUT} value={lease.lessee_gstin ?? ''} onChange={e => setL({ lessee_gstin: e.target.value.toUpperCase() })} /></Field>
              <Field label="From"><input type="date" required className={INPUT} value={lease.start_date} onChange={e => setL({ start_date: e.target.value })} /></Field>
              <Field label="Till (optional)"><input type="date" className={INPUT} value={lease.end_date ?? ''} onChange={e => setL({ end_date: e.target.value || null })} /></Field>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Rent (₹)"><input inputMode="decimal" className={INPUT} value={rent} onChange={e => setRent(e.target.value)} placeholder="0" /></Field>
              <Field label="Rent is per">
                <select className={INPUT} value={lease.rent_period} onChange={e => setL({ rent_period: e.target.value as LoomLease['rent_period'] })}>
                  <option value="MONTHLY">Month</option><option value="DAILY">Day</option><option value="PER_SAREE">Saree woven</option>
                </select>
              </Field>
              <Field label="GST on rent %">
                <select className={INPUT} value={String(lease.rent_gst_bp)} onChange={e => setL({ rent_gst_bp: Number(e.target.value) })}>
                  {[0, 500, 1200, 1800].map(b => <option key={b} value={b}>{b / 100}%</option>)}
                </select>
              </Field>
              <Field group label="Rent amount">
                <Choice label="GST inclusive" value={lease.rent_gst_inclusive ? 'INC' : 'EXC'} onChange={v => setL({ rent_gst_inclusive: v === 'INC' })} options={[['EXC', '+ GST'], ['INC', 'GST included']]} />
              </Field>
            </div>
            {rupeesToPaise(rent) > 0 && (
              <p className="text-sm font-bold text-sky-900">
                Each {lease.rent_period === 'MONTHLY' ? 'month' : lease.rent_period === 'DAILY' ? 'day' : 'saree'}: {formatPaiseToINR(rentPreview.taxable_paise)} + GST {formatPaiseToINR(rentPreview.tax_paise)} = {formatPaiseToINR(rentPreview.total_paise)}
              </p>
            )}
            <Field group label="Yarn (raw material)">
              <Choice label="Yarn supply" value={lease.yarn_supply} onChange={v => setL({ yarn_supply: v })}
                options={[['SHOP_FREE', 'We give, free'], ['SHOP_CHARGED', 'We give, they pay'], ['LESSEE', 'They bring own']]} />
            </Field>
            {lease.yarn_supply === 'SHOP_CHARGED' && (
              <Field label="GST on yarn %">
                <select className={INPUT} value={String(lease.yarn_gst_bp)} onChange={e => setL({ yarn_gst_bp: Number(e.target.value) })}>
                  {[0, 500, 1200, 1800].map(b => <option key={b} value={b}>{b / 100}%</option>)}
                </select>
              </Field>
            )}
            <Field group label="Weaver wages paid by"><Choice label="Wages" value={lease.wages_paid_by} onChange={v => setL({ wages_paid_by: v })} options={[['SHOP', 'We pay'], ['LESSEE', 'They pay']]} /></Field>
            <Field group label="Sarees woven belong to" hint="If they sell the sarees, choose them: sarees will not enter your stock.">
              <Choice label="Output owner" value={lease.output_owner} onChange={v => setL({ output_owner: v })} options={[['LESSEE', 'Them (they sell)'], ['SHOP', 'Us (into our stock)']]} />
            </Field>
          </div>
        )}

        <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-4">
          <h4 className="text-sm font-black text-slate-900 flex items-center gap-2"><Users className="w-4 h-4" /> Weaver on this loom</h4>
          <div className="grid grid-cols-2 gap-3">
            <Field label="From weaver list">
              <select className={INPUT} value={f.weaver_id} onChange={e => {
                const w = weavers.find(x => x.id === e.target.value);
                set({ weaver_id: e.target.value, worker_name: w?.name ?? f.worker_name, worker_phone: w?.phone ?? f.worker_phone });
              }}>
                <option value="">— none —</option>
                {weavers.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
              </select>
            </Field>
            <Field label="Worker name"><input className={INPUT} value={f.worker_name} onChange={e => set({ worker_name: e.target.value })} /></Field>
            <Field label="Worker phone"><input inputMode="numeric" className={INPUT} value={f.worker_phone} onChange={e => set({ worker_phone: e.target.value })} /></Field>
          </div>
          <Field group label="Wage">
            <Choice label="Wage type" value={f.wage_type} onChange={v => set({ wage_type: v })} options={[['DAILY', 'Per day'], ['PIECE', 'Per saree'], ['MONTHLY', 'Per month']]} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={`Wage ₹ ${f.wage_type === 'DAILY' ? 'per day' : f.wage_type === 'PIECE' ? 'per saree' : 'per month'}`}
              hint={f.wage_type === 'MONTHLY' ? 'Pro-rated on 26 working days from attendance' : undefined}>
              <input inputMode="decimal" className={INPUT} value={f.wage_rate} onChange={e => set({ wage_rate: e.target.value })} placeholder="0" />
            </Field>
            <Field label="GST on wages %" hint="Only if the weaver is GST-registered (job work)">
              <select className={INPUT} value={f.wage_gst} onChange={e => set({ wage_gst: e.target.value })}>
                {['0', '5', '12', '18'].map(g => <option key={g} value={g}>{g}%</option>)}
              </select>
            </Field>
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-4">
          <h4 className="text-sm font-black text-slate-900 flex items-center gap-2"><Scale className="w-4 h-4" /> Yarn → saree weight check</h4>
          <div className="grid grid-cols-3 gap-3">
            <Field label="Saree name"><input className={INPUT} value={f.default_item_name} onChange={e => set({ default_item_name: e.target.value })} /></Field>
            <Field label="One saree (kg)" hint="Usual weight"><input inputMode="decimal" className={INPUT} value={f.std_kg} onChange={e => set({ std_kg: e.target.value })} placeholder="e.g. 0.75" /></Field>
            <Field label="Allowed loss %" hint="Yarn vs saree"><input inputMode="decimal" className={INPUT} value={f.allowed_pct} onChange={e => set({ allowed_pct: e.target.value })} /></Field>
          </div>
        </div>

        <Field label="Notes"><textarea rows={2} className="w-full p-3 rounded-xl border border-slate-300 text-base" value={f.notes} onChange={e => set({ notes: e.target.value })} /></Field>
        <ErrorBox error={error} />
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="h-12 px-5 rounded-xl border border-slate-300 font-bold">Cancel</button>
          <button type="submit" disabled={busy} className="h-12 px-6 rounded-xl bg-brand-900 text-white font-bold disabled:opacity-50">{busy ? 'Saving…' : 'Save loom'}</button>
        </div>
      </form>
    </Sheet>
  );
};

// ---------------- One entry on a loom ----------------

type EntryKind = Exclude<LoomLogKind, 'STATUS'>;

const EntrySheet: React.FC<{ row: LoomRow; kind: EntryKind; rawMaterials: RawMaterialSummary[]; onClose: () => void; onSaved: () => void }> = ({ row, kind, rawMaterials, onClose, onSaved }) => {
  const { loom, all_time } = row;
  const lease = loom.operation === 'RENTED_OUT' ? loom.lease ?? null : null;
  const { shop } = useAuth();
  const intraState = !lease?.lessee_state_code || lease.lessee_state_code === shop?.state_code;
  const [f, setF] = useState({
    date: todayIST(), worker_name: loom.worker_name ?? '', attendance: 'PRESENT' as LoomAttendance,
    hours: '', meters: '', design: '', material_id: '', kg: '', rate: '', item_name: loom.default_item_name,
    hsn: '5007', sarees: '', output_kg: '', wastage_kg: '', amount: '', gst_pct: '0', gst_inclusive: true,
    mode: 'CASH' as 'CASH' | 'UPI' | 'NEFT' | 'CHEQUE', period: todayIST().slice(0, 7), units: '',
    expense_type: 'REPAIR' as 'REPAIR' | 'SPARES' | 'POWER' | 'OTHER', notes: ''
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (p: Partial<typeof f>) => setF(x => ({ ...x, ...p }));
  const { data: logs } = useLive(() => api.getLoomLogs(loom.id), [loom.id]);
  const uncharged = lease ? unchargedRentMonths(lease, logs ?? [], todayIST()) : [];

  useEffect(() => {
    if (kind === 'RENT_CHARGE' && uncharged.length && !uncharged.includes(f.period)) set({ period: uncharged[0] });
  }, [kind, uncharged.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps

  const yarnFromShop = !lease || lease.yarn_supply !== 'LESSEE';
  const mat = rawMaterials.find(m => m.material.id === f.material_id);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.addLoomLog({
        loom_id: loom.id,
        kind,
        date: f.date,
        worker_name: f.worker_name,
        attendance: f.attendance,
        hours: f.hours ? Number(f.hours) : null,
        meters: f.meters ? Number(f.meters) : null,
        design: f.design,
        material_id: f.material_id || null,
        grams: kgToGrams(f.kg || '0'),
        rate_per_kg_paise: f.rate ? rupeesToPaise(f.rate) : undefined,
        item_name: f.item_name,
        hsn_code: f.hsn,
        sarees: f.sarees ? Number(f.sarees) : 0,
        output_grams: kgToGrams(f.output_kg || '0'),
        wastage_grams: kgToGrams(f.wastage_kg || '0'),
        amount_paise: rupeesToPaise(f.amount),
        gst_bp: pctToBp(f.gst_pct),
        gst_inclusive: f.gst_inclusive,
        payment_mode: f.mode,
        period_label: f.period,
        rent_units: f.units ? Number(f.units) : undefined,
        expense_type: f.expense_type,
        notes: f.notes
      });
      onSaved();
    } catch (err: any) {
      setError(err?.message || 'Could not save');
    } finally {
      setBusy(false);
    }
  };

  const yarnBal = all_time.yarn.balance_grams;
  const outCheck = kind === 'OUTPUT' && f.output_kg
    ? checkOutputAgainstYarn(yarnBal, kgToGrams(f.output_kg), kgToGrams(f.wastage_kg || '0'), loom.allowed_wastage_bp)
    : null;
  const rentPreview = lease && kind === 'RENT_CHARGE'
    ? computeRentCharge(lease, lease.rent_period === 'MONTHLY' ? 1 : Number(f.units) || 0, intraState)
    : null;

  return (
    <Sheet title={`Loom ${loom.loom_no} · ${KIND_LABEL[kind]}`} onClose={onClose}>
      <form onSubmit={save} className="p-4 sm:p-6 space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Date"><input type="date" required max={todayIST()} className={INPUT} value={f.date} onChange={e => set({ date: e.target.value })} /></Field>
          {(kind === 'ATTENDANCE' || kind === 'WORK') && (
            <Field label="Worker"><input required={kind === 'ATTENDANCE'} className={INPUT} value={f.worker_name} onChange={e => set({ worker_name: e.target.value })} /></Field>
          )}
        </div>

        {kind === 'ATTENDANCE' && (
          <Field group label="Today he / she was">
            <Choice label="Attendance" value={f.attendance} onChange={v => set({ attendance: v })} options={[['PRESENT', 'Present'], ['HALF_DAY', 'Half day'], ['ABSENT', 'Absent']]} />
          </Field>
        )}

        {kind === 'WORK' && (
          <div className="grid grid-cols-3 gap-3">
            <Field label="Hours"><input inputMode="decimal" className={INPUT} value={f.hours} onChange={e => set({ hours: e.target.value })} /></Field>
            <Field label="Metres woven"><input inputMode="decimal" className={INPUT} value={f.meters} onChange={e => set({ meters: e.target.value })} /></Field>
            <Field label="Sarees done"><input inputMode="numeric" className={INPUT} value={f.sarees} onChange={e => set({ sarees: e.target.value })} /></Field>
            <div className="col-span-3"><Field label="Design / work"><input className={INPUT} value={f.design} onChange={e => set({ design: e.target.value })} placeholder="e.g. border design, body, zari pallu" /></Field></div>
          </div>
        )}

        {(kind === 'YARN_ISSUE' || kind === 'YARN_RETURN') && (
          <>
            {kind === 'YARN_ISSUE' && !yarnFromShop && (
              <p className="text-sm font-semibold text-sky-800 bg-sky-50 border border-sky-200 rounded-xl p-3">The renter brings their own yarn. This only records the weight for the yarn → saree check; your stock does not change.</p>
            )}
            <Field label="Yarn">
              <select required={kind === 'YARN_ISSUE' && yarnFromShop} className={INPUT} value={f.material_id} onChange={e => set({ material_id: e.target.value })}>
                <option value="">{yarnFromShop ? 'Choose yarn…' : '— their yarn —'}</option>
                {rawMaterials.map(m => <option key={m.material.id} value={m.material.id}>{m.material.name} (in shop {m.balance_kg.toFixed(2)} kg)</option>)}
              </select>
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Weight (kg)"><input required inputMode="decimal" className={INPUT} value={f.kg} onChange={e => set({ kg: e.target.value })} placeholder="e.g. 5" /></Field>
              {kind === 'YARN_ISSUE' && (
                <Field label="Rate ₹/kg" hint={mat ? `Shop rate ${formatPaiseToINR(mat.material.unit_price_paise)}` : undefined}>
                  <input inputMode="decimal" className={INPUT} value={f.rate} onChange={e => set({ rate: e.target.value })} placeholder={mat ? String(mat.material.unit_price_paise / 100) : ''} />
                </Field>
              )}
            </div>
            {kind === 'YARN_ISSUE' && lease?.yarn_supply === 'SHOP_CHARGED' && f.kg && (
              <p className="text-sm font-bold text-slate-800">
                Charged to {lease.lessee_name}: {formatPaiseToINR(Math.round(kgToGrams(f.kg) * (f.rate ? rupeesToPaise(f.rate) : mat?.material.unit_price_paise ?? 0) / 1000))} + GST {lease.yarn_gst_bp / 100}%
              </p>
            )}
            <p className="text-xs text-slate-500">Yarn now with this loom: {formatGramsAsKg(yarnBal)}</p>
          </>
        )}

        {kind === 'OUTPUT' && (
          <>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Saree name"><input required className={INPUT} value={f.item_name} onChange={e => set({ item_name: e.target.value })} /></Field>
              <Field label="HSN"><input inputMode="numeric" className={INPUT} value={f.hsn} onChange={e => set({ hsn: e.target.value })} /></Field>
              <Field label="How many sarees"><input required inputMode="numeric" className={INPUT} value={f.sarees} onChange={e => set({ sarees: e.target.value })} /></Field>
              <Field label="Total weight (kg)" hint="Weigh the sarees"><input inputMode="decimal" className={INPUT} value={f.output_kg} onChange={e => set({ output_kg: e.target.value })} /></Field>
              <Field label="Waste yarn (kg)"><input inputMode="decimal" className={INPUT} value={f.wastage_kg} onChange={e => set({ wastage_kg: e.target.value })} /></Field>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-sm space-y-1">
              <p>Yarn with this loom before: <b>{formatGramsAsKg(yarnBal)}</b></p>
              {outCheck && (
                <p className={outCheck.within_allowed ? 'text-emerald-700 font-bold' : 'text-amber-800 font-bold'}>
                  Sarees + waste = {formatGramsAsKg(outCheck.used_grams)} ·{' '}
                  {outCheck.difference_grams >= 0
                    ? `${formatGramsAsKg(outCheck.difference_grams)} yarn still on loom`
                    : `${formatGramsAsKg(-outCheck.difference_grams)} more than the yarn given`}
                  {' '}({(outCheck.difference_bp / 100).toFixed(1)}%)
                  {!outCheck.within_allowed && ` — more than the ${loom.allowed_wastage_bp / 100}% allowed. Check the weight or a missing yarn entry.`}
                </p>
              )}
              <p className="text-slate-600">{lease && lease.output_owner === 'LESSEE'
                ? `These sarees belong to ${lease.lessee_name}; they will not enter your stock.`
                : 'These sarees will be added to your finished stock.'}</p>
            </div>
          </>
        )}

        {kind === 'WAGE_PAYMENT' && (
          <>
            <p className="text-sm font-semibold text-slate-700">Wages due now: <b className={all_time.wages_due_paise > 0 ? 'text-rose-700' : 'text-emerald-700'}>{formatPaiseToINR(all_time.wages_due_paise)}</b>
              {all_time.wages_gst_paise > 0 && ` (incl. GST ${formatPaiseToINR(all_time.wages_gst_paise)})`}</p>
            <MoneyFields f={f} set={set} />
          </>
        )}

        {kind === 'RENT_CHARGE' && lease && (
          <>
            {lease.rent_period === 'MONTHLY' ? (
              <Field label="Month" hint={uncharged.length ? `Not yet charged: ${uncharged.map(monthLabel).join(', ')}` : 'All months are charged'}>
                <input type="month" required className={INPUT} value={f.period} onChange={e => set({ period: e.target.value })} />
              </Field>
            ) : (
              <Field label={lease.rent_period === 'DAILY' ? 'Number of days' : 'Number of sarees'}>
                <input required inputMode="numeric" className={INPUT} value={f.units} onChange={e => set({ units: e.target.value })} />
              </Field>
            )}
            {rentPreview && rentPreview.total_paise > 0 && (
              <div className="p-3 rounded-xl bg-sky-50 border border-sky-200 text-sm font-semibold text-sky-900 space-y-0.5">
                <p>Rent {formatPaiseToINR(rentPreview.taxable_paise)}</p>
                {rentPreview.igst_paise > 0
                  ? <p>IGST {lease.rent_gst_bp / 100}%: {formatPaiseToINR(rentPreview.igst_paise)}</p>
                  : <p>CGST {formatPaiseToINR(rentPreview.cgst_paise)} + SGST {formatPaiseToINR(rentPreview.sgst_paise)}</p>}
                <p className="text-base font-black">Total {formatPaiseToINR(rentPreview.total_paise)}</p>
              </div>
            )}
          </>
        )}

        {kind === 'RENT_RECEIPT' && lease && (
          <>
            <p className="text-sm font-semibold text-slate-700">{lease.lessee_name} owes: <b className="text-rose-700">{formatPaiseToINR(all_time.lessee_due_paise)}</b></p>
            <MoneyFields f={f} set={set} />
          </>
        )}

        {kind === 'EXPENSE' && (
          <>
            <Field group label="For">
              <Choice label="Expense type" value={f.expense_type} onChange={v => set({ expense_type: v })} options={[['REPAIR', 'Repair'], ['SPARES', 'Spare parts'], ['POWER', 'Electricity'], ['OTHER', 'Other']]} />
            </Field>
            <MoneyFields f={f} set={set} />
            <div className="grid grid-cols-2 gap-3">
              <Field label="GST on bill %">
                <select className={INPUT} value={f.gst_pct} onChange={e => set({ gst_pct: e.target.value })}>
                  {['0', '5', '12', '18', '28'].map(g => <option key={g} value={g}>{g}%</option>)}
                </select>
              </Field>
              <Field group label="Amount is"><Choice label="GST inclusive" value={f.gst_inclusive ? 'INC' : 'EXC'} onChange={v => set({ gst_inclusive: v === 'INC' })} options={[['INC', 'With GST'], ['EXC', '+ GST']]} /></Field>
            </div>
          </>
        )}

        <Field label="Note"><input className={INPUT} value={f.notes} onChange={e => set({ notes: e.target.value })} /></Field>
        <ErrorBox error={error} />
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="h-12 px-5 rounded-xl border border-slate-300 font-bold">Cancel</button>
          <button type="submit" disabled={busy} className="h-12 px-6 rounded-xl bg-brand-900 text-white font-bold disabled:opacity-50">{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </form>
    </Sheet>
  );
};

function MoneyFields({ f, set }: { f: { amount: string; mode: 'CASH' | 'UPI' | 'NEFT' | 'CHEQUE' }; set: (p: any) => void }) {
  return (
    <div className="grid grid-cols-2 gap-3">
      <Field label="Amount (₹)"><input required inputMode="decimal" className={INPUT} value={f.amount} onChange={e => set({ amount: e.target.value })} /></Field>
      <Field label="Paid by">
        <select className={INPUT} value={f.mode} onChange={e => set({ mode: e.target.value })}>
          <option value="CASH">Cash</option><option value="UPI">UPI</option><option value="NEFT">Bank</option><option value="CHEQUE">Cheque</option>
        </select>
      </Field>
    </div>
  );
}

// ---------------- Status change ----------------

const StatusSheet: React.FC<{ loom: Loom; to: LoomStatus; onClose: () => void; onSaved: () => void }> = ({ loom, to, onClose, onSaved }) => {
  const [date, setDate] = useState(todayIST());
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.setLoomStatus(loom.id, to, { date, reason });
      onSaved();
    } catch (err: any) {
      setError(err?.message || 'Could not change status');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet title={`Loom ${loom.loom_no}: ${STATUS_META[loom.status].label} → ${STATUS_META[to].label}`} onClose={onClose}>
      <form onSubmit={save} className="p-4 sm:p-6 space-y-4">
        <Field label="From date"><input type="date" max={todayIST()} className={INPUT} value={date} onChange={e => setDate(e.target.value)} /></Field>
        <Field label={to === 'REPAIR' ? 'What is wrong? (needed)' : 'Reason (optional)'}>
          <input required={to === 'REPAIR'} className={INPUT} value={reason} onChange={e => setReason(e.target.value)}
            placeholder={to === 'REPAIR' ? 'e.g. reed broken, motor problem' : to === 'IDLE' ? 'e.g. no weaver, no yarn' : ''} />
        </Field>
        {to === 'REPAIR' && <p className="text-xs text-slate-500">Add the repair cost later with “Expense” on the loom.</p>}
        <ErrorBox error={error} />
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="h-12 px-5 rounded-xl border border-slate-300 font-bold">Cancel</button>
          <button type="submit" disabled={busy} className="h-12 px-6 rounded-xl bg-brand-900 text-white font-bold disabled:opacity-50">{busy ? 'Saving…' : 'Change status'}</button>
        </div>
      </form>
    </Sheet>
  );
};

// ---------------- Daily attendance for all looms ----------------

const AttendanceSheet: React.FC<{ looms: LoomRow[]; onClose: () => void; onSaved: () => void }> = ({ looms, onClose, onSaved }) => {
  const [date, setDate] = useState(todayIST());
  const candidates = looms.filter(r => r.loom.worker_name && !(r.loom.operation === 'RENTED_OUT' && r.loom.lease?.wages_paid_by === 'LESSEE'));
  const { data: logs } = useLive(() => api.getLoomLogs(), []);
  const [marks, setMarks] = useState<Record<string, LoomAttendance>>({});
  useEffect(() => {
    // Pre-fill with what is already marked for the chosen day; default Present for working looms.
    const m: Record<string, LoomAttendance> = {};
    for (const r of candidates) {
      const existing = (logs ?? []).find(l => l.kind === 'ATTENDANCE' && l.loom_id === r.loom.id && l.date === date
        && (l.worker_name ?? '').toLowerCase() === (r.loom.worker_name ?? '').toLowerCase());
      m[r.loom.id] = existing?.attendance ?? (r.loom.status === 'WORKING' ? 'PRESENT' : 'ABSENT');
    }
    setMarks(m);
  }, [date, logs]); // eslint-disable-line react-hooks/exhaustive-deps
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.markLoomAttendance(date, candidates.map(r => ({ loom_id: r.loom.id, worker_name: r.loom.worker_name!, attendance: marks[r.loom.id] ?? 'PRESENT' })));
      onSaved();
    } catch (err: any) {
      setError(err?.message || 'Could not save attendance');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet title="Attendance" onClose={onClose}>
      <div className="p-4 sm:p-6 space-y-4">
        <Field label="Date"><input type="date" max={todayIST()} className={INPUT} value={date} onChange={e => setDate(e.target.value)} /></Field>
        {candidates.length === 0 ? (
          <p className="text-sm text-slate-500">No loom has a worker yet. Edit a loom and add the worker name.</p>
        ) : (
          <ul className="divide-y divide-slate-100 border border-slate-200 rounded-2xl">
            {candidates.map(r => (
              <li key={r.loom.id} className="p-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-bold text-slate-900">{r.loom.worker_name}</span>
                  <span className="block text-xs text-slate-500">Loom {r.loom.loom_no} · {STATUS_META[r.loom.status].label}</span>
                </div>
                <div className="flex gap-1.5">
                  {([['PRESENT', 'Present', 'bg-emerald-600'], ['HALF_DAY', 'Half', 'bg-amber-500'], ['ABSENT', 'Absent', 'bg-rose-600']] as const).map(([v, t, on]) => (
                    <button key={v} type="button" aria-pressed={marks[r.loom.id] === v} onClick={() => setMarks(m => ({ ...m, [r.loom.id]: v }))}
                      className={`h-11 px-3 rounded-xl text-sm font-bold border ${marks[r.loom.id] === v ? `${on} text-white border-transparent` : 'border-slate-300 text-slate-700'}`}>{t}</button>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        )}
        <ErrorBox error={error} />
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="h-12 px-5 rounded-xl border border-slate-300 font-bold">Cancel</button>
          <button type="button" onClick={save} disabled={busy || candidates.length === 0} className="h-12 px-6 rounded-xl bg-brand-900 text-white font-bold disabled:opacity-50">{busy ? 'Saving…' : 'Save attendance'}</button>
        </div>
      </div>
    </Sheet>
  );
};

// ---------------- Loom account ----------------

function logLine(l: LoomLog): string {
  switch (l.kind) {
    case 'STATUS': return `${STATUS_META[l.from_status ?? 'IDLE']?.label ?? l.from_status} → ${STATUS_META[l.to_status ?? 'IDLE']?.label ?? l.to_status}${l.reason ? ` · ${l.reason}` : ''}`;
    case 'ATTENDANCE': return `${l.worker_name ?? ''}: ${l.attendance === 'HALF_DAY' ? 'Half day' : l.attendance === 'ABSENT' ? 'Absent' : 'Present'}`;
    case 'WORK': return [l.worker_name, l.hours ? `${l.hours} h` : '', l.meters ? `${l.meters} m` : '', l.sarees ? `${l.sarees} sarees` : '', l.design ?? ''].filter(Boolean).join(' · ');
    case 'YARN_ISSUE': return `${l.material_name ?? 'Yarn'} ${formatGramsAsKg(Number(l.grams ?? 0))}${l.charged_to_lessee ? ` · charged ${formatPaiseToINR(Number(l.amount_paise ?? 0))}` : ''}`;
    case 'YARN_RETURN': return `${l.material_name ?? 'Yarn'} ${formatGramsAsKg(Number(l.grams ?? 0))}`;
    case 'OUTPUT': return `${l.sarees} × ${l.item_name}${l.output_grams ? ` · ${formatGramsAsKg(Number(l.output_grams))}` : ''}${l.wastage_grams ? ` · waste ${formatGramsAsKg(Number(l.wastage_grams))}` : ''}${l.to_shop_stock ? ' · into stock' : ' · renter\'s'}`;
    case 'RENT_CHARGE': return `${l.period_label ? monthLabel(l.period_label) : `${l.rent_units} units`} · ${formatPaiseToINR(Number(l.taxable_paise ?? 0))} + GST = ${formatPaiseToINR(Number(l.amount_paise ?? 0))}`;
    case 'EXPENSE': return `${l.expense_type ?? ''} ${formatPaiseToINR(Number(l.amount_paise ?? 0))}`;
    default: return `${formatPaiseToINR(Number(l.amount_paise ?? 0))}${l.payment_mode ? ` · ${l.payment_mode}` : ''}${l.worker_name ? ` · ${l.worker_name}` : ''}`;
  }
}

const LoomDetailSheet: React.FC<{
  row: LoomRow; onClose: () => void; onEntry: (k: EntryKind) => void; onEdit: () => void; onStatus: (s: LoomStatus) => void; onRefresh: () => void;
}> = ({ row, onClose, onEntry, onEdit, onStatus, onRefresh }) => {
  const { loom, account, all_time } = row;
  const lease = loom.operation === 'RENTED_OUT' ? loom.lease ?? null : null;
  const [showVoided, setShowVoided] = useState(false);
  const [kindFilter, setKindFilter] = useState<'ALL' | LoomLogKind>('ALL');
  const { data: logs } = useLive(() => api.getLoomLogs(loom.id, showVoided), [loom.id, showVoided]);
  const [voidTarget, setVoidTarget] = useState<LoomLog | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [retire, setRetire] = useState(false);
  const [retireReason, setRetireReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const y = all_time.yarn;
  const uncharged = lease ? unchargedRentMonths(lease, logs ?? [], todayIST()) : [];
  const shown = (logs ?? []).filter(l => kindFilter === 'ALL' || l.kind === kindFilter);

  const doVoid = async () => {
    if (!voidTarget) return;
    setBusy(true);
    setError(null);
    try {
      await api.voidLoomLog(voidTarget.id, voidReason);
      setVoidTarget(null);
      setVoidReason('');
      onRefresh();
    } catch (err: any) {
      setError(err?.message || 'Could not void');
    } finally {
      setBusy(false);
    }
  };
  const doRetire = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.retireLoom(loom.id, retireReason);
      onClose();
      onRefresh();
    } catch (err: any) {
      setError(err?.message || 'Could not remove loom');
    } finally {
      setBusy(false);
    }
  };

  const actions: Array<[EntryKind, string, typeof Plus, boolean]> = [
    ['ATTENDANCE', 'Attendance', CalendarCheck, all_time.wages_apply],
    ['WORK', 'Work done', ClipboardList, true],
    ['YARN_ISSUE', 'Give yarn', Scale, true],
    ['OUTPUT', 'Sarees off loom', Package, true],
    ['YARN_RETURN', 'Yarn back', Undo2, true],
    ['WAGE_PAYMENT', 'Pay wages', IndianRupee, all_time.wages_apply],
    ['RENT_CHARGE', 'Charge rent', Receipt, Boolean(lease)],
    ['RENT_RECEIPT', 'Money received', Handshake, Boolean(lease)],
    ['EXPENSE', 'Repair / expense', Wrench, true]
  ];

  return (
    <Sheet title={`Loom ${loom.loom_no}`} onClose={onClose} wide>
      <div className="p-4 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="px-3 py-1 rounded-full text-xs font-bold bg-slate-100 border border-slate-200">{loom.loom_type === 'POWERLOOM' ? 'Powerloom' : 'Handloom'}</span>
          <span className={`px-3 py-1 rounded-full text-xs font-bold border ${STATUS_META[loom.status].cls}`}>{STATUS_META[loom.status].label}{loom.status_since ? ` since ${dmy(loom.status_since)}` : ''}</span>
          {lease
            ? <span className="px-3 py-1 rounded-full text-xs font-bold bg-sky-50 text-sky-800 border border-sky-200">Rented to {lease.lessee_name}</span>
            : <span className="px-3 py-1 rounded-full text-xs font-bold bg-slate-50 border border-slate-200">We run it</span>}
          {loom.worker_name && <span className="text-sm text-slate-700">Worker: <b>{loom.worker_name}</b></span>}
        </div>

        <div className="flex flex-wrap gap-2">
          {(['WORKING', 'IDLE', 'REPAIR'] as LoomStatus[]).filter(s => s !== loom.status).map(s => {
            const I = STATUS_META[s].icon;
            return (
              <button key={s} type="button" onClick={() => onStatus(s)} className="h-11 px-3.5 rounded-xl border border-slate-300 text-sm font-bold flex items-center gap-1.5 hover:bg-slate-50">
                <I className="w-4 h-4" /> Mark {STATUS_META[s].label.toLowerCase()}
              </button>
            );
          })}
          <button type="button" onClick={onEdit} className="h-11 px-3.5 rounded-xl border border-slate-300 text-sm font-bold flex items-center gap-1.5 hover:bg-slate-50"><Edit3 className="w-4 h-4" /> Edit</button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          {actions.filter(a => a[3]).map(([k, t, I]) => (
            <button key={k} type="button" onClick={() => onEntry(k)}
              className="h-14 px-3 rounded-2xl bg-white border border-slate-300 hover:bg-slate-100 text-slate-900 text-sm font-bold flex items-center justify-center gap-2">
              <I className="w-5 h-5 text-indigo-700" /> {t}
            </button>
          ))}
        </div>

        {/* Yarn → saree */}
        <section className="p-4 rounded-2xl border border-slate-200 space-y-2">
          <h4 className="font-black text-slate-900 flex items-center gap-2"><Scale className="w-4 h-4" /> Yarn in → sarees out (all time)</h4>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-sm">
            <Stat label="Yarn given" value={formatGramsAsKg(y.issued_grams)} />
            <Stat label="Yarn back" value={formatGramsAsKg(y.returned_grams)} />
            <Stat label={`Sarees (${y.sarees})`} value={formatGramsAsKg(y.output_grams)} />
            <Stat label="Waste" value={`${formatGramsAsKg(y.wastage_grams)} · ${(y.wastage_bp / 100).toFixed(1)}%`} tone={y.over_wastage ? 'bad' : undefined} />
          </div>
          <p className={`text-sm font-bold ${y.balance_grams < 0 ? 'text-rose-700' : 'text-slate-800'}`}>
            Yarn still on loom: {formatGramsAsKg(y.balance_grams)}
            {y.expected_more_sarees != null && y.expected_more_sarees > 0 && ` · enough for about ${y.expected_more_sarees} more sarees`}
            {y.avg_saree_grams > 0 && ` · average saree ${formatGramsAsKg(y.avg_saree_grams)}`}
          </p>
          {y.over_wastage && <Warn>Waste is {(y.wastage_bp / 100).toFixed(1)}% — more than the {loom.allowed_wastage_bp / 100}% allowed.</Warn>}
          {y.output_exceeds_yarn && <Warn>Sarees weigh more than the yarn given. A yarn entry may be missing.</Warn>}
        </section>

        {/* Work & attendance for the period */}
        <section className="p-4 rounded-2xl border border-slate-200 space-y-2">
          <h4 className="font-black text-slate-900 flex items-center gap-2"><CalendarCheck className="w-4 h-4" /> Work & attendance (chosen dates)</h4>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-sm">
            <Stat label="Present" value={`${account.days_present}${account.days_half ? ` + ${account.days_half} half` : ''}`} />
            <Stat label="Absent" value={String(account.days_absent)} />
            <Stat label="Sarees woven" value={String(account.sarees_woven)} />
            <Stat label="Metres / hours" value={`${account.meters_woven} m · ${account.hours_worked} h`} />
          </div>
        </section>

        {/* Money */}
        <section className="p-4 rounded-2xl border border-slate-200 space-y-2">
          <h4 className="font-black text-slate-900 flex items-center gap-2"><IndianRupee className="w-4 h-4" /> Money (all time)</h4>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-sm">
            {all_time.wages_apply ? (
              <>
                <Stat label="Wages earned" value={formatPaiseToINR(all_time.wages_earned_paise + all_time.wages_gst_paise)} sub={all_time.wages_gst_paise ? `incl. GST ${formatPaiseToINR(all_time.wages_gst_paise)}` : undefined} />
                <Stat label="Wages paid" value={formatPaiseToINR(all_time.wages_paid_paise)} />
                <Stat label={all_time.wages_due_paise < 0 ? 'Paid in advance' : 'Wages due'} value={formatPaiseToINR(Math.abs(all_time.wages_due_paise))} tone={all_time.wages_due_paise > 0 ? 'bad' : 'good'} />
              </>
            ) : <p className="col-span-full text-slate-600">Wages are paid by {lease?.lessee_name}.</p>}
            {lease && (
              <>
                <Stat label="Rent charged" value={formatPaiseToINR(all_time.rent_charged_paise)} sub={`GST ${formatPaiseToINR(all_time.rent_gst_paise)}`} />
                {all_time.yarn_charged_paise > 0 && <Stat label="Yarn charged" value={formatPaiseToINR(all_time.yarn_charged_paise)} />}
                <Stat label="Received" value={formatPaiseToINR(all_time.lessee_received_paise)} />
                <Stat label={`${lease.lessee_name} owes`} value={formatPaiseToINR(all_time.lessee_due_paise)} tone={all_time.lessee_due_paise > 0 ? 'bad' : 'good'} />
              </>
            )}
            <Stat label="Repairs & expenses" value={formatPaiseToINR(all_time.expenses_paise)} sub={all_time.expenses_gst_paise ? `GST ${formatPaiseToINR(all_time.expenses_gst_paise)}` : undefined} />
          </div>
          {uncharged.length > 0 && <Warn>Rent not charged yet for {uncharged.map(monthLabel).join(', ')}.</Warn>}
        </section>

        {/* History */}
        <section className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="font-black text-slate-900">History</h4>
            <div className="flex items-center gap-3">
              <select value={kindFilter} onChange={e => setKindFilter(e.target.value as any)} className="h-10 px-3 rounded-xl border border-slate-300 text-sm">
                <option value="ALL">All entries</option>
                {(Object.keys(KIND_LABEL) as LoomLogKind[]).map(k => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
              </select>
              <label className="text-xs text-slate-600 flex items-center gap-1.5"><input type="checkbox" checked={showVoided} onChange={e => setShowVoided(e.target.checked)} /> Show voided</label>
            </div>
          </div>
          <ErrorBox error={error} />
          {voidTarget && (
            <div className="p-3 rounded-2xl border border-rose-200 bg-rose-50 space-y-2">
              <p className="text-sm font-bold text-rose-800">Void “{KIND_LABEL[voidTarget.kind]}” of {dmy(voidTarget.date)}? Linked yarn / stock rows are voided too.</p>
              <input value={voidReason} onChange={e => setVoidReason(e.target.value)} placeholder="Reason (needed)" className={INPUT} />
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setVoidTarget(null)} className="h-11 px-4 rounded-xl border border-slate-300 font-bold text-sm">Cancel</button>
                <button type="button" disabled={busy || !voidReason.trim()} onClick={doVoid} className="h-11 px-4 rounded-xl bg-rose-600 text-white font-bold text-sm disabled:opacity-50">Void</button>
              </div>
            </div>
          )}
          {shown.length === 0 ? <p className="text-sm text-slate-400 text-center py-4">No entries yet.</p> : (
            <ul className="divide-y divide-slate-100 border border-slate-200 rounded-2xl">
              {shown.slice(0, 300).map(l => (
                <li key={l.id} className={`p-3 flex items-start justify-between gap-2 ${l.status === 'VOID' ? 'opacity-50' : ''}`}>
                  <div className="min-w-0 text-sm">
                    <span className={`font-bold text-slate-900 ${l.status === 'VOID' ? 'line-through' : ''}`}>{KIND_LABEL[l.kind]}</span>
                    <span className="text-slate-500"> · {dmy(l.date)}</span>
                    <span className="block text-slate-700 break-words">{logLine(l)}</span>
                    {l.notes && <span className="block text-xs text-slate-500">{l.notes}</span>}
                    {l.status === 'VOID' && l.void_reason && <span className="block text-xs text-rose-600">Void: {l.void_reason}</span>}
                  </div>
                  {l.status === 'ACTIVE' && l.kind !== 'STATUS' && (
                    <button type="button" onClick={() => { setVoidTarget(l); setVoidReason(''); }} className="shrink-0 h-10 px-3 rounded-lg border border-rose-200 text-rose-700 text-xs font-bold hover:bg-rose-50">Void</button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="pt-2 border-t border-slate-200">
          {!retire ? (
            <button type="button" onClick={() => setRetire(true)} className="h-11 px-4 rounded-xl border border-rose-200 text-rose-700 text-sm font-bold flex items-center gap-1.5"><Trash2 className="w-4 h-4" /> Remove loom (sold / scrapped)</button>
          ) : (
            <div className="space-y-2">
              <p className="text-sm text-slate-700">The loom leaves the list. Its history stays in your books.</p>
              <input value={retireReason} onChange={e => setRetireReason(e.target.value)} placeholder="Reason (needed)" className={INPUT} />
              <div className="flex gap-2">
                <button type="button" onClick={() => setRetire(false)} className="h-11 px-4 rounded-xl border border-slate-300 font-bold text-sm">Cancel</button>
                <button type="button" disabled={busy || !retireReason.trim()} onClick={doRetire} className="h-11 px-4 rounded-xl bg-rose-600 text-white font-bold text-sm disabled:opacity-50">Remove loom</button>
              </div>
            </div>
          )}
        </section>
      </div>
    </Sheet>
  );
};

function Stat({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: 'good' | 'bad' }) {
  return (
    <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
      <span className="block text-xs text-slate-500 font-semibold">{label}</span>
      <span className={`block font-black ${tone === 'bad' ? 'text-rose-700' : tone === 'good' ? 'text-emerald-700' : 'text-slate-900'}`}>{value}</span>
      {sub && <span className="block text-[11px] text-slate-500">{sub}</span>}
    </div>
  );
}

function Warn({ children }: { children: React.ReactNode }) {
  return <p className="text-sm font-semibold text-amber-900 bg-amber-50 border border-amber-200 rounded-xl p-2.5 flex items-start gap-2"><AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />{children}</p>;
}

// ---------------- Main view ----------------

export const LoomsView: React.FC<Props> = ({ looms, weavers, rawMaterials, range, onRangeChange, onRefresh }) => {
  const [filter, setFilter] = useState<'ALL' | LoomStatus | 'RENTED'>('ALL');
  const [form, setForm] = useState<{ loom: Loom | null } | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [entry, setEntry] = useState<{ id: string; kind: EntryKind } | null>(null);
  const [statusTo, setStatusTo] = useState<{ id: string; to: LoomStatus } | null>(null);
  const [attendance, setAttendance] = useState(false);

  const byId = useMemo(() => new Map(looms.map(r => [r.loom.id, r])), [looms]);
  const detail = detailId ? byId.get(detailId) ?? null : null;
  const entryRow = entry ? byId.get(entry.id) ?? null : null;
  const statusRow = statusTo ? byId.get(statusTo.id) ?? null : null;

  const t = useMemo(() => {
    const c = { hand: 0, power: 0, working: 0, idle: 0, repair: 0, rented: 0, yarnG: 0, wagesDue: 0, lesseeDue: 0, sarees: 0 };
    for (const r of looms) {
      if (r.loom.loom_type === 'POWERLOOM') c.power++; else c.hand++;
      if (r.loom.status === 'WORKING') c.working++; else if (r.loom.status === 'REPAIR') c.repair++; else c.idle++;
      if (r.loom.operation === 'RENTED_OUT') c.rented++;
      c.yarnG += Math.max(0, r.all_time.yarn.balance_grams);
      c.wagesDue += Math.max(0, r.all_time.wages_due_paise);
      c.lesseeDue += Math.max(0, r.all_time.lessee_due_paise);
      c.sarees += r.account.sarees_woven;
    }
    return c;
  }, [looms]);

  const shown = looms.filter(r =>
    filter === 'ALL' ? true : filter === 'RENTED' ? r.loom.operation === 'RENTED_OUT' : r.loom.status === filter);

  const done = () => { setForm(null); setEntry(null); setStatusTo(null); setAttendance(false); onRefresh(); };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Card label="Own looms" value={String(looms.length)} sub={`${t.hand} handloom · ${t.power} powerloom`} />
        <Card label="Working / idle / repair" value={`${t.working} / ${t.idle} / ${t.repair}`} sub={`${t.rented} rented out`} />
        <Card label="Yarn on looms" value={formatGramsAsKg(t.yarnG)} sub={`${t.sarees} sarees in chosen dates`} />
        <Card label="To pay / to get" value={formatPaiseToINR(t.wagesDue)} sub={`Renters owe ${formatPaiseToINR(t.lesseeDue)}`} tone={t.wagesDue > 0 ? 'bad' : undefined} />
      </div>

      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 bg-white p-4 rounded-2xl border border-slate-200 shadow-sm">
        <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Filter looms">
          {([['ALL', 'All'], ['WORKING', 'Working'], ['IDLE', 'Idle'], ['REPAIR', 'Repair'], ['RENTED', 'Rented out']] as const).map(([v, l]) => (
            <button key={v} type="button" role="tab" aria-selected={filter === v} onClick={() => setFilter(v)}
              className={`h-10 px-3.5 rounded-xl text-sm font-bold ${filter === v ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700'}`}>{l}</button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input type="date" aria-label="From" className="h-10 px-2 rounded-xl border border-slate-300 text-sm" value={range.from} max={range.to} onChange={e => onRangeChange({ ...range, from: e.target.value })} />
          <span className="text-slate-400">→</span>
          <input type="date" aria-label="To" className="h-10 px-2 rounded-xl border border-slate-300 text-sm" value={range.to} min={range.from} onChange={e => onRangeChange({ ...range, to: e.target.value })} />
          <button type="button" onClick={() => setAttendance(true)} className="h-10 px-3.5 rounded-xl border border-slate-300 text-sm font-bold flex items-center gap-1.5"><CalendarCheck className="w-4 h-4" /> Attendance</button>
          <button type="button" onClick={() => setForm({ loom: null })} className="h-10 px-4 rounded-xl bg-brand-900 text-white text-sm font-bold flex items-center gap-1.5"><Plus className="w-4 h-4" /> Add loom</button>
        </div>
      </div>

      {looms.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center text-slate-500">
          <Factory className="w-10 h-10 mx-auto mb-2 opacity-40" />
          <p className="text-base font-bold">No looms added yet</p>
          <p className="text-sm">Add each handloom or powerloom you own. Then record yarn, sarees, attendance, wages and rent on it.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {shown.map(r => {
            const { loom, account, all_time } = r;
            const lease = loom.operation === 'RENTED_OUT' ? loom.lease : null;
            const S = STATUS_META[loom.status];
            const warn = all_time.yarn.over_wastage || all_time.yarn.output_exceeds_yarn;
            return (
              <button key={loom.id} type="button" onClick={() => setDetailId(loom.id)}
                className="text-left bg-white rounded-2xl border border-slate-200 shadow-sm p-4 hover:border-brand-700 focus:outline-none focus:ring-2 focus:ring-brand-700 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <span className="text-lg font-black text-slate-900">Loom {loom.loom_no}</span>
                    <span className="block text-xs text-slate-500">{loom.loom_type === 'POWERLOOM' ? 'Powerloom' : 'Handloom'}{loom.location ? ` · ${loom.location}` : ''}</span>
                  </div>
                  <span className={`px-2.5 py-1 rounded-full text-xs font-bold border flex items-center gap-1 ${S.cls}`}><S.icon className="w-3.5 h-3.5" />{S.label}</span>
                </div>
                <p className="text-sm text-slate-700">
                  {lease ? <>Rented to <b>{lease.lessee_name}</b> · {formatPaiseToINR(lease.rent_paise)}/{lease.rent_period === 'MONTHLY' ? 'month' : lease.rent_period === 'DAILY' ? 'day' : 'saree'}{lease.rent_gst_bp ? ` ${lease.rent_gst_inclusive ? 'incl.' : '+'} GST ${lease.rent_gst_bp / 100}%` : ''}</>
                    : loom.worker_name ? <>Worker <b>{loom.worker_name}</b></> : <span className="text-slate-400">No worker</span>}
                </p>
                <div className="grid grid-cols-3 gap-2 text-xs">
                  <Mini label="Yarn on loom" value={formatGramsAsKg(all_time.yarn.balance_grams)} bad={all_time.yarn.balance_grams < 0} />
                  <Mini label="Sarees" value={String(account.sarees_woven)} />
                  <Mini label="Present" value={`${account.present_equivalent}d`} />
                  {all_time.wages_apply && <Mini label="Wages due" value={formatPaiseToINR(all_time.wages_due_paise)} bad={all_time.wages_due_paise > 0} />}
                  {lease && <Mini label="Renter owes" value={formatPaiseToINR(all_time.lessee_due_paise)} bad={all_time.lessee_due_paise > 0} />}
                </div>
                {warn && <p className="text-xs font-bold text-amber-800 flex items-center gap-1"><AlertTriangle className="w-3.5 h-3.5" /> Yarn / saree weight mismatch</p>}
              </button>
            );
          })}
        </div>
      )}

      {form && <LoomFormSheet loom={form.loom} weavers={weavers} onClose={() => setForm(null)} onSaved={done} />}
      {detail && !form && !entry && !statusTo && (
        <LoomDetailSheet row={detail} onClose={() => setDetailId(null)} onRefresh={onRefresh}
          onEntry={k => setEntry({ id: detail.loom.id, kind: k })}
          onEdit={() => setForm({ loom: detail.loom })}
          onStatus={s => setStatusTo({ id: detail.loom.id, to: s })} />
      )}
      {entry && entryRow && <EntrySheet row={entryRow} kind={entry.kind} rawMaterials={rawMaterials} onClose={() => setEntry(null)} onSaved={done} />}
      {statusTo && statusRow && <StatusSheet loom={statusRow.loom} to={statusTo.to} onClose={() => setStatusTo(null)} onSaved={done} />}
      {attendance && <AttendanceSheet looms={looms} onClose={() => setAttendance(false)} onSaved={done} />}
    </div>
  );
};

function Card({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: 'bad' }) {
  return (
    <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-sm">
      <span className="text-xs font-semibold text-slate-500 block">{label}</span>
      <span className={`block mt-1.5 text-xl sm:text-2xl font-extrabold ${tone === 'bad' ? 'text-rose-600' : 'text-slate-900'}`}>{value}</span>
      {sub && <span className="block text-xs text-slate-500 mt-0.5">{sub}</span>}
    </div>
  );
}

function Mini({ label, value, bad }: { label: string; value: string; bad?: boolean }) {
  return (
    <div className="p-2 rounded-xl bg-slate-50 border border-slate-100">
      <span className="block text-[11px] text-slate-500">{label}</span>
      <span className={`block font-bold ${bad ? 'text-rose-700' : 'text-slate-900'}`}>{value}</span>
    </div>
  );
}
