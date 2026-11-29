// Smart checks on a shop's own entries. Pure functions: the shop app runs them on its own
// data ("check these entries"), the admin Risk view runs them on every shop.
// Money is integer paise. Thresholds follow Indian GST / income-tax rules as of 2026; they are
// prompts to look again, not legal findings.
import { validateGSTIN } from './gst.js';

export type IssueSeverity = 'high' | 'medium' | 'low';

export interface CheckBill {
  id: string;
  kind: 'SALE' | 'PURCHASE' | 'JOB_WORK';
  invoice_no: number | string;
  invoice_prefix?: string | null;
  bill_date: string; // YYYY-MM-DD
  created_at?: string | null; // ISO
  party_id: string;
  party_name?: string | null;
  party_gstin?: string | null;
  party_state_code?: string | null;
  tax_mode?: 'INTRA' | 'INTER' | null;
  gst_bp: number;
  items: Array<{ name: string; qty: number; rate: number; line_total?: number; hsn_code?: string | null }>;
  subtotal: number;
  cgst: number;
  sgst: number;
  igst: number;
  grand_total: number;
  paid_total: number;
  returned_total: number;
  amount_due: number;
  deleted?: boolean;
}

export interface CheckPayment {
  id: string;
  bill_id: string;
  party_id?: string | null;
  mode: 'CASH' | 'CHEQUE' | 'NEFT' | string;
  amount: number;
  date: string;
  clearing_status?: string | null;
  cheque_date?: string | null;
}

export interface CheckParty {
  id: string;
  name: string;
  type?: string;
  gstin?: string | null;
  state_code?: string | null;
  phone?: string | null;
  deleted?: boolean;
}

export interface EntryIssue {
  code: string;
  severity: IssueSeverity;
  title: string;
  detail: string;
  bill_id?: string;
  party_id?: string;
  payment_id?: string;
  amount_paise?: number;
}

export const GST_SLABS_BP = [0, 25, 300, 500, 1200, 1800, 2800, 4000];
const CASH_269ST_PAISE = 200_000_00; // ₹2,00,000 cash from one person per day / per bill
const CASH_40A3_PAISE = 10_000_00; // ₹10,000 cash paid to one person per day
const B2CL_PAISE = 1_00_000_00; // ₹1,00,000 inter-state sale to unregistered (GSTR-1 B2CL)
const EWAY_PAISE = 50_000_00; // ₹50,000 consignment value
const BACKDATE_DAYS = 30;
const STALE_CHEQUE_DAYS = 90;

const ref = (b: CheckBill) => `${b.invoice_prefix ?? ''}${b.invoice_no}`;
const rupees = (p: number) => `₹${(p / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const kindLabel = (k: CheckBill['kind']) => (k === 'SALE' ? 'Sale' : k === 'PURCHASE' ? 'Purchase' : 'Job work');

function daysBetween(a: string, b: string): number {
  const x = Date.UTC(+a.slice(0, 4), +a.slice(5, 7) - 1, +a.slice(8, 10));
  const y = Date.UTC(+b.slice(0, 4), +b.slice(5, 7) - 1, +b.slice(8, 10));
  return Math.round((y - x) / 86400000);
}

/** Indian financial year label for a date: 2026-11-29 → "2026-27". */
export function financialYear(date: string): string {
  const y = +date.slice(0, 4);
  const start = +date.slice(5, 7) >= 4 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

export function runEntryChecks(input: {
  shop: { gstin: string; state_code: string };
  bills: CheckBill[];
  payments: CheckPayment[];
  parties: CheckParty[];
  today: string;
}): EntryIssue[] {
  const out: EntryIssue[] = [];
  const { shop, today } = input;
  const live = input.bills.filter(b => !b.deleted);
  const billById = new Map(input.bills.map(b => [b.id, b]));
  const parties = input.parties.filter(p => !p.deleted);
  const partyById = new Map(input.parties.map(p => [p.id, p]));

  // ---- parties ----
  const byGstin = new Map<string, CheckParty[]>();
  const byPhone = new Map<string, CheckParty[]>();
  for (const p of parties) {
    const g = (p.gstin ?? '').trim().toUpperCase();
    if (g) {
      const v = validateGSTIN(g);
      if (!v.valid) {
        out.push({ code: 'PARTY_GSTIN_INVALID', severity: 'medium', title: 'Party GSTIN looks wrong',
          detail: `${p.name}: ${g} — ${v.error ?? 'check digit does not match'}. Bills to this party may be rejected in GST returns.`, party_id: p.id });
      } else if (p.state_code && v.stateCode && p.state_code !== v.stateCode) {
        out.push({ code: 'PARTY_STATE_MISMATCH', severity: 'medium', title: 'Party state does not match GSTIN',
          detail: `${p.name}: GSTIN is from state ${v.stateCode} but the party is saved under ${p.state_code}. CGST/SGST vs IGST may be wrong.`, party_id: p.id });
      }
      if (g === shop.gstin.toUpperCase()) {
        out.push({ code: 'PARTY_IS_SELF', severity: 'high', title: 'Party has your own GSTIN',
          detail: `${p.name} is saved with your shop's GSTIN.`, party_id: p.id });
      }
      byGstin.set(g, [...(byGstin.get(g) ?? []), p]);
    }
    const ph = (p.phone ?? '').replace(/\D/g, '').slice(-10);
    if (ph.length === 10) byPhone.set(ph, [...(byPhone.get(ph) ?? []), p]);
  }
  for (const [g, ps] of byGstin) {
    if (ps.length > 1) out.push({ code: 'DUPLICATE_PARTY_GSTIN', severity: 'medium', title: 'Same GSTIN saved twice',
      detail: `${ps.map(p => p.name).join(', ')} share GSTIN ${g}. Their dues are split across two accounts.`, party_id: ps[0].id });
  }
  for (const [ph, ps] of byPhone) {
    if (ps.length > 1 && new Set(ps.map(p => (p.gstin ?? '').toUpperCase())).size === 1) {
      out.push({ code: 'DUPLICATE_PARTY_PHONE', severity: 'low', title: 'Same phone on two parties',
        detail: `${ps.map(p => p.name).join(', ')} share phone ${ph}. Possibly the same party added twice.`, party_id: ps[0].id });
    }
  }

  // ---- bills ----
  const purchaseKey = new Map<string, CheckBill[]>();
  for (const b of live) {
    const party = partyById.get(b.party_id);
    const pg = (b.party_gstin ?? party?.gstin ?? '').trim().toUpperCase();
    const pState = (pg && validateGSTIN(pg).stateCode) || b.party_state_code || party?.state_code || null;
    const label = `${kindLabel(b.kind)} ${ref(b)} (${b.bill_date})`;

    if (b.bill_date > today) {
      out.push({ code: 'FUTURE_DATE', severity: 'high', title: 'Bill dated in the future', detail: `${label} is dated after today.`, bill_id: b.id });
    }
    if (b.created_at) {
      const lag = daysBetween(b.bill_date, b.created_at.slice(0, 10));
      if (lag > BACKDATE_DAYS) {
        out.push({ code: 'BACKDATED', severity: 'medium', title: 'Bill entered long after its date',
          detail: `${label} was entered ${lag} days after the bill date. Backdated bills can change filed GST returns.`, bill_id: b.id });
      }
    }

    // arithmetic
    const lines = b.items.reduce((s, it) => s + (it.line_total ?? Math.round(it.qty * it.rate)), 0);
    if (lines !== b.subtotal || b.subtotal + b.cgst + b.sgst + b.igst !== b.grand_total) {
      out.push({ code: 'TOTALS_MISMATCH', severity: 'high', title: 'Bill totals do not add up',
        detail: `${label}: items ${rupees(lines)}, subtotal ${rupees(b.subtotal)}, tax ${rupees(b.cgst + b.sgst + b.igst)}, total ${rupees(b.grand_total)}.`, bill_id: b.id });
    }
    if (b.amount_due !== b.grand_total - b.paid_total - b.returned_total) {
      out.push({ code: 'DUE_MISMATCH', severity: 'high', title: 'Amount due is wrong',
        detail: `${label}: due ${rupees(b.amount_due)} should be ${rupees(b.grand_total - b.paid_total - b.returned_total)}.`, bill_id: b.id });
    } else if (b.amount_due < 0) {
      out.push({ code: 'OVERPAID', severity: 'low', title: 'Paid more than the bill',
        detail: `${label}: ${rupees(-b.amount_due)} extra. Refund it or keep it as credit.`, bill_id: b.id, amount_paise: -b.amount_due });
    }

    // GST
    if (b.kind !== 'JOB_WORK' || b.gst_bp > 0) {
      if (!GST_SLABS_BP.includes(b.gst_bp)) {
        out.push({ code: 'UNUSUAL_GST_RATE', severity: 'medium', title: 'Unusual GST rate',
          detail: `${label} uses ${b.gst_bp / 100}% GST, which is not a standard slab.`, bill_id: b.id });
      }
      const tax = b.cgst + b.sgst + b.igst;
      if (tax > 0 && pState && shop.state_code) {
        const inter = pState !== shop.state_code;
        if (inter && (b.cgst > 0 || b.sgst > 0)) {
          out.push({ code: 'WRONG_TAX_TYPE', severity: 'high', title: 'CGST + SGST on an other-state party',
            detail: `${label}: party is in state ${pState}, you are in ${shop.state_code}. This should be IGST.`, bill_id: b.id });
        } else if (!inter && b.igst > 0) {
          out.push({ code: 'WRONG_TAX_TYPE', severity: 'high', title: 'IGST on a same-state party',
            detail: `${label}: party is in your state. This should be CGST + SGST.`, bill_id: b.id });
        }
      }
    }
    if (pg && pg === shop.gstin.toUpperCase()) {
      out.push({ code: 'SELF_BILL', severity: 'high', title: 'Bill to your own GSTIN', detail: `${label} is made out to your own GSTIN.`, bill_id: b.id });
    }
    if (b.kind === 'SALE') {
      if (b.items.some(it => it.rate === 0)) {
        out.push({ code: 'ZERO_PRICE_ITEM', severity: 'low', title: 'Item sold at ₹0', detail: `${label} has an item with price 0.`, bill_id: b.id });
      }
      if (!pg && pState && pState !== shop.state_code && b.grand_total > B2CL_PAISE) {
        out.push({ code: 'B2CL', severity: 'low', title: 'Large other-state sale without GSTIN',
          detail: `${label}: ${rupees(b.grand_total)} to an unregistered buyer in another state. Report it in GSTR-1 (B2C Large).`, bill_id: b.id });
      }
    }
    if (b.kind !== 'JOB_WORK' && b.grand_total > EWAY_PAISE && pState && pState !== shop.state_code) {
      out.push({ code: 'EWAY_BILL', severity: 'low', title: 'E-way bill needed',
        detail: `${label}: goods over ₹50,000 moving between states need an e-way bill.`, bill_id: b.id });
    }
    if (b.returned_total > 0 && b.returned_total * 2 > b.grand_total) {
      out.push({ code: 'LARGE_RETURN', severity: 'low', title: 'More than half the bill returned',
        detail: `${label}: ${rupees(b.returned_total)} of ${rupees(b.grand_total)} returned.`, bill_id: b.id });
    }
    if (b.kind === 'PURCHASE') {
      const k = `${b.party_id}|${String(b.invoice_prefix ?? '').toUpperCase()}${b.invoice_no}`;
      purchaseKey.set(k, [...(purchaseKey.get(k) ?? []), b]);
    }
  }
  for (const bs of purchaseKey.values()) {
    if (bs.length > 1) {
      out.push({ code: 'DUPLICATE_PURCHASE', severity: 'high', title: 'Same purchase bill entered twice',
        detail: `Purchase ${ref(bs[0])} from ${bs[0].party_name ?? 'the same supplier'} is entered ${bs.length} times (${bs.map(b => b.bill_date).join(', ')}). Input credit would be claimed twice.`,
        bill_id: bs[1].id });
    }
  }

  // Sale invoice numbers must run in sequence within a financial year (GST invoice rule 46).
  const series = new Map<string, number[]>();
  for (const b of input.bills) {
    if (b.kind !== 'SALE') continue;
    const n = Number(b.invoice_no);
    if (!Number.isInteger(n)) continue;
    const key = `${financialYear(b.bill_date)}|${b.invoice_prefix ?? ''}`;
    series.set(key, [...(series.get(key) ?? []), n]);
  }
  for (const [key, nums] of series) {
    if (nums.length < 2) continue;
    const sorted = [...new Set(nums)].sort((a, b) => a - b);
    const missing: number[] = [];
    for (let i = 1; i < sorted.length && missing.length < 50; i++) {
      for (let n = sorted[i - 1] + 1; n < sorted[i] && missing.length < 50; n++) missing.push(n);
    }
    if (missing.length) {
      const [fy, prefix] = key.split('|');
      out.push({ code: 'INVOICE_GAP', severity: 'medium', title: 'Missing sale invoice numbers',
        detail: `FY ${fy}${prefix ? ` (${prefix})` : ''}: number${missing.length > 1 ? 's' : ''} ${missing.slice(0, 10).map(n => `${prefix}${n}`).join(', ')}${missing.length > 10 ? ` and ${missing.length - 10} more` : ''} not used. Explain or cancel them before filing GSTR-1.` });
    }
  }

  // ---- payments ----
  const cashIn = new Map<string, { total: number; ids: string[]; party: string }>();
  const cashOut = new Map<string, { total: number; ids: string[]; party: string }>();
  for (const p of input.payments) {
    const bill = billById.get(p.bill_id);
    if (p.mode === 'CASH' && bill) {
      const key = `${bill.party_id}|${p.date}`;
      const m = bill.kind === 'SALE' ? cashIn : bill.kind === 'PURCHASE' ? cashOut : null;
      if (m) {
        const cur = m.get(key) ?? { total: 0, ids: [], party: bill.party_name ?? 'party' };
        cur.total += p.amount; cur.ids.push(p.id); m.set(key, cur);
      }
      if (bill.kind === 'SALE' && p.amount >= CASH_269ST_PAISE) {
        out.push({ code: 'CASH_269ST', severity: 'high', title: 'Cash of ₹2 lakh or more',
          detail: `${rupees(p.amount)} cash on sale ${ref(bill)}. Income-tax section 269ST does not allow taking ₹2,00,000 or more in cash for one bill; the penalty equals the amount.`,
          bill_id: bill.id, payment_id: p.id, amount_paise: p.amount });
      }
    }
    if (p.mode === 'CHEQUE' && (p.clearing_status ?? 'PENDING') === 'PENDING') {
      const d = p.cheque_date || p.date;
      if (d && daysBetween(d, today) > STALE_CHEQUE_DAYS) {
        out.push({ code: 'STALE_CHEQUE', severity: 'medium', title: 'Cheque older than 3 months not cleared',
          detail: `Cheque of ${rupees(p.amount)} dated ${d} is still pending. Cheques are valid for 3 months.`, bill_id: p.bill_id, payment_id: p.id, amount_paise: p.amount });
      }
    }
  }
  for (const [k, v] of cashIn) {
    if (v.total >= CASH_269ST_PAISE && v.ids.length > 1) {
      out.push({ code: 'CASH_269ST_SPLIT', severity: 'high', title: 'Cash split to stay under ₹2 lakh',
        detail: `${v.party} paid ${rupees(v.total)} in cash on ${k.split('|')[1]} across ${v.ids.length} entries. Section 269ST counts it together.`, payment_id: v.ids[0], amount_paise: v.total });
    }
  }
  for (const [k, v] of cashOut) {
    if (v.total > CASH_40A3_PAISE) {
      out.push({ code: 'CASH_40A3', severity: 'medium', title: 'Cash paid over ₹10,000 in a day',
        detail: `${rupees(v.total)} cash paid to ${v.party} on ${k.split('|')[1]}. Under section 40A(3) this expense may not be allowed; pay by bank.`, payment_id: v.ids[0], amount_paise: v.total });
    }
  }

  const rank: Record<IssueSeverity, number> = { high: 0, medium: 1, low: 2 };
  return out.sort((a, b) => rank[a.severity] - rank[b.severity]);
}

/** One number for sorting shops in the admin Risk view. */
export function riskScore(issues: Array<Pick<EntryIssue, 'severity'>>): number {
  return issues.reduce((s, i) => s + (i.severity === 'high' ? 10 : i.severity === 'medium' ? 3 : 1), 0);
}
