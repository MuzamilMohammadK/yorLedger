// §6 Dashboard figures. Pure functions over bills / payments / returns, exact paise.
// Definitions (shown to the user under each card):
//  - Total transactions: bills + payments + returns dated in the period (counts).
//  - Pending: bills in the period with amount due > 0 — count and amount still due.
//  - Settled: bills in the period with amount due ≤ 0 — count and their value after returns.
//  - Total value: value of all bills in the period after returns.
//  - Net balance: to collect (SALE dues) − to pay (PURCHASE + JOB_WORK dues), all bills, as of today.
//  - Sales vs purchases: SALE value vs PURCHASE value in the period (after returns); job work separate.

export type DashboardPeriod =
  | 'today'
  | 'yesterday'
  | 'this_week'
  | 'this_month'
  | 'last_30_days'
  | 'this_quarter'
  | 'this_fy'
  | 'last_fy'
  | 'all_time'
  | 'custom';

export interface DashBill {
  id: string; kind: 'SALE' | 'PURCHASE' | 'JOB_WORK'; bill_date: string;
  grand_total: number; returned_total: number; paid_total: number; amount_due: number;
}
export interface DashEvent { date: string } // payment or return

export interface DashboardFigures {
  period: DashboardPeriod; from: string; to: string;
  total_transactions: number; bills_count: number; payments_count: number; returns_count: number;
  pending_count: number; pending_amount: number;
  settled_count: number; settled_amount: number;
  total_value: number;
  to_collect: number; to_pay: number; net_balance: number;
  sales: number; purchases: number; job_work: number;
}

export interface DashboardSeries {
  /** Buckets: days for month / 30 days, months otherwise. */
  buckets: { key: string; label: string; sales: number; purchases: number; job_work: number; sale_bills: number }[];
  pending_vs_settled: { pending: number; settled: number; pending_amount: number; settled_amount: number };
  by_type: { sale: number; purchase: number; job_work: number; payment: number; return: number };
}

const pad = (n: number) => String(n).padStart(2, '0');
const iso = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const istFmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' });

/**
 * Normalizes any stored date (`YYYY-MM-DD`, ISO timestamp, `DD/MM/YYYY`, `Date`,
 * or Firestore `Timestamp`-like object) into an IST calendar `YYYY-MM-DD` key.
 */
export function toIstDateKey(v: unknown): string | null {
  if (v == null) return null;
  if (typeof v === 'string') {
    const s = v.trim();
    if (!s) return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    const dmy = s.match(/^(\d{2})[\/-](\d{2})[\/-](\d{4})$/);
    if (dmy) return `${dmy[3]}-${dmy[2]}-${dmy[1]}`;
    const parsed = new Date(s);
    if (!Number.isNaN(parsed.getTime())) return istFmt.format(parsed);
    return null;
  }
  if (v instanceof Date) {
    return Number.isNaN(v.getTime()) ? null : istFmt.format(v);
  }
  if (typeof v === 'object') {
    const obj = v as { toDate?: () => Date; seconds?: number; _seconds?: number };
    if (typeof obj.toDate === 'function') {
      const d = obj.toDate();
      return d instanceof Date && !Number.isNaN(d.getTime()) ? istFmt.format(d) : null;
    }
    const secs = typeof obj.seconds === 'number' ? obj.seconds : typeof obj._seconds === 'number' ? obj._seconds : null;
    if (secs !== null) return istFmt.format(new Date(secs * 1000));
  }
  return null;
}

/**
 * Returns IST-aware inclusive start (`00:00:00+05:30`) and exclusive next-day end
 * (`00:00:00+05:30` of `toKey + 1 day`) in UTC ms alongside canonical `YYYY-MM-DD` keys.
 */
export function istRangeBounds(fromKey: string, toKey: string): {
  fromKey: string;
  toKey: string;
  startUtcMs: number;
  endExclusiveUtcMs: number;
} {
  const startUtcMs = new Date(`${fromKey}T00:00:00+05:30`).getTime();
  const nextDay = new Date(`${toKey}T00:00:00Z`);
  nextDay.setUTCDate(nextDay.getUTCDate() + 1);
  const endExclusiveUtcMs = new Date(`${iso(nextDay)}T00:00:00+05:30`).getTime();
  return { fromKey, toKey, startUtcMs, endExclusiveUtcMs };
}

/** Inclusive date range (YYYY-MM-DD, IST calendar) for a period; `today` is the IST date. */
export function periodRange(
  period: DashboardPeriod,
  today: string,
  earliest?: string,
  customFrom?: string,
  customTo?: string
): { from: string; to: string } {
  const [y, m] = today.split('-').map(Number);
  switch (period) {
    case 'today':
      return { from: today, to: today };
    case 'yesterday': {
      const d = new Date(`${today}T00:00:00Z`);
      d.setUTCDate(d.getUTCDate() - 1);
      const yest = iso(d);
      return { from: yest, to: yest };
    }
    case 'this_week': {
      const d = new Date(`${today}T00:00:00Z`);
      // Monday-start week
      const dow = (d.getUTCDay() + 6) % 7;
      d.setUTCDate(d.getUTCDate() - dow);
      return { from: iso(d), to: today };
    }
    case 'this_month':
      return { from: `${y}-${pad(m)}-01`, to: today };
    case 'last_30_days': {
      const d = new Date(`${today}T00:00:00Z`);
      d.setUTCDate(d.getUTCDate() - 29);
      return { from: iso(d), to: today };
    }
    case 'this_quarter': {
      // Indian FY quarters: Apr-Jun, Jul-Sep, Oct-Dec, Jan-Mar.
      const qStart = m >= 4 ? Math.floor((m - 4) / 3) * 3 + 4 : 1;
      return { from: `${y}-${pad(qStart)}-01`, to: today };
    }
    case 'this_fy': {
      const fy = m >= 4 ? y : y - 1;
      return { from: `${fy}-04-01`, to: today };
    }
    case 'last_fy': {
      const prevFy = (m >= 4 ? y : y - 1) - 1;
      return { from: `${prevFy}-04-01`, to: `${prevFy + 1}-03-31` };
    }
    case 'custom': {
      const f = toIstDateKey(customFrom) ?? today;
      const t = toIstDateKey(customTo) ?? today;
      return f <= t ? { from: f, to: t } : { from: t, to: f };
    }
    case 'all_time':
      return { from: earliest && earliest < today ? earliest : today, to: today };
  }
}

const netValue = (b: DashBill) => b.grand_total - b.returned_total;

export function dashboardFigures(period: DashboardPeriod, today: string, bills: DashBill[], payments: DashEvent[], returns: DashEvent[]): DashboardFigures {
  const normBills = bills.map(b => ({ ...b, bill_date: toIstDateKey(b.bill_date) ?? '' }));
  const earliest = normBills.reduce<string | undefined>((m, b) => (b.bill_date && (!m || b.bill_date < m) ? b.bill_date : m), undefined);
  const { from, to } = periodRange(period, today, earliest);
  const inP = (d: unknown) => {
    const k = toIstDateKey(d);
    return k !== null && k >= from && k <= to;
  };
  const pb = normBills.filter(b => inP(b.bill_date));
  const pending = pb.filter(b => b.amount_due > 0);
  const settled = pb.filter(b => b.amount_due <= 0);
  const payments_count = payments.filter(p => inP(p.date)).length;
  const returns_count = returns.filter(r => inP(r.date)).length;
  const to_collect = normBills.filter(b => b.kind === 'SALE' && b.amount_due > 0).reduce((s, b) => s + b.amount_due, 0);
  const to_pay = normBills.filter(b => b.kind !== 'SALE' && b.amount_due > 0).reduce((s, b) => s + b.amount_due, 0);
  const sum = (k: DashBill['kind']) => pb.filter(b => b.kind === k).reduce((s, b) => s + netValue(b), 0);
  return {
    period, from, to,
    bills_count: pb.length, payments_count, returns_count,
    total_transactions: pb.length + payments_count + returns_count,
    pending_count: pending.length, pending_amount: pending.reduce((s, b) => s + b.amount_due, 0),
    settled_count: settled.length, settled_amount: settled.reduce((s, b) => s + netValue(b), 0),
    total_value: pb.reduce((s, b) => s + netValue(b), 0),
    to_collect, to_pay, net_balance: to_collect - to_pay,
    sales: sum('SALE'), purchases: sum('PURCHASE'), job_work: sum('JOB_WORK')
  };
}

export function dashboardSeries(period: DashboardPeriod, today: string, bills: DashBill[], payments: DashEvent[], returns: DashEvent[]): DashboardSeries {
  const normBills = bills.map(b => ({ ...b, bill_date: toIstDateKey(b.bill_date) ?? '' }));
  const earliest = normBills.reduce<string | undefined>((m, b) => (b.bill_date && (!m || b.bill_date < m) ? b.bill_date : m), undefined);
  const { from, to } = periodRange(period, today, earliest);
  const daily = period === 'today' || period === 'yesterday' || period === 'this_week' || period === 'this_month' || period === 'last_30_days';
  const buckets: DashboardSeries['buckets'] = [];
  const index = new Map<string, number>();
  if (daily) {
    for (let d = new Date(`${from}T00:00:00Z`); iso(d) <= to; d.setUTCDate(d.getUTCDate() + 1)) {
      const k = iso(d);
      index.set(k, buckets.length);
      buckets.push({ key: k, label: `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`, sales: 0, purchases: 0, job_work: 0, sale_bills: 0 });
    }
  } else {
    let [y, m] = from.split('-').map(Number);
    const [ty, tm] = to.split('-').map(Number);
    while (y < ty || (y === ty && m <= tm)) {
      const k = `${y}-${pad(m)}`;
      index.set(k, buckets.length);
      buckets.push({ key: k, label: `${MONTHS[m - 1]} ${String(y).slice(2)}`, sales: 0, purchases: 0, job_work: 0, sale_bills: 0 });
      m++; if (m > 12) { m = 1; y++; }
    }
  }
  const pb = normBills.filter(b => b.bill_date >= from && b.bill_date <= to);
  for (const b of pb) {
    const i = index.get(daily ? b.bill_date : b.bill_date.slice(0, 7));
    if (i === undefined) continue;
    const v = netValue(b);
    if (b.kind === 'SALE') { buckets[i].sales += v; buckets[i].sale_bills++; }
    else if (b.kind === 'PURCHASE') buckets[i].purchases += v;
    else buckets[i].job_work += v;
  }
  const pending = pb.filter(b => b.amount_due > 0);
  const settled = pb.filter(b => b.amount_due <= 0);
  const inP = (d: string) => d >= from && d <= to;
  return {
    buckets,
    pending_vs_settled: {
      pending: pending.length, settled: settled.length,
      pending_amount: pending.reduce((s, b) => s + b.amount_due, 0), settled_amount: settled.reduce((s, b) => s + netValue(b), 0)
    },
    by_type: {
      sale: pb.filter(b => b.kind === 'SALE').length, purchase: pb.filter(b => b.kind === 'PURCHASE').length,
      job_work: pb.filter(b => b.kind === 'JOB_WORK').length,
      payment: payments.filter(p => inP(p.date)).length, return: returns.filter(r => inP(r.date)).length
    }
  };
}

export interface BusinessBillInput extends DashBill {
  invoice_no?: string;
  party_id?: string;
  party_name?: string;
  remind_on?: string | null;
  items?: Array<{ name: string; qty: number; line_total: number; hsn_code?: string | null }>;
  created_at?: string;
}

export interface BusinessPaymentInput {
  id: string;
  bill_id?: string | null;
  bill_kind?: 'SALE' | 'PURCHASE' | 'JOB_WORK';
  party_id?: string;
  party_name?: string;
  amount: number;
  mode: 'CASH' | 'CHEQUE' | 'NEFT';
  date: string;
  created_at?: string;
}

export interface BusinessReturnInput {
  id: string;
  bill_id?: string | null;
  bill_kind?: 'SALE' | 'PURCHASE' | 'JOB_WORK';
  party_id?: string;
  party_name?: string;
  amount: number;
  date: string;
  created_at?: string;
}

export interface BusinessStockInput {
  item_name: string;
  in_hand_balance: number;
  closing_balance: number;
  low_stock_threshold: number;
  is_low_stock: boolean;
  stock_value_paise: number;
}

export interface BusinessActivityRow {
  id: string;
  bill_id?: string | null;
  date: string;
  created_at: string;
  type: 'SALE' | 'PURCHASE' | 'JOB_WORK' | 'PAYMENT_IN' | 'PAYMENT_OUT' | 'RETURN';
  ref_no: string;
  party_name: string;
  amount_paise: number;
  status: 'SETTLED' | 'PENDING' | 'PARTIAL' | 'RECORDED';
  route: string;
}

export interface BusinessAlertRow {
  id: string;
  severity: 'high' | 'medium' | 'low';
  category: 'CUSTOMER_OVERDUE' | 'SUPPLIER_DUE' | 'LOW_STOCK' | 'OUT_OF_STOCK' | 'PENDING_JOB_WORK' | 'RECENT_RETURN';
  title: string;
  detail: string;
  route: string;
}

export interface BusinessDashboardData {
  figures: DashboardFigures;
  series: DashboardSeries;
  kpis: {
    total_bills: number;
    sales_bills: number;
    purchase_bills: number;
    job_work_bills: number;
    returns_count: number;
    gross_sales: number;
    sales_returns: number;
    net_sales: number;
    sales_collections: number;
    cash_collections: number;
    bank_collections: number;
    cheque_collections: number;
    customer_outstanding: number;
    customer_pending_count: number;
    customer_overdue: number;
    gross_purchases: number;
    purchase_returns: number;
    net_purchases: number;
    supplier_outstanding: number;
    supplier_pending_count: number;
    supplier_overdue: number;
  };
  performance: {
    gross_sales: number;
    sales_returns: number;
    net_sales: number;
    sales_collections: number;
    purchase_value: number;
    purchase_payments: number;
    customer_outstanding: number;
    supplier_outstanding: number;
    job_work_value: number;
    job_work_received: number;
    job_work_paid: number;
  };
  top_sarees: Array<{
    name: string;
    qty_sold: number;
    sales_value_paise: number;
    available_stock: number | null;
  }>;
  highest_sales_bills: Array<{
    id: string;
    invoice_no: string;
    party_name: string;
    bill_date: string;
    net_value_paise: number;
    amount_due: number;
  }>;
  inventory: {
    total_products: number;
    total_available_stock: number;
    total_stock_valuation: number;
    low_stock_count: number;
    out_of_stock_count: number;
    low_stock_items: BusinessStockInput[];
    out_of_stock_items: BusinessStockInput[];
    fast_moving: Array<{ name: string; qty_sold: number; available_stock: number | null }>;
    slow_moving: BusinessStockInput[];
  };
  cash_bank: {
    cash_inflow: number;
    cash_outflow: number;
    net_cash: number;
    bank_inflow: number;
    bank_outflow: number;
    net_bank: number;
    cheque_inflow: number;
    cheque_outflow: number;
    net_cheque: number;
    total_received: number;
    total_paid: number;
  };
  job_work: {
    total_orders: number;
    total_value: number;
    amount_received: number;
    amount_paid: number;
    remaining_amount: number;
    pending_orders: number;
    completed_orders: number;
    recent_orders: Array<{
      id: string;
      invoice_no: string;
      party_name: string;
      bill_date: string;
      grand_total: number;
      paid_total: number;
      amount_due: number;
    }>;
  };
  alerts: BusinessAlertRow[];
  activity: BusinessActivityRow[];
}

export function computeBusinessDashboard(input: {
  period: DashboardPeriod;
  today: string;
  customFrom?: string;
  customTo?: string;
  bills: BusinessBillInput[];
  payments: BusinessPaymentInput[];
  returns: BusinessReturnInput[];
  stock: BusinessStockInput[];
}): BusinessDashboardData {
  const { period, today, customFrom, customTo, stock } = input;
  const normBills = input.bills.map(b => ({ ...b, bill_date: toIstDateKey(b.bill_date) ?? '' }));
  const normPays = input.payments.map(p => ({ ...p, date: toIstDateKey(p.date) ?? '' }));
  const normRets = input.returns.map(r => ({ ...r, date: toIstDateKey(r.date) ?? '' }));

  const earliest = normBills.reduce<string | undefined>((m, b) => (b.bill_date && (!m || b.bill_date < m) ? b.bill_date : m), undefined);
  const { from, to } = periodRange(period, today, earliest, customFrom, customTo);
  const inP = (d: string) => d !== '' && d >= from && d <= to;

  // Compute figures & series with normalized ranges
  const pb = normBills.filter(b => inP(b.bill_date));
  const pp = normPays.filter(p => inP(p.date));
  const pr = normRets.filter(r => inP(r.date));

  const figuresBase = dashboardFigures(period === 'custom' || period === 'today' || period === 'yesterday' || period === 'this_week' || period === 'last_fy' ? 'all_time' : period, today, normBills, normPays, normRets);
  const pendingBills = pb.filter(b => b.amount_due > 0);
  const settledBills = pb.filter(b => b.amount_due <= 0);
  const figures: DashboardFigures = {
    ...figuresBase,
    period,
    from,
    to,
    bills_count: pb.length,
    payments_count: pp.length,
    returns_count: pr.length,
    total_transactions: pb.length + pp.length + pr.length,
    pending_count: pendingBills.length,
    pending_amount: pendingBills.reduce((s, b) => s + b.amount_due, 0),
    settled_count: settledBills.length,
    settled_amount: settledBills.reduce((s, b) => s + netValue(b), 0),
    total_value: pb.reduce((s, b) => s + netValue(b), 0),
    sales: pb.filter(b => b.kind === 'SALE').reduce((s, b) => s + netValue(b), 0),
    purchases: pb.filter(b => b.kind === 'PURCHASE').reduce((s, b) => s + netValue(b), 0),
    job_work: pb.filter(b => b.kind === 'JOB_WORK').reduce((s, b) => s + netValue(b), 0)
  };

  // Series buckets for the resolved from..to range
  const daily = period === 'today' || period === 'yesterday' || period === 'this_week' || period === 'this_month' || period === 'last_30_days';
  const buckets: DashboardSeries['buckets'] = [];
  const bIndex = new Map<string, number>();
  if (daily) {
    for (let d = new Date(`${from}T00:00:00Z`); iso(d) <= to; d.setUTCDate(d.getUTCDate() + 1)) {
      const k = iso(d);
      bIndex.set(k, buckets.length);
      buckets.push({ key: k, label: `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`, sales: 0, purchases: 0, job_work: 0, sale_bills: 0 });
    }
  } else {
    let [y, m] = from.split('-').map(Number);
    const [ty, tm] = to.split('-').map(Number);
    while (y < ty || (y === ty && m <= tm)) {
      const k = `${y}-${pad(m)}`;
      bIndex.set(k, buckets.length);
      buckets.push({ key: k, label: `${MONTHS[m - 1]} ${String(y).slice(2)}`, sales: 0, purchases: 0, job_work: 0, sale_bills: 0 });
      m++; if (m > 12) { m = 1; y++; }
    }
  }
  for (const b of pb) {
    const idx = bIndex.get(daily ? b.bill_date : b.bill_date.slice(0, 7));
    if (idx === undefined) continue;
    const v = netValue(b);
    if (b.kind === 'SALE') { buckets[idx].sales += v; buckets[idx].sale_bills++; }
    else if (b.kind === 'PURCHASE') buckets[idx].purchases += v;
    else buckets[idx].job_work += v;
  }
  const series: DashboardSeries = {
    buckets,
    pending_vs_settled: {
      pending: pendingBills.length,
      settled: settledBills.length,
      pending_amount: figures.pending_amount,
      settled_amount: figures.settled_amount
    },
    by_type: {
      sale: pb.filter(b => b.kind === 'SALE').length,
      purchase: pb.filter(b => b.kind === 'PURCHASE').length,
      job_work: pb.filter(b => b.kind === 'JOB_WORK').length,
      payment: pp.length,
      return: pr.length
    }
  };

  // Period KPIs
  const saleBillsP = pb.filter(b => b.kind === 'SALE');
  const purchaseBillsP = pb.filter(b => b.kind === 'PURCHASE');
  const jobWorkBillsP = pb.filter(b => b.kind === 'JOB_WORK');

  const gross_sales = saleBillsP.reduce((s, b) => s + b.grand_total, 0);
  const sales_returns = pr.filter(r => r.bill_kind === 'SALE').reduce((s, r) => s + r.amount, 0)
    || saleBillsP.reduce((s, b) => s + b.returned_total, 0);
  const net_sales = saleBillsP.reduce((s, b) => s + netValue(b), 0);

  const gross_purchases = purchaseBillsP.reduce((s, b) => s + b.grand_total, 0);
  const purchase_returns = pr.filter(r => r.bill_kind === 'PURCHASE').reduce((s, r) => s + r.amount, 0)
    || purchaseBillsP.reduce((s, b) => s + b.returned_total, 0);
  const net_purchases = purchaseBillsP.reduce((s, b) => s + netValue(b), 0);

  // Payments split by direction: SALE = incoming collection, PURCHASE/JOB_WORK = outgoing (or job work incoming if party_type)
  const billKindById = new Map(normBills.map(b => [b.id, b.kind]));
  const kindOfPay = (p: BusinessPaymentInput) => p.bill_kind ?? (p.bill_id ? billKindById.get(p.bill_id) : undefined) ?? 'SALE';

  const salePaysP = pp.filter(p => kindOfPay(p) === 'SALE');
  const purchasePaysP = pp.filter(p => kindOfPay(p) === 'PURCHASE');
  const jobPaysP = pp.filter(p => kindOfPay(p) === 'JOB_WORK');

  const sumPayMode = (list: BusinessPaymentInput[], mode: BusinessPaymentInput['mode']) =>
    list.filter(p => p.mode === mode).reduce((s, p) => s + p.amount, 0);

  const cash_collections = sumPayMode(salePaysP, 'CASH');
  const bank_collections = sumPayMode(salePaysP, 'NEFT');
  const cheque_collections = sumPayMode(salePaysP, 'CHEQUE');
  const sales_collections = cash_collections + bank_collections + cheque_collections;
  const purchase_payments = purchasePaysP.reduce((s, p) => s + p.amount, 0);

  // Outstanding balances as of current position (all live bills)
  const custDueBills = normBills.filter(b => b.kind === 'SALE' && b.amount_due > 0);
  const supDueBills = normBills.filter(b => b.kind === 'PURCHASE' && b.amount_due > 0);
  const customer_outstanding = custDueBills.reduce((s, b) => s + b.amount_due, 0);
  const customer_pending_count = new Set(custDueBills.map(b => b.party_id || b.party_name || b.id)).size;
  const customer_overdue = custDueBills
    .filter(b => {
      const rem = toIstDateKey(b.remind_on);
      return !!rem && rem < today;
    })
    .reduce((s, b) => s + b.amount_due, 0);

  const supplier_outstanding = supDueBills.reduce((s, b) => s + b.amount_due, 0);
  const supplier_pending_count = new Set(supDueBills.map(b => b.party_id || b.party_name || b.id)).size;
  const supplier_overdue = supDueBills
    .filter(b => {
      const rem = toIstDateKey(b.remind_on);
      return !!rem && rem < today;
    })
    .reduce((s, b) => s + b.amount_due, 0);

  // Cash & Bank directional flows in period
  const inflowPaysP = pp.filter(p => kindOfPay(p) === 'SALE');
  const outflowPaysP = pp.filter(p => kindOfPay(p) !== 'SALE');
  const cash_inflow = sumPayMode(inflowPaysP, 'CASH');
  const cash_outflow = sumPayMode(outflowPaysP, 'CASH');
  const bank_inflow = sumPayMode(inflowPaysP, 'NEFT');
  const bank_outflow = sumPayMode(outflowPaysP, 'NEFT');
  const cheque_inflow = sumPayMode(inflowPaysP, 'CHEQUE');
  const cheque_outflow = sumPayMode(outflowPaysP, 'CHEQUE');

  // Job Work analytics (period orders + status)
  const job_work_value = jobWorkBillsP.reduce((s, b) => s + netValue(b), 0);
  const job_work_paid = jobPaysP.reduce((s, p) => s + p.amount, 0);
  const job_work_remaining = jobWorkBillsP.reduce((s, b) => s + Math.max(0, b.amount_due), 0);

  // Top Selling Sarees (SALE bills only; Job Work excluded)
  const stockByName = new Map(stock.map(s => [s.item_name.trim().toLowerCase(), s]));
  const sareeMap = new Map<string, { name: string; qty_sold: number; sales_value_paise: number }>();
  for (const b of saleBillsP) {
    for (const it of b.items ?? []) {
      const name = it.name.trim();
      if (!name) continue;
      const key = name.toLowerCase();
      const cur = sareeMap.get(key) ?? { name, qty_sold: 0, sales_value_paise: 0 };
      cur.qty_sold += Number(it.qty ?? 0);
      cur.sales_value_paise += Number(it.line_total ?? 0);
      sareeMap.set(key, cur);
    }
  }
  const top_sarees = [...sareeMap.values()]
    .sort((a, b) => b.sales_value_paise - a.sales_value_paise || b.qty_sold - a.qty_sold)
    .slice(0, 8)
    .map(r => ({
      ...r,
      available_stock: stockByName.get(r.name.toLowerCase())?.in_hand_balance ?? null
    }));

  const highest_sales_bills = [...saleBillsP]
    .sort((a, b) => netValue(b) - netValue(a))
    .slice(0, 5)
    .map(b => ({
      id: b.id,
      invoice_no: String(b.invoice_no ?? '—'),
      party_name: b.party_name ?? 'Customer',
      bill_date: b.bill_date,
      net_value_paise: netValue(b),
      amount_due: b.amount_due
    }));

  // Saree Inventory analytics (cost valuation from StockItemSummary)
  const low_stock_items = stock.filter(s => s.is_low_stock && s.in_hand_balance > 0);
  const out_of_stock_items = stock.filter(s => s.in_hand_balance <= 0);
  const fast_moving = [...sareeMap.values()]
    .sort((a, b) => b.qty_sold - a.qty_sold)
    .slice(0, 5)
    .map(r => ({
      name: r.name,
      qty_sold: r.qty_sold,
      available_stock: stockByName.get(r.name.toLowerCase())?.in_hand_balance ?? null
    }));
  const slow_moving = stock.filter(s => !sareeMap.has(s.item_name.trim().toLowerCase()) && s.in_hand_balance > 0).slice(0, 5);

  // Deduplicated Business Alerts
  const alerts: BusinessAlertRow[] = [];
  const seenAlert = new Set<string>();
  const pushAlert = (a: BusinessAlertRow) => {
    if (seenAlert.has(a.id)) return;
    seenAlert.add(a.id);
    alerts.push(a);
  };
  for (const b of custDueBills) {
    const rem = toIstDateKey(b.remind_on);
    if (rem && rem < today) {
      pushAlert({
        id: `cust-overdue-${b.id}`,
        severity: 'high',
        category: 'CUSTOMER_OVERDUE',
        title: `Overdue receivable: ${b.party_name ?? 'Customer'}`,
        detail: `Invoice #${b.invoice_no ?? b.id} · Due ${rem}`,
        route: `/history?bill=${b.id}`
      });
    }
  }
  for (const b of supDueBills) {
    const rem = toIstDateKey(b.remind_on);
    if (rem && rem < today) {
      pushAlert({
        id: `sup-overdue-${b.id}`,
        severity: 'high',
        category: 'SUPPLIER_DUE',
        title: `Supplier payment due: ${b.party_name ?? 'Supplier'}`,
        detail: `Bill #${b.invoice_no ?? b.id} · Due ${rem}`,
        route: `/history?bill=${b.id}`
      });
    }
  }
  for (const s of out_of_stock_items.slice(0, 5)) {
    pushAlert({
      id: `out-${s.item_name.toLowerCase()}`,
      severity: 'high',
      category: 'OUT_OF_STOCK',
      title: `Out of stock: ${s.item_name}`,
      detail: `In hand: ${s.in_hand_balance}`,
      route: '/stock?tab=tally'
    });
  }
  for (const s of low_stock_items.slice(0, 5)) {
    pushAlert({
      id: `low-${s.item_name.toLowerCase()}`,
      severity: 'medium',
      category: 'LOW_STOCK',
      title: `Low stock: ${s.item_name}`,
      detail: `${s.in_hand_balance} left (threshold ${s.low_stock_threshold})`,
      route: '/stock?tab=tally'
    });
  }
  for (const b of normBills.filter(x => x.kind === 'JOB_WORK' && x.amount_due > 0).slice(0, 4)) {
    pushAlert({
      id: `jw-${b.id}`,
      severity: 'low',
      category: 'PENDING_JOB_WORK',
      title: `Pending Job Work #${b.invoice_no ?? b.id}`,
      detail: b.party_name ?? 'Job Work',
      route: `/history?bill=${b.id}`
    });
  }
  for (const r of pr.filter(x => x.bill_kind === 'SALE').slice(0, 4)) {
    pushAlert({
      id: `ret-${r.id}`,
      severity: 'medium',
      category: 'RECENT_RETURN',
      title: `Sales return recorded (${r.party_name ?? 'Customer'})`,
      detail: r.date,
      route: r.bill_id ? `/history?bill=${r.bill_id}` : '/history'
    });
  }

  // Unified Recent Business Activity
  const activity: BusinessActivityRow[] = [
    ...pb.map(b => ({
      id: `bill-${b.id}`,
      bill_id: b.id,
      date: b.bill_date,
      created_at: b.created_at ?? b.bill_date,
      type: b.kind as BusinessActivityRow['type'],
      ref_no: `#${b.invoice_no ?? '—'}`,
      party_name: b.party_name ?? 'Party',
      amount_paise: netValue(b),
      status: (b.amount_due <= 0 ? 'SETTLED' : b.paid_total > 0 || b.returned_total > 0 ? 'PARTIAL' : 'PENDING') as BusinessActivityRow['status'],
      route: `/history?bill=${b.id}`
    })),
    ...pp.map(p => ({
      id: `pay-${p.id}`,
      bill_id: p.bill_id ?? null,
      date: p.date,
      created_at: p.created_at ?? p.date,
      type: (kindOfPay(p) === 'SALE' ? 'PAYMENT_IN' : 'PAYMENT_OUT') as BusinessActivityRow['type'],
      ref_no: p.mode,
      party_name: p.party_name ?? 'Party',
      amount_paise: p.amount,
      status: 'RECORDED' as const,
      route: p.bill_id ? `/history?bill=${p.bill_id}` : '/dues'
    })),
    ...pr.map(r => ({
      id: `ret-${r.id}`,
      bill_id: r.bill_id ?? null,
      date: r.date,
      created_at: r.created_at ?? r.date,
      type: 'RETURN' as const,
      ref_no: 'RET',
      party_name: r.party_name ?? 'Party',
      amount_paise: r.amount,
      status: 'RECORDED' as const,
      route: r.bill_id ? `/history?bill=${r.bill_id}` : '/history'
    }))
  ].sort((a, b) => b.date.localeCompare(a.date) || b.created_at.localeCompare(a.created_at));

  return {
    figures,
    series,
    kpis: {
      total_bills: pb.length,
      sales_bills: saleBillsP.length,
      purchase_bills: purchaseBillsP.length,
      job_work_bills: jobWorkBillsP.length,
      returns_count: pr.length,
      gross_sales,
      sales_returns,
      net_sales,
      sales_collections,
      cash_collections,
      bank_collections,
      cheque_collections,
      customer_outstanding,
      customer_pending_count,
      customer_overdue,
      gross_purchases,
      purchase_returns,
      net_purchases,
      supplier_outstanding,
      supplier_pending_count,
      supplier_overdue
    },
    performance: {
      gross_sales,
      sales_returns,
      net_sales,
      sales_collections,
      purchase_value: net_purchases,
      purchase_payments,
      customer_outstanding,
      supplier_outstanding,
      job_work_value,
      job_work_received: 0,
      job_work_paid
    },
    top_sarees,
    highest_sales_bills,
    inventory: {
      total_products: stock.length,
      total_available_stock: stock.reduce((s, x) => s + x.in_hand_balance, 0),
      total_stock_valuation: stock.reduce((s, x) => s + x.stock_value_paise, 0),
      low_stock_count: low_stock_items.length,
      out_of_stock_count: out_of_stock_items.length,
      low_stock_items,
      out_of_stock_items,
      fast_moving,
      slow_moving
    },
    cash_bank: {
      cash_inflow,
      cash_outflow,
      net_cash: cash_inflow - cash_outflow,
      bank_inflow,
      bank_outflow,
      net_bank: bank_inflow - bank_outflow,
      cheque_inflow,
      cheque_outflow,
      net_cheque: cheque_inflow - cheque_outflow,
      total_received: cash_inflow + bank_inflow + cheque_inflow,
      total_paid: cash_outflow + bank_outflow + cheque_outflow
    },
    job_work: {
      total_orders: jobWorkBillsP.length,
      total_value: job_work_value,
      amount_received: 0,
      amount_paid: job_work_paid,
      remaining_amount: job_work_remaining,
      pending_orders: jobWorkBillsP.filter(b => b.amount_due > 0).length,
      completed_orders: jobWorkBillsP.filter(b => b.amount_due <= 0).length,
      recent_orders: [...jobWorkBillsP]
        .sort((a, b) => b.bill_date.localeCompare(a.bill_date))
        .slice(0, 6)
        .map(b => ({
          id: b.id,
          invoice_no: String(b.invoice_no ?? '—'),
          party_name: b.party_name ?? 'Customer',
          bill_date: b.bill_date,
          grand_total: b.grand_total,
          paid_total: b.paid_total,
          amount_due: b.amount_due
        }))
    },
    alerts,
    activity
  };
}
