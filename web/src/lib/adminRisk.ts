// Loads every shop's records for the admin Risk & fraud view (admins have read access in rules),
// then runs the same entry checks the shops see plus the cross-shop signals.
import { collection, getDocs } from 'firebase/firestore';
import {
  runEntryChecks, scanShopRisks, riskScore, CheckBill, CheckPayment, CheckParty, EntryIssue, RiskShop, RiskSignal, IssueSeverity
} from '@yorbalance/shared';
import { db } from './firebase';
import { todayIST, toIso } from './data/util';

export interface ShopRiskRow {
  shop: RiskShop & { owner_name: string };
  issues: Array<(EntryIssue | RiskSignal) & { source: 'entries' | 'network' }>;
  score: number;
  counts: Record<IssueSeverity, number>;
  bills: number;
  sales_paise: number;
  purchases_paise: number;
  gst_collected_paise: number;
  cash_received_paise: number;
  last_bill_date: string | null;
}

export async function scanAllShops(onProgress?: (done: number, total: number) => void): Promise<{ rows: ShopRiskRow[]; reads: number }> {
  const today = todayIST();
  const [shopsSnap, regSnap] = await Promise.all([getDocs(collection(db, 'shops')), getDocs(collection(db, 'gstinRegistry'))]);
  let reads = shopsSnap.size + regSnap.size;
  const registry: Record<string, { shop_id: string }> = {};
  regSnap.docs.forEach(d => { registry[d.id] = { shop_id: String(d.data().shop_id ?? '') }; });

  const shops = shopsSnap.docs.map(d => {
    const x = d.data();
    return {
      id: d.id, name: String(x.name ?? ''), owner_name: String(x.owner_name ?? ''), gstin: String(x.gstin ?? ''),
      state_code: String(x.state_code ?? ''), phone: x.phone ?? null, email: x.email ?? null, status: String(x.status ?? ''),
      created_at: toIso(x.created_at)
    };
  });

  const billsByShop: Record<string, CheckBill[]> = {};
  const entryIssues: Record<string, EntryIssue[]> = {};
  const stats: Record<string, Omit<ShopRiskRow, 'shop' | 'issues' | 'score' | 'counts'>> = {};
  let done = 0;
  for (const s of shops) {
    if (s.status !== 'APPROVED' && s.status !== 'SUSPENDED') { onProgress?.(++done, shops.length); continue; }
    const [bs, ps, prs] = await Promise.all([
      getDocs(collection(db, 'shops', s.id, 'bills')),
      getDocs(collection(db, 'shops', s.id, 'payments')),
      getDocs(collection(db, 'shops', s.id, 'parties'))
    ]);
    reads += bs.size + ps.size + prs.size;
    const parties: CheckParty[] = prs.docs.map(d => ({
      id: d.id, name: String(d.data().name ?? ''), type: d.data().type, gstin: d.data().gstin ?? null,
      state_code: d.data().state_code ?? null, phone: d.data().phone ?? null, deleted: Boolean(d.data().deleted_at)
    }));
    const pById = new Map(parties.map(p => [p.id, p]));
    const bills: CheckBill[] = bs.docs.map(d => {
      const b = d.data();
      const p = pById.get(b.party_id);
      return {
        id: d.id, kind: b.kind, invoice_no: b.invoice_no, invoice_prefix: b.invoice_prefix ?? null, bill_date: String(b.bill_date ?? ''),
        created_at: toIso(b.created_at), party_id: b.party_id, party_name: p?.name ?? b.party_name ?? null,
        party_gstin: p?.gstin ?? null, party_state_code: p?.state_code ?? null, tax_mode: b.tax_mode ?? null,
        gst_bp: Number(b.gst_bp ?? 0), items: b.items ?? [], subtotal: Number(b.subtotal ?? 0), cgst: Number(b.cgst ?? 0),
        sgst: Number(b.sgst ?? 0), igst: Number(b.igst ?? 0), grand_total: Number(b.grand_total ?? 0),
        paid_total: Number(b.paid_total ?? 0), returned_total: Number(b.returned_total ?? 0), amount_due: Number(b.amount_due ?? 0),
        deleted: Boolean(b.deleted_at)
      };
    });
    const payments: CheckPayment[] = ps.docs.map(d => {
      const p = d.data();
      return {
        id: d.id, bill_id: p.bill_id, party_id: p.party_id ?? null, mode: p.mode, amount: Number(p.amount ?? 0),
        date: String(p.payment_date ?? p.paid_on ?? p.txn_date ?? p.cheque_date ?? ''), clearing_status: p.clearing_status ?? null,
        cheque_date: p.cheque_date ?? null
      };
    });
    billsByShop[s.id] = bills;
    entryIssues[s.id] = runEntryChecks({ shop: { gstin: s.gstin, state_code: s.state_code }, bills, payments, parties, today });
    const live = bills.filter(b => !b.deleted);
    stats[s.id] = {
      bills: live.length,
      sales_paise: live.filter(b => b.kind === 'SALE').reduce((a, b) => a + b.grand_total, 0),
      purchases_paise: live.filter(b => b.kind === 'PURCHASE').reduce((a, b) => a + b.grand_total, 0),
      gst_collected_paise: live.filter(b => b.kind === 'SALE').reduce((a, b) => a + b.cgst + b.sgst + b.igst, 0),
      cash_received_paise: payments.filter(p => p.mode === 'CASH' && live.find(b => b.id === p.bill_id)?.kind === 'SALE').reduce((a, p) => a + p.amount, 0),
      last_bill_date: live.map(b => b.bill_date).sort().pop() ?? null
    };
    onProgress?.(++done, shops.length);
  }

  const network = scanShopRisks({ shops, billsByShop, registry, today });
  const rows: ShopRiskRow[] = shops.map(s => {
    const issues = [
      ...network.filter(n => n.shop_id === s.id).map(n => ({ ...n, source: 'network' as const })),
      ...(entryIssues[s.id] ?? []).map(i => ({ ...i, source: 'entries' as const }))
    ];
    const counts = { high: 0, medium: 0, low: 0 } as Record<IssueSeverity, number>;
    issues.forEach(i => counts[i.severity]++);
    return {
      shop: s, issues, score: riskScore(issues), counts,
      ...(stats[s.id] ?? { bills: 0, sales_paise: 0, purchases_paise: 0, gst_collected_paise: 0, cash_received_paise: 0, last_bill_date: null })
    };
  }).sort((a, b) => b.score - a.score);
  return { rows, reads };
}
