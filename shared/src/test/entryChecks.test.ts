import { test } from 'node:test';
import assert from 'node:assert';
import { runEntryChecks, financialYear, riskScore, CheckBill, CheckPayment, CheckParty } from '../entryChecks.js';
import { invitableRoles, canManageMembers, strongestRole, isSuperAdminEmail } from '../adminAccess.js';

const shop = { gstin: '37AAACH7409R1Z0', state_code: '37' };
const today = '2026-11-29';
const bill = (p: Partial<CheckBill>): CheckBill => ({
  id: 'b', kind: 'SALE', invoice_no: 1, bill_date: '2026-11-10', created_at: '2026-11-10T10:00:00Z', party_id: 'p1',
  party_name: 'Kanchi Retail', gst_bp: 500, items: [{ name: 'Saree', qty: 2, rate: 100000 }],
  subtotal: 200000, cgst: 5000, sgst: 5000, igst: 0, grand_total: 210000, paid_total: 0, returned_total: 0, amount_due: 210000, ...p
});
const codes = (bills: CheckBill[], payments: CheckPayment[] = [], parties: CheckParty[] = []) =>
  runEntryChecks({ shop, bills, payments, parties, today }).map(i => i.code);

test('a clean same-state sale has no issues', () => {
  assert.deepStrictEqual(codes([bill({})]), []);
});

test('future date, backdating and totals', () => {
  assert.ok(codes([bill({ bill_date: '2026-12-05', created_at: '2026-11-29T00:00:00Z' })]).includes('FUTURE_DATE'));
  assert.ok(codes([bill({ bill_date: '2026-08-01', created_at: '2026-11-20T00:00:00Z' })]).includes('BACKDATED'));
  assert.ok(codes([bill({ grand_total: 210001, amount_due: 210001 })]).includes('TOTALS_MISMATCH'));
  assert.ok(codes([bill({ amount_due: 5 })]).includes('DUE_MISMATCH'));
});

test('wrong tax type for party state and unusual GST slab', () => {
  const party: CheckParty = { id: 'p1', name: 'Chennai', gstin: '33AABCK1234M1ZR', state_code: '33' };
  assert.ok(codes([bill({ party_gstin: party.gstin })], [], [party]).includes('WRONG_TAX_TYPE'));
  assert.ok(!codes([bill({ party_gstin: party.gstin, cgst: 0, sgst: 0, igst: 10000 })], [], [party]).includes('WRONG_TAX_TYPE'));
  assert.ok(codes([bill({ cgst: 0, sgst: 0, igst: 10000 })], [], [{ id: 'p1', name: 'Local', state_code: '37' }]).includes('WRONG_TAX_TYPE'), 'same-state IGST flagged');
  assert.ok(!codes([bill({ cgst: 0, sgst: 0, igst: 10000 })]).includes('WRONG_TAX_TYPE'), 'unknown state is not guessed');
  assert.ok(codes([bill({ gst_bp: 700, cgst: 7000, sgst: 7000, grand_total: 214000, amount_due: 214000 })]).includes('UNUSUAL_GST_RATE'));
});

test('duplicate purchase bill and sale invoice gaps per financial year', () => {
  const p1 = bill({ id: 'x1', kind: 'PURCHASE', invoice_no: 77 });
  const p2 = bill({ id: 'x2', kind: 'PURCHASE', invoice_no: 77, bill_date: '2026-11-12' });
  assert.ok(codes([p1, p2]).includes('DUPLICATE_PURCHASE'));
  const issues = runEntryChecks({ shop, today, payments: [], parties: [], bills: [
    bill({ id: 's1', invoice_no: 1 }), bill({ id: 's2', invoice_no: 2 }), bill({ id: 's5', invoice_no: 5 }),
    bill({ id: 'o1', invoice_no: 9, bill_date: '2026-03-01', created_at: '2026-03-01T00:00:00Z' })
  ] });
  const gap = issues.find(i => i.code === 'INVOICE_GAP');
  assert.ok(gap && gap.detail.includes('3, 4') && gap.detail.includes('2026-27'));
  assert.strictEqual(issues.filter(i => i.code === 'INVOICE_GAP').length, 1, 'other FY not mixed in');
  assert.strictEqual(financialYear('2026-03-31'), '2025-26');
  assert.strictEqual(financialYear('2026-04-01'), '2026-27');
});

test('cash rules: 269ST single and split, 40A(3), stale cheque', () => {
  const big = bill({ id: 'big', items: [{ name: 'Sarees', qty: 10, rate: 3000000 }], subtotal: 30000000, cgst: 750000, sgst: 750000, grand_total: 31500000, amount_due: 31500000 });
  assert.ok(codes([big], [{ id: 'c1', bill_id: 'big', mode: 'CASH', amount: 20000000, date: '2026-11-10' }]).includes('CASH_269ST'));
  const split = codes([big], [
    { id: 'c1', bill_id: 'big', mode: 'CASH', amount: 15000000, date: '2026-11-10' },
    { id: 'c2', bill_id: 'big', mode: 'CASH', amount: 15000000, date: '2026-11-10' }
  ]);
  assert.ok(split.includes('CASH_269ST_SPLIT') && !split.includes('CASH_269ST'));
  const pur = bill({ id: 'pur', kind: 'PURCHASE' });
  assert.ok(codes([pur], [{ id: 'c3', bill_id: 'pur', mode: 'CASH', amount: 1500000, date: '2026-11-10' }]).includes('CASH_40A3'));
  assert.ok(codes([bill({})], [{ id: 'q', bill_id: 'b', mode: 'CHEQUE', amount: 1000, date: '2026-07-01', cheque_date: '2026-07-01', clearing_status: 'PENDING' }]).includes('STALE_CHEQUE'));
  assert.ok(!codes([bill({})], [{ id: 'q', bill_id: 'b', mode: 'CHEQUE', amount: 1000, date: '2026-07-01', cheque_date: '2026-07-01', clearing_status: 'CLEARED' }]).includes('STALE_CHEQUE'));
});

test('party checks: invalid GSTIN, own GSTIN, duplicate GSTIN; severity order and score', () => {
  const parties: CheckParty[] = [
    { id: 'a', name: 'A', gstin: '37AAACH7409R1Z1' },
    { id: 'b', name: 'B', gstin: shop.gstin },
    { id: 'c', name: 'C', gstin: '33AABCK1234M1ZR' }, { id: 'd', name: 'D', gstin: '33AABCK1234M1ZR' }
  ];
  const issues = runEntryChecks({ shop, today, bills: [], payments: [], parties });
  const c = issues.map(i => i.code);
  assert.ok(c.includes('PARTY_GSTIN_INVALID') && c.includes('PARTY_IS_SELF') && c.includes('DUPLICATE_PARTY_GSTIN'));
  assert.strictEqual(issues[0].severity, 'high');
  assert.strictEqual(riskScore([{ severity: 'high' }, { severity: 'low' }]), 11);
});

test('admin roles: who may invite whom; super admin email must be verified', () => {
  assert.deepStrictEqual(invitableRoles('super_admin'), ['trustee', 'support', 'viewer']);
  assert.deepStrictEqual(invitableRoles('trustee'), ['support', 'viewer']);
  assert.deepStrictEqual(invitableRoles('support'), []);
  assert.strictEqual(canManageMembers('viewer'), false);
  assert.strictEqual(strongestRole('viewer', null, 'trustee'), 'trustee');
  assert.strictEqual(isSuperAdminEmail('MuzamilMohammadK@gmail.com', true), true);
  assert.strictEqual(isSuperAdminEmail('muzamilmohammadk@gmail.com', false), false);
});
