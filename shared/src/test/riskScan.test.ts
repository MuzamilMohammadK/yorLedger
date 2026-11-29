import { test } from 'node:test';
import assert from 'node:assert';
import { scanShopRisks, RiskShop, RiskBill } from '../riskScan.js';

const GA = '37AAACH7409R1Z0', GB = '33AABCK1234M1ZR';
const shopA: RiskShop = { id: 'A', name: 'Shop A', gstin: GA, state_code: '37', phone: '9848022338', email: 'a@x.in', status: 'APPROVED' };
const shopB: RiskShop = { id: 'B', name: 'Shop B', gstin: GB, state_code: '33', phone: '9000000001', email: 'b@x.in', status: 'APPROVED' };
const codesFor = (id: string, sig: ReturnType<typeof scanShopRisks>) => sig.filter(s => s.shop_id === id).map(s => s.code);

test('clean shops have no signals', () => {
  assert.deepStrictEqual(scanShopRisks({ shops: [shopA, shopB], billsByShop: {}, registry: { [GA]: { shop_id: 'A' }, [GB]: { shop_id: 'B' } }, today: '2026-11-29' }), []);
});

test('duplicate GSTIN, shared phone/email, lock held by another shop, state mismatch', () => {
  const dup: RiskShop = { ...shopB, id: 'C', name: 'Shop C', gstin: GA, state_code: '33', phone: shopA.phone, email: 'A@X.IN' };
  const sig = scanShopRisks({ shops: [shopA, dup], billsByShop: {}, registry: { [GA]: { shop_id: 'A' } }, today: '2026-11-29' });
  const c = codesFor('C', sig);
  for (const code of ['DUPLICATE_SHOP_GSTIN', 'SHARED_PHONE', 'SHARED_EMAIL', 'GSTIN_HELD_BY_OTHER', 'SHOP_STATE_MISMATCH']) assert.ok(c.includes(code), code);
  assert.ok(!codesFor('A', sig).includes('GSTIN_HELD_BY_OTHER'));
});

test('circular trading between two registered shops is flagged once per shop', () => {
  const billsByShop: Record<string, RiskBill[]> = {
    A: [{ id: 'a1', kind: 'SALE', bill_date: '2026-11-01', grand_total: 50000000, party_gstin: GB }],
    B: [{ id: 'b1', kind: 'SALE', bill_date: '2026-11-15', grand_total: 52000000, party_gstin: GA }]
  };
  const sig = scanShopRisks({ shops: [shopA, shopB], billsByShop, registry: {}, today: '2026-11-29' });
  assert.deepStrictEqual(codesFor('A', sig), ['CIRCULAR_TRADE']);
  assert.deepStrictEqual(codesFor('B', sig), ['CIRCULAR_TRADE']);
  billsByShop.B[0].grand_total = 10000000; // very different value: not circular
  assert.deepStrictEqual(scanShopRisks({ shops: [shopA, shopB], billsByShop, registry: {}, today: '2026-11-29' }), []);
});

test('deleted bills ratio, sales spike, sales to invalid GSTIN', () => {
  const bills: RiskBill[] = [];
  for (let i = 0; i < 10; i++) bills.push({ id: `d${i}`, kind: 'SALE', bill_date: '2026-09-10', grand_total: 100000, deleted: i < 3 });
  for (let w = 1; w <= 12; w++) bills.push({ id: `w${w}`, kind: 'SALE', bill_date: new Date(Date.UTC(2026, 10, 29 - 7 * w - 1)).toISOString().slice(0, 10), grand_total: 2000000 });
  bills.push({ id: 'big', kind: 'SALE', bill_date: '2026-11-27', grand_total: 50000000 });
  bills.push({ id: 'bad', kind: 'SALE', bill_date: '2026-11-20', grand_total: 1000, party_gstin: '37AAACH7409R1Z1' });
  const c = codesFor('A', scanShopRisks({ shops: [shopA], billsByShop: { A: bills }, registry: {}, today: '2026-11-29' }));
  assert.ok(c.includes('SALES_SPIKE') && c.includes('SALES_TO_INVALID_GSTIN'));
  assert.ok(!c.includes('MANY_DELETED_BILLS'), '3 of 25 is under 20%');
});
