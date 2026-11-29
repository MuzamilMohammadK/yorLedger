import { test } from 'node:test';
import assert from 'node:assert';
import {
  splitGst, computeRentCharge, unchargedRentMonths, reconcileYarn, checkOutputAgainstYarn,
  computeLoomAccount, computeLoomWages, loomStatusCounts, kgToGrams, daysInclusive,
  LoomLog, LoomLease
} from '../looms.js';

const lease: LoomLease = {
  lessee_name: 'Ravi', lessee_phone: '9876543210', start_date: '2026-09-15', end_date: null,
  rent_paise: 500000, rent_period: 'MONTHLY', rent_gst_bp: 1800, rent_gst_inclusive: false,
  yarn_supply: 'SHOP_CHARGED', yarn_gst_bp: 500, wages_paid_by: 'SHOP', output_owner: 'LESSEE'
};

let seq = 0;
const log = (p: Partial<LoomLog>): LoomLog => ({
  id: `l${++seq}`, shop_id: 's1', loom_id: 'L1', loom_no: '1', kind: 'WORK', date: '2026-11-01',
  status: 'ACTIVE', created_at: `2026-11-01T00:00:${String(seq).padStart(2, '0')}Z`, ...p
});

test('GST exclusive adds tax; inclusive back-calculates; odd paisa goes to CGST', () => {
  const ex = splitGst(500000, 1800, false);
  assert.deepStrictEqual([ex.taxable_paise, ex.tax_paise, ex.total_paise], [500000, 90000, 590000]);
  assert.strictEqual(ex.cgst_paise + ex.sgst_paise, 90000);
  const inc = splitGst(590000, 1800, true);
  assert.deepStrictEqual([inc.taxable_paise, inc.tax_paise, inc.total_paise], [500000, 90000, 590000]);
  const odd = splitGst(101, 1000, false); // tax 10 paise
  assert.strictEqual(odd.cgst_paise, 5); assert.strictEqual(odd.sgst_paise, 5);
  const odd2 = splitGst(1100, 500, false); // tax 55
  assert.deepStrictEqual([odd2.cgst_paise, odd2.sgst_paise], [28, 27]);
  const inter = splitGst(100000, 500, false, false);
  assert.deepStrictEqual([inter.igst_paise, inter.cgst_paise], [5000, 0]);
});

test('rent charge multiplies by units and applies GST', () => {
  const r = computeRentCharge(lease, 2);
  assert.strictEqual(r.taxable_paise, 1000000);
  assert.strictEqual(r.total_paise, 1180000);
});

test('uncharged rent months run from lease start to today, minus charged months', () => {
  const logs = [log({ kind: 'RENT_CHARGE', period_label: '2026-10', taxable_paise: 500000 })];
  assert.deepStrictEqual(unchargedRentMonths(lease, logs, '2026-11-29'), ['2026-09', '2026-11']);
  const voided = [log({ kind: 'RENT_CHARGE', period_label: '2026-10', status: 'VOID' })];
  assert.deepStrictEqual(unchargedRentMonths(lease, voided, '2026-11-29'), ['2026-09', '2026-10', '2026-11']);
  assert.deepStrictEqual(unchargedRentMonths({ ...lease, rent_period: 'DAILY' }, [], '2026-11-29'), []);
});

test('5 kg yarn in, ~5 kg sarees out is within the 3% allowance; 10% loss is flagged', () => {
  const ok = checkOutputAgainstYarn(5000, 4900, 60);
  assert.strictEqual(ok.within_allowed, true);
  assert.strictEqual(ok.difference_grams, 40);
  const bad = checkOutputAgainstYarn(5000, 4500, 500);
  assert.strictEqual(bad.within_allowed, false);
  const heavy = checkOutputAgainstYarn(5000, 5400, 0);
  assert.strictEqual(heavy.output_heavier, true);
});

test('yarn reconciliation: balance on loom, wastage %, missing-issue detection', () => {
  const r = reconcileYarn({ issued_grams: 5000, returned_grams: 200, output_grams: 4500, wastage_grams: 100, sarees: 6, std_grams_per_saree: 750 });
  assert.strictEqual(r.net_yarn_grams, 4800);
  assert.strictEqual(r.balance_grams, 200);
  assert.strictEqual(r.avg_saree_grams, 750);
  assert.strictEqual(r.wastage_bp, Math.round(100 * 10000 / 4600));
  assert.strictEqual(r.over_wastage, false);
  assert.strictEqual(r.expected_more_sarees, 0);
  const missing = reconcileYarn({ issued_grams: 2000, returned_grams: 0, output_grams: 3000, wastage_grams: 0, sarees: 4 });
  assert.strictEqual(missing.output_exceeds_yarn, true);
  assert.strictEqual(missing.expected_more_sarees, null);
});

test('wages: daily by attendance, piece by sarees, monthly pro-rated on 26 days', () => {
  assert.strictEqual(computeLoomWages('DAILY', 60000, 20.5, 0), 1230000);
  assert.strictEqual(computeLoomWages('PIECE', 150000, 0, 4), 600000);
  assert.strictEqual(computeLoomWages('MONTHLY', 2600000, 13, 0), 1300000);
});

test('loom account: attendance de-duplicated, voids ignored, lessee due = rent + yarn − receipts', () => {
  const logs = [
    log({ kind: 'ATTENDANCE', date: '2026-11-01', worker_name: 'Ramu', attendance: 'ABSENT' }),
    log({ kind: 'ATTENDANCE', date: '2026-11-01', worker_name: 'Ramu', attendance: 'PRESENT' }), // re-marked
    log({ kind: 'ATTENDANCE', date: '2026-11-02', worker_name: 'Ramu', attendance: 'HALF_DAY' }),
    log({ kind: 'YARN_ISSUE', grams: 5000, rate_per_kg_paise: 400000, charged_to_lessee: true, amount_paise: 2100000 }),
    log({ kind: 'OUTPUT', sarees: 6, output_grams: 4850, wastage_grams: 100 }),
    log({ kind: 'OUTPUT', sarees: 9, output_grams: 9000, status: 'VOID' }),
    log({ kind: 'RENT_CHARGE', period_label: '2026-11', taxable_paise: 500000, cgst_paise: 45000, sgst_paise: 45000, amount_paise: 590000 }),
    log({ kind: 'RENT_RECEIPT', amount_paise: 1000000 }),
    log({ kind: 'WAGE_PAYMENT', amount_paise: 50000 }),
    log({ kind: 'EXPENSE', amount_paise: 20000 }),
    log({ loom_id: 'OTHER', kind: 'RENT_RECEIPT', amount_paise: 99999 })
  ];
  const a = computeLoomAccount({
    id: 'L1', operation: 'RENTED_OUT', wage_type: 'DAILY', wage_rate_paise: 60000, wage_gst_bp: 0,
    std_grams_per_saree: 0, allowed_wastage_bp: 300, lease
  }, logs);
  assert.strictEqual(a.days_present, 1);
  assert.strictEqual(a.days_absent, 0);
  assert.strictEqual(a.days_half, 1);
  assert.strictEqual(a.wages_earned_paise, 90000);
  assert.strictEqual(a.wages_due_paise, 40000);
  assert.strictEqual(a.sarees_woven, 6);
  assert.strictEqual(a.yarn.balance_grams, 50);
  assert.strictEqual(a.yarn_value_issued_paise, 2000000);
  assert.strictEqual(a.rent_charged_paise, 590000);
  assert.strictEqual(a.lessee_due_paise, 590000 + 2100000 - 1000000);
  assert.strictEqual(a.net_paise, 590000 + 2100000 - 50000 - 20000);

  const lesseePays = computeLoomAccount({
    id: 'L1', operation: 'RENTED_OUT', wage_type: 'DAILY', wage_rate_paise: 60000, wage_gst_bp: 0,
    std_grams_per_saree: 0, allowed_wastage_bp: 300, lease: { ...lease, wages_paid_by: 'LESSEE' }
  }, logs);
  assert.strictEqual(lesseePays.wages_apply, false);
  assert.strictEqual(lesseePays.wages_earned_paise, 0);
});

test('status counts, kg parsing, inclusive days', () => {
  const c = loomStatusCounts([
    { loom_type: 'HANDLOOM', status: 'WORKING' }, { loom_type: 'HANDLOOM', status: 'REPAIR' },
    { loom_type: 'POWERLOOM', status: 'IDLE' }, { loom_type: 'POWERLOOM', status: 'WORKING' }
  ]);
  assert.deepStrictEqual(c, { handloom_running: 1, handloom_idle: 0, handloom_repair: 1, powerloom_running: 1, powerloom_idle: 1, powerloom_repair: 0 });
  assert.strictEqual(kgToGrams('5.25'), 5250);
  assert.strictEqual(kgToGrams('abc'), 0);
  assert.strictEqual(daysInclusive('2026-11-01', '2026-11-30'), 30);
});
