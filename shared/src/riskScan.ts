// Admin fraud & risk signals across all shops. Pure: the admin portal loads the data, this decides.
import { validateGSTIN } from './gst.js';
import type { EntryIssue, IssueSeverity } from './entryChecks.js';

export interface RiskShop {
  id: string;
  name: string;
  gstin: string;
  state_code: string;
  phone?: string | null;
  email?: string | null;
  status: string;
  created_at?: string | null;
}

export interface RiskBill {
  id: string;
  kind: 'SALE' | 'PURCHASE' | 'JOB_WORK';
  bill_date: string;
  grand_total: number;
  party_gstin?: string | null;
  deleted?: boolean;
}

export interface RiskSignal extends Omit<EntryIssue, 'severity'> {
  severity: IssueSeverity;
  shop_id: string;
  other_shop_id?: string;
}

const day = (d: string) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 86400000;
const rs = (p: number) => `₹${Math.round(p / 100).toLocaleString('en-IN')}`;

export function scanShopRisks(input: {
  shops: RiskShop[];
  billsByShop: Record<string, RiskBill[]>;
  registry: Record<string, { shop_id: string }>; // GSTIN -> holder
  today: string;
}): RiskSignal[] {
  const out: RiskSignal[] = [];
  const { shops, billsByShop, registry, today } = input;
  const byGstin = new Map<string, RiskShop[]>();
  const byPhone = new Map<string, RiskShop[]>();
  const byEmail = new Map<string, RiskShop[]>();
  const shopByGstin = new Map<string, RiskShop>();

  for (const s of shops) {
    const g = (s.gstin ?? '').toUpperCase();
    const v = validateGSTIN(g);
    if (!v.valid) {
      out.push({ shop_id: s.id, code: 'SHOP_GSTIN_INVALID', severity: 'high', title: 'Shop GSTIN is not valid', detail: `${s.name}: ${g} — ${v.error ?? 'invalid'}.` });
    } else if (v.stateCode && s.state_code && v.stateCode !== s.state_code) {
      out.push({ shop_id: s.id, code: 'SHOP_STATE_MISMATCH', severity: 'medium', title: 'Shop state does not match its GSTIN', detail: `${s.name}: GSTIN state ${v.stateCode}, saved state ${s.state_code}.` });
    }
    byGstin.set(g, [...(byGstin.get(g) ?? []), s]);
    shopByGstin.set(g, s);
    const ph = (s.phone ?? '').replace(/\D/g, '').slice(-10);
    if (ph.length === 10) byPhone.set(ph, [...(byPhone.get(ph) ?? []), s]);
    const em = (s.email ?? '').trim().toLowerCase();
    if (em) byEmail.set(em, [...(byEmail.get(em) ?? []), s]);
    const holder = registry[g];
    if (v.valid && s.status === 'APPROVED' && holder && holder.shop_id !== s.id) {
      out.push({ shop_id: s.id, other_shop_id: holder.shop_id, code: 'GSTIN_HELD_BY_OTHER', severity: 'high', title: 'GSTIN registered to another shop', detail: `${s.name} uses ${g}, which is locked to a different shop.` });
    }
  }
  for (const [g, ss] of byGstin) {
    if (g && ss.length > 1) for (const s of ss) out.push({ shop_id: s.id, other_shop_id: ss.find(x => x.id !== s.id)!.id, code: 'DUPLICATE_SHOP_GSTIN', severity: 'high', title: 'Same GSTIN on more than one shop', detail: `${ss.map(x => x.name).join(', ')} all use ${g}.` });
  }
  for (const [ph, ss] of byPhone) {
    if (ss.length > 1) for (const s of ss) out.push({ shop_id: s.id, code: 'SHARED_PHONE', severity: 'medium', title: 'Phone shared with another shop', detail: `${ss.map(x => x.name).join(', ')} use phone ${ph}.` });
  }
  for (const [em, ss] of byEmail) {
    if (ss.length > 1) for (const s of ss) out.push({ shop_id: s.id, code: 'SHARED_EMAIL', severity: 'medium', title: 'Email shared with another shop', detail: `${ss.map(x => x.name).join(', ')} use ${em}.` });
  }

  for (const s of shops) {
    const bills = billsByShop[s.id] ?? [];
    if (!bills.length) continue;
    const deleted = bills.filter(b => b.deleted).length;
    if (bills.length >= 10 && deleted / bills.length > 0.2) {
      out.push({ shop_id: s.id, code: 'MANY_DELETED_BILLS', severity: 'medium', title: 'Many bills deleted', detail: `${s.name}: ${deleted} of ${bills.length} bills deleted (${Math.round((deleted * 100) / bills.length)}%).` });
    }
    // Sales spike: last 7 days vs the average week of the previous 12 weeks.
    const sales = bills.filter(b => b.kind === 'SALE' && !b.deleted);
    const t = day(today);
    const last7 = sales.filter(b => t - day(b.bill_date) >= 0 && t - day(b.bill_date) < 7).reduce((a, b) => a + b.grand_total, 0);
    const prev = sales.filter(b => t - day(b.bill_date) >= 7 && t - day(b.bill_date) < 91).reduce((a, b) => a + b.grand_total, 0) / 12;
    if (prev > 0 && last7 > prev * 5 && last7 > 1_00_000_00 /* at least ₹1 lakh */) {
      out.push({ shop_id: s.id, code: 'SALES_SPIKE', severity: 'medium', title: 'Sudden jump in sales', detail: `${s.name}: ${rs(last7)} in the last 7 days against about ${rs(prev)} a week before.` });
    }
    const invalidParty = sales.filter(b => b.party_gstin && !validateGSTIN(b.party_gstin).valid).length;
    if (invalidParty) {
      out.push({ shop_id: s.id, code: 'SALES_TO_INVALID_GSTIN', severity: 'high', title: 'Sales to invalid GSTINs', detail: `${s.name}: ${invalidParty} sale bill(s) to GSTINs that fail the check digit.` });
    }
  }

  // Circular trading: A sells to B and B sells back to A, similar value within 30 days.
  const flows = new Map<string, Array<{ date: string; amt: number }>>();
  for (const s of shops) {
    for (const b of billsByShop[s.id] ?? []) {
      if (b.kind !== 'SALE' || b.deleted || !b.party_gstin) continue;
      const buyer = shopByGstin.get(b.party_gstin.toUpperCase());
      if (!buyer || buyer.id === s.id) continue;
      const k = `${s.id}>${buyer.id}`;
      flows.set(k, [...(flows.get(k) ?? []), { date: b.bill_date, amt: b.grand_total }]);
    }
  }
  const seen = new Set<string>();
  for (const [k, ab] of flows) {
    const [a, b] = k.split('>');
    const ba = flows.get(`${b}>${a}`);
    const pair = [a, b].sort().join('|');
    if (!ba || seen.has(pair)) continue;
    for (const x of ab) {
      const y = ba.find(z => Math.abs(day(z.date) - day(x.date)) <= 30 && Math.abs(z.amt - x.amt) <= x.amt * 0.1);
      if (y) {
        seen.add(pair);
        const A = shops.find(s => s.id === a)!, B = shops.find(s => s.id === b)!;
        const detail = `${A.name} sold ${rs(x.amt)} to ${B.name} (${x.date}) and ${B.name} sold ${rs(y.amt)} back (${y.date}). Goods moving in a circle can be used to pass fake input credit.`;
        out.push({ shop_id: a, other_shop_id: b, code: 'CIRCULAR_TRADE', severity: 'high', title: 'Circular sales between two shops', detail });
        out.push({ shop_id: b, other_shop_id: a, code: 'CIRCULAR_TRADE', severity: 'high', title: 'Circular sales between two shops', detail });
        break;
      }
    }
  }
  return out;
}
