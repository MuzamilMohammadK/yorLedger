// Own looms (handloom / powerloom): status, rent-out (lease), yarn in vs saree out,
// work log, attendance, wages, rent with GST. Pure functions only: weights are integer
// grams, money is integer paise, GST is basis points (500 = 5%).
import type { LoomType } from './types.js';

export type LoomStatus = 'WORKING' | 'IDLE' | 'REPAIR';
export type LoomOperation = 'IN_HOUSE' | 'RENTED_OUT';
export type LoomWageType = 'DAILY' | 'PIECE' | 'MONTHLY';
export type LoomRentPeriod = 'MONTHLY' | 'DAILY' | 'PER_SAREE';
export type LoomYarnSupply = 'SHOP_FREE' | 'SHOP_CHARGED' | 'LESSEE';
export type LoomAttendance = 'PRESENT' | 'HALF_DAY' | 'ABSENT';
export type LoomRecordStatus = 'ACTIVE' | 'VOID';

/** Working days used to pro-rate a MONTHLY wage from attendance. */
export const LOOM_MONTH_WORKING_DAYS = 26;
/** Default allowed difference between yarn used and saree weight: 3%. */
export const LOOM_DEFAULT_ALLOWED_WASTAGE_BP = 300;

export interface LoomLease {
  lessee_name: string;
  lessee_phone: string;
  lessee_gstin?: string | null;
  lessee_state_code?: string | null;
  start_date: string; // YYYY-MM-DD
  end_date?: string | null;
  rent_paise: number; // per rent_period
  rent_period: LoomRentPeriod;
  rent_gst_bp: number;
  /** true: the rent amount already includes GST. false: GST is added on top. */
  rent_gst_inclusive: boolean;
  /** Who supplies the yarn while the loom is rented out. */
  yarn_supply: LoomYarnSupply;
  yarn_gst_bp: number; // GST on yarn charged to the lessee (SHOP_CHARGED)
  /** Who pays the weaver's wages while rented out. */
  wages_paid_by: 'SHOP' | 'LESSEE';
  /** Who owns (and sells) the sarees woven. LESSEE output never enters shop stock. */
  output_owner: 'SHOP' | 'LESSEE';
}

export interface Loom {
  id: string;
  shop_id: string;
  loom_no: string;
  loom_type: LoomType;
  status: LoomStatus;
  status_since?: string | null;
  operation: LoomOperation;
  location?: string | null;
  weaver_id?: string | null;
  worker_name?: string | null;
  worker_phone?: string | null;
  wage_type: LoomWageType;
  wage_rate_paise: number; // per day / per saree / per month
  wage_gst_bp: number; // GST on job-work wages (0 when the weaver is unregistered)
  std_grams_per_saree: number; // 0 = not set
  allowed_wastage_bp: number;
  default_item_name: string;
  lease?: LoomLease | null;
  notes?: string | null;
  created_at: string;
  updated_at?: string;
}

export type LoomLogKind =
  | 'STATUS'
  | 'ATTENDANCE'
  | 'WORK'
  | 'YARN_ISSUE'
  | 'YARN_RETURN'
  | 'OUTPUT'
  | 'WAGE_PAYMENT'
  | 'RENT_CHARGE'
  | 'RENT_RECEIPT'
  | 'EXPENSE';

export interface LoomLog {
  id: string;
  shop_id: string;
  loom_id: string;
  loom_no: string;
  kind: LoomLogKind;
  date: string; // YYYY-MM-DD
  status: LoomRecordStatus;
  worker_name?: string | null;
  // STATUS
  from_status?: LoomStatus | null;
  to_status?: LoomStatus | null;
  // ATTENDANCE
  attendance?: LoomAttendance | null;
  // WORK
  hours?: number | null;
  meters?: number | null;
  design?: string | null;
  // YARN_ISSUE / YARN_RETURN
  material_id?: string | null;
  material_name?: string | null;
  grams?: number | null;
  rate_per_kg_paise?: number | null;
  /** YARN_ISSUE under SHOP_CHARGED: yarn billed to the lessee (incl. GST). */
  charged_to_lessee?: boolean;
  // OUTPUT / WORK
  item_name?: string | null;
  sarees?: number | null;
  output_grams?: number | null;
  wastage_grams?: number | null;
  to_shop_stock?: boolean;
  // Money (WAGE_PAYMENT, RENT_CHARGE, RENT_RECEIPT, EXPENSE, charged YARN_ISSUE)
  amount_paise?: number | null; // total incl. GST
  taxable_paise?: number | null;
  cgst_paise?: number | null;
  sgst_paise?: number | null;
  igst_paise?: number | null;
  gst_bp?: number | null;
  payment_mode?: 'CASH' | 'CHEQUE' | 'NEFT' | 'UPI' | null;
  period_label?: string | null; // e.g. 2026-11 for monthly rent
  rent_units?: number | null;
  expense_type?: 'REPAIR' | 'SPARES' | 'POWER' | 'OTHER' | null;
  reason?: string | null;
  notes?: string | null;
  void_reason?: string | null;
  created_at: string;
}

export interface GstSplit {
  taxable_paise: number;
  cgst_paise: number;
  sgst_paise: number;
  igst_paise: number;
  tax_paise: number;
  total_paise: number;
}

/**
 * Split an amount into taxable value and GST. Inclusive amounts are back-calculated
 * (taxable = amount × 10000 / (10000 + bp)); exclusive amounts get GST added.
 * Intra-state GST is split CGST/SGST, with any odd paisa going to CGST (same as bills).
 */
export function splitGst(amountPaise: number, gstBp: number, inclusive: boolean, intraState = true): GstSplit {
  const amount = Math.round(amountPaise);
  const bp = Math.max(0, Math.round(gstBp));
  let taxable: number;
  let tax: number;
  if (inclusive) {
    taxable = Math.round((amount * 10000) / (10000 + bp));
    tax = amount - taxable;
  } else {
    taxable = amount;
    tax = Math.round((amount * bp) / 10000);
  }
  if (intraState) {
    const sgst = Math.floor(tax / 2);
    const cgst = tax - sgst;
    return { taxable_paise: taxable, cgst_paise: cgst, sgst_paise: sgst, igst_paise: 0, tax_paise: tax, total_paise: taxable + tax };
  }
  return { taxable_paise: taxable, cgst_paise: 0, sgst_paise: 0, igst_paise: tax, tax_paise: tax, total_paise: taxable + tax };
}

/** Days between two YYYY-MM-DD dates, both inclusive. */
export function daysInclusive(from: string, to: string): number {
  const a = Date.UTC(+from.slice(0, 4), +from.slice(5, 7) - 1, +from.slice(8, 10));
  const b = Date.UTC(+to.slice(0, 4), +to.slice(5, 7) - 1, +to.slice(8, 10));
  return Math.max(0, Math.floor((b - a) / 86400000) + 1);
}

/** Rent for one charge, with GST. `units` = months, days or sarees depending on the rent period. */
export function computeRentCharge(lease: Pick<LoomLease, 'rent_paise' | 'rent_gst_bp' | 'rent_gst_inclusive'>, units: number, intraState = true): GstSplit {
  const base = Math.round(lease.rent_paise * Math.max(0, units));
  return splitGst(base, lease.rent_gst_bp, lease.rent_gst_inclusive, intraState);
}

/** Calendar months (YYYY-MM) from lease start to `today` (or lease end) that have no active RENT_CHARGE. */
export function unchargedRentMonths(lease: LoomLease, logs: LoomLog[], today: string): string[] {
  if (lease.rent_period !== 'MONTHLY' || !lease.start_date) return [];
  const last = lease.end_date && lease.end_date < today ? lease.end_date : today;
  if (last < lease.start_date) return [];
  const charged = new Set(
    logs.filter(l => l.kind === 'RENT_CHARGE' && l.status === 'ACTIVE' && l.period_label).map(l => l.period_label as string)
  );
  const out: string[] = [];
  let y = +lease.start_date.slice(0, 4);
  let m = +lease.start_date.slice(5, 7);
  const endY = +last.slice(0, 4);
  const endM = +last.slice(5, 7);
  while (y < endY || (y === endY && m <= endM)) {
    const key = `${y}-${String(m).padStart(2, '0')}`;
    if (!charged.has(key)) out.push(key);
    m += 1;
    if (m > 12) { m = 1; y += 1; }
  }
  return out;
}

export interface YarnReconciliation {
  issued_grams: number;
  returned_grams: number;
  net_yarn_grams: number; // issued − returned
  output_grams: number; // weight of sarees received
  wastage_grams: number; // declared at receipt
  /** Yarn still on / with the loom (work in progress). Negative = more sarees than yarn issued. */
  balance_grams: number;
  sarees: number;
  avg_saree_grams: number;
  /** Wastage as a share of yarn consumed (output + wastage), in basis points. */
  wastage_bp: number;
  allowed_wastage_bp: number;
  over_wastage: boolean;
  /** Output + wastage exceeds yarn given by more than the allowed margin: a yarn issue is probably missing. */
  output_exceeds_yarn: boolean;
  /** Sarees the remaining yarn should still produce (needs std_grams_per_saree). */
  expected_more_sarees: number | null;
}

export function reconcileYarn(input: {
  issued_grams: number;
  returned_grams: number;
  output_grams: number;
  wastage_grams: number;
  sarees: number;
  std_grams_per_saree?: number;
  allowed_wastage_bp?: number;
}): YarnReconciliation {
  const allowed = input.allowed_wastage_bp ?? LOOM_DEFAULT_ALLOWED_WASTAGE_BP;
  const net = input.issued_grams - input.returned_grams;
  const consumed = input.output_grams + input.wastage_grams;
  const balance = net - consumed;
  const wastageBp = consumed > 0 ? Math.round((input.wastage_grams * 10000) / consumed) : 0;
  const margin = Math.round((Math.max(0, net) * allowed) / 10000);
  const std = input.std_grams_per_saree ?? 0;
  return {
    issued_grams: input.issued_grams,
    returned_grams: input.returned_grams,
    net_yarn_grams: net,
    output_grams: input.output_grams,
    wastage_grams: input.wastage_grams,
    balance_grams: balance,
    sarees: input.sarees,
    avg_saree_grams: input.sarees > 0 ? Math.round(input.output_grams / input.sarees) : 0,
    wastage_bp: wastageBp,
    allowed_wastage_bp: allowed,
    over_wastage: wastageBp > allowed,
    output_exceeds_yarn: balance < -margin,
    expected_more_sarees: std > 0 && balance > 0 ? Math.floor(balance / std) : (std > 0 ? 0 : null)
  };
}

/**
 * Check one saree receipt against the yarn the loom had. When the loom is cleared,
 * output + wastage should be close to the yarn balance (e.g. 5 kg yarn → ~5 kg sarees).
 */
export function checkOutputAgainstYarn(balanceBeforeGrams: number, outputGrams: number, wastageGrams: number, allowedBp = LOOM_DEFAULT_ALLOWED_WASTAGE_BP) {
  const used = outputGrams + wastageGrams;
  const differenceGrams = balanceBeforeGrams - used; // + = yarn left on loom, − = output heavier than yarn
  const differenceBp = balanceBeforeGrams > 0 ? Math.round((differenceGrams * 10000) / balanceBeforeGrams) : 0;
  const wastageBp = used > 0 ? Math.round((wastageGrams * 10000) / used) : 0;
  return {
    used_grams: used,
    difference_grams: differenceGrams,
    difference_bp: differenceBp,
    wastage_bp: wastageBp,
    within_allowed: Math.abs(differenceBp) <= allowedBp && wastageBp <= allowedBp,
    output_heavier: differenceGrams < 0 && Math.abs(differenceBp) > allowedBp
  };
}

export interface LoomAccount {
  loom_id: string;
  // attendance & work
  days_present: number;
  days_half: number;
  days_absent: number;
  present_equivalent: number; // present + 0.5 × half
  hours_worked: number;
  meters_woven: number;
  sarees_woven: number; // from OUTPUT (falls back to WORK logs when no OUTPUT exists)
  // yarn
  yarn: YarnReconciliation;
  yarn_value_issued_paise: number;
  // wages
  wages_apply: boolean; // false when a lessee pays wages
  wages_earned_paise: number; // taxable
  wages_gst_paise: number;
  wages_paid_paise: number;
  wages_due_paise: number; // earned + gst − paid
  // rent (RENTED_OUT)
  rent_taxable_paise: number;
  rent_gst_paise: number;
  rent_charged_paise: number;
  yarn_charged_paise: number;
  lessee_received_paise: number;
  lessee_due_paise: number;
  // expenses
  expenses_paise: number;
  expenses_gst_paise: number;
  /** Shop's money result for the loom: rent + yarn charged − wages − expenses (excl. stock value). */
  net_paise: number;
}

/** Wages earned for a loom's worker from attendance / sarees. Returns taxable paise. */
export function computeLoomWages(wageType: LoomWageType, ratePaise: number, presentEquivalent: number, sarees: number): number {
  if (wageType === 'DAILY') return Math.round(presentEquivalent * ratePaise);
  if (wageType === 'PIECE') return Math.round(sarees * ratePaise);
  return Math.round((ratePaise * presentEquivalent) / LOOM_MONTH_WORKING_DAYS);
}

export function computeLoomAccount(
  loom: Pick<Loom, 'id' | 'operation' | 'wage_type' | 'wage_rate_paise' | 'wage_gst_bp' | 'std_grams_per_saree' | 'allowed_wastage_bp' | 'lease'>,
  allLogs: LoomLog[],
  range?: { from?: string; to?: string }
): LoomAccount {
  const logs = allLogs.filter(l =>
    l.loom_id === loom.id && l.status === 'ACTIVE' &&
    (!range?.from || l.date >= range.from) && (!range?.to || l.date <= range.to)
  );

  // Attendance: last mark per (date, worker) wins, so re-marking a day does not double count.
  const att = new Map<string, LoomAttendance>();
  for (const l of [...logs].filter(l => l.kind === 'ATTENDANCE').sort((a, b) => a.created_at.localeCompare(b.created_at))) {
    if (l.attendance) att.set(`${l.date}|${(l.worker_name ?? '').trim().toLowerCase()}`, l.attendance);
  }
  let present = 0, half = 0, absent = 0;
  for (const v of att.values()) {
    if (v === 'PRESENT') present++;
    else if (v === 'HALF_DAY') half++;
    else absent++;
  }
  const presentEq = present + half * 0.5;

  let hours = 0, meters = 0, workSarees = 0, outSarees = 0;
  let issued = 0, returned = 0, outputG = 0, wastageG = 0, yarnValue = 0;
  let wagesPaid = 0, rentTaxable = 0, rentGst = 0, yarnCharged = 0, received = 0, expenses = 0, expensesGst = 0;
  let hasOutput = false;

  for (const l of logs) {
    switch (l.kind) {
      case 'WORK':
        hours += Number(l.hours ?? 0);
        meters += Number(l.meters ?? 0);
        workSarees += Number(l.sarees ?? 0);
        break;
      case 'YARN_ISSUE': {
        const g = Number(l.grams ?? 0);
        issued += g;
        yarnValue += Math.round((g * Number(l.rate_per_kg_paise ?? 0)) / 1000);
        if (l.charged_to_lessee) yarnCharged += Number(l.amount_paise ?? 0);
        break;
      }
      case 'YARN_RETURN':
        returned += Number(l.grams ?? 0);
        break;
      case 'OUTPUT':
        hasOutput = true;
        outSarees += Number(l.sarees ?? 0);
        outputG += Number(l.output_grams ?? 0);
        wastageG += Number(l.wastage_grams ?? 0);
        break;
      case 'WAGE_PAYMENT':
        wagesPaid += Number(l.amount_paise ?? 0);
        break;
      case 'RENT_CHARGE':
        rentTaxable += Number(l.taxable_paise ?? l.amount_paise ?? 0);
        rentGst += Number(l.cgst_paise ?? 0) + Number(l.sgst_paise ?? 0) + Number(l.igst_paise ?? 0);
        break;
      case 'RENT_RECEIPT':
        received += Number(l.amount_paise ?? 0);
        break;
      case 'EXPENSE':
        expenses += Number(l.amount_paise ?? 0);
        expensesGst += Number(l.cgst_paise ?? 0) + Number(l.sgst_paise ?? 0) + Number(l.igst_paise ?? 0);
        break;
    }
  }

  const sarees = hasOutput ? outSarees : workSarees;
  const wagesApply = !(loom.operation === 'RENTED_OUT' && loom.lease?.wages_paid_by === 'LESSEE');
  const earned = wagesApply ? computeLoomWages(loom.wage_type, loom.wage_rate_paise, presentEq, sarees) : 0;
  const wagesGst = Math.round((earned * (loom.wage_gst_bp || 0)) / 10000);
  const rentCharged = rentTaxable + rentGst;

  return {
    loom_id: loom.id,
    days_present: present,
    days_half: half,
    days_absent: absent,
    present_equivalent: presentEq,
    hours_worked: hours,
    meters_woven: meters,
    sarees_woven: sarees,
    yarn: reconcileYarn({
      issued_grams: issued,
      returned_grams: returned,
      output_grams: outputG,
      wastage_grams: wastageG,
      sarees: outSarees,
      std_grams_per_saree: loom.std_grams_per_saree,
      allowed_wastage_bp: loom.allowed_wastage_bp || LOOM_DEFAULT_ALLOWED_WASTAGE_BP
    }),
    yarn_value_issued_paise: yarnValue,
    wages_apply: wagesApply,
    wages_earned_paise: earned,
    wages_gst_paise: wagesGst,
    wages_paid_paise: wagesPaid,
    wages_due_paise: earned + wagesGst - wagesPaid,
    rent_taxable_paise: rentTaxable,
    rent_gst_paise: rentGst,
    rent_charged_paise: rentCharged,
    yarn_charged_paise: yarnCharged,
    lessee_received_paise: received,
    lessee_due_paise: rentCharged + yarnCharged - received,
    expenses_paise: expenses,
    expenses_gst_paise: expensesGst,
    net_paise: rentCharged + yarnCharged - wagesPaid - expenses
  };
}

/** Count looms by type × status (feeds the legacy own-loom register). */
export function loomStatusCounts(looms: Array<Pick<Loom, 'loom_type' | 'status'>>) {
  const c = { handloom_running: 0, handloom_idle: 0, handloom_repair: 0, powerloom_running: 0, powerloom_idle: 0, powerloom_repair: 0 };
  for (const l of looms) {
    const p = l.loom_type === 'POWERLOOM' ? 'powerloom' : 'handloom';
    const s = l.status === 'WORKING' ? 'running' : l.status === 'REPAIR' ? 'repair' : 'idle';
    (c as Record<string, number>)[`${p}_${s}`] += 1;
  }
  return c;
}

/** kg (decimal, as typed) → integer grams. */
export function kgToGrams(kg: number | string): number {
  const n = typeof kg === 'string' ? parseFloat(kg) : kg;
  return Number.isFinite(n) ? Math.round(n * 1000) : 0;
}

/** grams → "5.250 kg" */
export function formatGramsAsKg(g: number): string {
  return `${(g / 1000).toFixed(3)} kg`;
}
