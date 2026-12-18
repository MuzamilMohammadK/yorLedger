import { test } from 'node:test';
import assert from 'node:assert';
import { computeInitialPaymentSummary, validateInitialPayment, validatePayment } from '../payment.js';

const todayIST = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());

test('§10.7 cash needs date and collector', () => {
  const today = todayIST();
  assert.deepStrictEqual(validatePayment({ mode: 'CASH', bill_id: 'b', amount: 500, paid_on: today, collected_by: 'Ravi' }, 1000), {});
  assert.ok(validatePayment({ mode: 'CASH', bill_id: 'b', amount: 500, paid_on: today, collected_by: ' ' }, 1000).collected_by);
  assert.ok(validatePayment({ mode: 'CASH', bill_id: 'b', amount: 500, paid_on: '', collected_by: 'Ravi' }, 1000).paid_on);
  assert.ok(validatePayment({ mode: 'CASH', bill_id: 'b', amount: 500, paid_on: '2099-01-01', collected_by: 'Ravi' }, 1000).paid_on);
});

test('§10.7 cheque needs cheque date; deposit / clearing may be empty', () => {
  const today = todayIST();
  assert.deepStrictEqual(validatePayment({ mode: 'CHEQUE', bill_id: 'b', amount: 500, cheque_date: today }, 1000), {});
  assert.ok(validatePayment({ mode: 'CHEQUE', bill_id: 'b', amount: 500, cheque_date: '' }, 1000).cheque_date);
  assert.ok(validatePayment({ mode: 'CHEQUE', bill_id: 'b', amount: 500, cheque_date: '2099-01-01' }, 1000).cheque_date);
  assert.ok(validatePayment({ mode: 'CHEQUE', bill_id: 'b', amount: 500, cheque_date: today, deposit_date: '2026-11-12', clearing_date: '2026-11-10' }, 1000).clearing_date);
});

test('§10.7 NEFT needs UTR and transaction date', () => {
  const today = todayIST();
  assert.deepStrictEqual(validatePayment({ mode: 'NEFT', bill_id: 'b', amount: 500, utr_no: 'SBIN426311223344', txn_date: today }, 1000), {});
  assert.ok(validatePayment({ mode: 'NEFT', bill_id: 'b', amount: 500, utr_no: 'AB', txn_date: today }, 1000).utr_no);
  assert.ok(validatePayment({ mode: 'NEFT', bill_id: 'b', amount: 500, utr_no: 'SBIN426311223344', txn_date: '' }, 1000).txn_date);
  assert.ok(validatePayment({ mode: 'NEFT', bill_id: 'b', amount: 500, utr_no: 'SBIN426311223344', txn_date: '2099-01-01' }, 1000).txn_date);
});

test('§10.7 amount must not exceed amount due', () => {
  const today = todayIST();
  assert.ok(validatePayment({ mode: 'CASH', bill_id: 'b', amount: 1001, paid_on: today, collected_by: 'R' }, 1000).amount);
  assert.ok(validatePayment({ mode: 'CASH', bill_id: 'b', amount: 0, paid_on: today, collected_by: 'R' }, 1000).amount);
});

test('partial payment retains valid payment_date and does not allow future dates', () => {
  const today = todayIST();
  const validCash = validatePayment({ mode: 'CASH', bill_id: 'b', amount: 350, paid_on: today, collected_by: 'Cashier' }, 1000);
  assert.deepStrictEqual(validCash, {});

  const futureCash = validatePayment({ mode: 'CASH', bill_id: 'b', amount: 350, paid_on: '2099-12-31', collected_by: 'Cashier' }, 1000);
  assert.strictEqual(futureCash.paid_on, 'Payment date cannot be in the future');
});

test('Job Work initial payment: Fully Paid, Partially Paid, Unpaid & validation', () => {
  const today = todayIST();
  const billTotal = 5250000; // ₹52,500

  // TEST 1: Fully Paid
  assert.deepStrictEqual(
    validateInitialPayment({ status: 'FULLY_PAID', mode: 'CASH', amount: billTotal, paid_on: today, collected_by: 'Owner' }, billTotal, today),
    {}
  );
  assert.deepStrictEqual(
    computeInitialPaymentSummary('FULLY_PAID', billTotal, billTotal),
    { paidTotal: 5250000, amountDue: 0, billStatus: 'SETTLED' }
  );

  // TEST 2: Partially Paid (₹30,000 of ₹52,500)
  assert.deepStrictEqual(
    validateInitialPayment({ status: 'PARTIALLY_PAID', mode: 'NEFT', amount: 3000000, utr_no: 'UTR123456', txn_date: today }, billTotal, today),
    {}
  );
  assert.deepStrictEqual(
    computeInitialPaymentSummary('PARTIALLY_PAID', billTotal, 3000000),
    { paidTotal: 3000000, amountDue: 2250000, billStatus: 'PENDING' }
  );

  // TEST 3: Unpaid / Pay Later
  assert.deepStrictEqual(validateInitialPayment({ status: 'UNPAID' }, billTotal, today), {});
  assert.deepStrictEqual(
    computeInitialPaymentSummary('UNPAID', billTotal, 0),
    { paidTotal: 0, amountDue: 5250000, billStatus: 'PENDING' }
  );

  // TEST 6: Invalid entries rejected
  assert.ok(validateInitialPayment({ status: 'PARTIALLY_PAID', mode: 'CASH', amount: -100, paid_on: today, collected_by: 'Owner' }, billTotal, today).payment_amount);
  assert.ok(validateInitialPayment({ status: 'PARTIALLY_PAID', mode: 'CASH', amount: 0, paid_on: today, collected_by: 'Owner' }, billTotal, today).payment_amount);
  assert.ok(validateInitialPayment({ status: 'PARTIALLY_PAID', mode: 'CASH', amount: billTotal, paid_on: today, collected_by: 'Owner' }, billTotal, today).payment_amount);
  assert.ok(validateInitialPayment({ status: 'PARTIALLY_PAID', mode: 'CASH', amount: billTotal + 100, paid_on: today, collected_by: 'Owner' }, billTotal, today).payment_amount);
  assert.ok(validateInitialPayment({ status: 'FULLY_PAID', mode: 'CASH', amount: 3000000, paid_on: today, collected_by: 'Owner' }, billTotal, today).payment_amount);
  assert.ok(validateInitialPayment({ status: 'FULLY_PAID', mode: 'CASH', amount: billTotal, paid_on: today, collected_by: '' }, billTotal, today).payment_collected_by);
});
