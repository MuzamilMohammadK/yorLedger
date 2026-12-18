#!/usr/bin/env node
/**
 * Read-only diagnostic script to inspect raw Firestore bill/payment/return date fields.
 *
 * Usage:
 *   GOOGLE_APPLICATION_CREDENTIALS=./service-account.json node scripts/dump-bills-dates.mjs <shopId>
 *   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 node scripts/dump-bills-dates.mjs <shopId>
 */
import { initializeApp, applicationDefault } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';

const shopId = process.argv[2];
const useEmulator = Boolean(process.env.FIRESTORE_EMULATOR_HOST);
initializeApp(useEmulator ? { projectId: process.env.GCLOUD_PROJECT || 'demo-yorledger' } : { credential: applicationDefault() });
const db = getFirestore();

function describeDate(v) {
  if (v == null) return { type: String(v), value: v };
  if (v instanceof Timestamp) return { type: 'Timestamp', value: v.toDate().toISOString() };
  if (typeof v === 'object' && typeof v.toDate === 'function') return { type: 'TimestampLike', value: v.toDate().toISOString() };
  return { type: typeof v, value: v };
}

async function inspectShop(id) {
  const cols = ['parties', 'bills', 'payments', 'returns', 'stockMovements'];
  const counts = {};
  for (const c of cols) {
    const snap = await db.collection(`shops/${id}/${c}`).get();
    counts[c] = snap.size;
  }
  console.log(`\n=== Shop ${id} collection counts ===`);
  console.table(counts);

  const billsSnap = await db.collection(`shops/${id}/bills`).get();
  const rows = billsSnap.docs.map(d => ({ id: d.id, ...d.data() }));
  const recent = rows
    .sort((a, b) => String(describeDate(b.created_at).value ?? '').localeCompare(String(describeDate(a.created_at).value ?? '')))
    .slice(0, 5)
    .map(b => ({
      id: b.id,
      kind: b.kind,
      deleted_at: b.deleted_at ? describeDate(b.deleted_at).value : null,
      bill_date: describeDate(b.bill_date),
      created_at: describeDate(b.created_at),
      grand_total: b.grand_total,
      amount_due: b.amount_due
    }));
  console.log('5 most recent bills (raw date fields):');
  console.log(JSON.stringify(recent, null, 2));

  const byMonth = {};
  for (const b of rows) {
    if (b.deleted_at) continue;
    const raw = describeDate(b.bill_date).value;
    const month = typeof raw === 'string' ? raw.slice(0, 7) : 'unknown';
    byMonth[month] = (byMonth[month] || 0) + 1;
  }
  console.log('Live bills by bill_date prefix:', byMonth);
}

async function main() {
  if (shopId) {
    await inspectShop(shopId);
    return;
  }
  const shops = await db.collection('shops').limit(5).get();
  if (shops.empty) {
    console.log('No shops found.');
    return;
  }
  for (const s of shops.docs) await inspectShop(s.id);
}

main().catch(e => { console.error(e); process.exit(1); });
