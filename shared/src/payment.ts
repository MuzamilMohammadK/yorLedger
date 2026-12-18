// §10.6–10.7 payment validation — one discriminated union, used by the form and the save.
import type { InitialPaymentDetails, InitialPaymentStatus, PaymentPayload } from './types.js';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const todayIST = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());

/**
 * Returns field errors (empty object = valid).
 * CASH: amount, payment date, collected by. CHEQUE: amount, cheque date (deposit / clearing
 * may stay empty until they happen). NEFT: amount, UTR, transaction date. Amount ≤ amount due.
 */
export function validatePayment(p: PaymentPayload, amountDue: number, today = todayIST()): Record<string, string> {
  const e: Record<string, string> = {};
  if (!Number.isInteger(p.amount) || p.amount <= 0) e.amount = 'Enter the amount';
  else if (p.amount > amountDue) e.amount = 'Amount is more than the amount due';

  switch (p.mode) {
    case 'CASH':
      if (!DATE.test(p.paid_on ?? '')) e.paid_on = 'Payment date is required';
      else if (p.paid_on > today) e.paid_on = 'Payment date cannot be in the future';
      if (!p.collected_by?.trim()) e.collected_by = 'Who collected / paid the cash?';
      break;
    case 'CHEQUE':
      if (!DATE.test(p.cheque_date ?? '')) e.cheque_date = 'Payment date is required';
      else if (p.cheque_date > today) e.cheque_date = 'Payment date cannot be in the future';
      if (p.deposit_date && !DATE.test(p.deposit_date)) e.deposit_date = 'Invalid date';
      if (p.clearing_date && !DATE.test(p.clearing_date)) e.clearing_date = 'Invalid date';
      if (p.deposit_date && p.clearing_date && p.clearing_date < p.deposit_date) e.clearing_date = 'Clearing date is before deposit date';
      break;
    case 'NEFT':
      if (!/^[A-Za-z0-9]{6,22}$/.test(p.utr_no?.trim() ?? '')) e.utr_no = 'Enter the UTR number (letters and digits)';
      if (!DATE.test(p.txn_date ?? '')) e.txn_date = 'Payment date is required';
      else if (p.txn_date > today) e.txn_date = 'Payment date cannot be in the future';
      break;
    default:
      e.mode = 'Choose cash, cheque or NEFT';
  }
  return e;
}

/**
 * Validates an initial payment recorded during Job Work bill creation.
 * Keys are prefixed with `payment_` so they never collide with bill-level field errors.
 */
export function validateInitialPayment(
  initial: InitialPaymentDetails,
  grandTotal: number,
  today = todayIST()
): Record<string, string> {
  if (initial.status === 'UNPAID') return {};

  const e: Record<string, string> = {};
  if (!Number.isInteger(grandTotal) || grandTotal <= 0) {
    e.payment_amount = 'Bill total must be greater than zero to record a payment';
    return e;
  }

  if (initial.status === 'FULLY_PAID') {
    if (!Number.isInteger(initial.amount) || initial.amount !== grandTotal) {
      e.payment_amount = 'Fully Paid amount must equal the bill total';
    }
  } else if (initial.status === 'PARTIALLY_PAID') {
    if (!Number.isInteger(initial.amount) || initial.amount <= 0) {
      e.payment_amount = 'Enter a positive payment amount';
    } else if (initial.amount >= grandTotal) {
      e.payment_amount = 'Partially Paid amount must be less than the bill total';
    }
  } else {
    e.payment_status = 'Invalid payment status';
    return e;
  }

  const syntheticPayload: PaymentPayload =
    initial.mode === 'CASH'
      ? { mode: 'CASH', bill_id: '__new__', amount: initial.amount, paid_on: initial.paid_on, collected_by: initial.collected_by, notes: initial.notes }
      : initial.mode === 'CHEQUE'
        ? { mode: 'CHEQUE', bill_id: '__new__', amount: initial.amount, cheque_no: initial.cheque_no, cheque_date: initial.cheque_date, deposit_date: initial.deposit_date, clearing_date: initial.clearing_date, notes: initial.notes }
        : { mode: 'NEFT', bill_id: '__new__', amount: initial.amount, utr_no: initial.utr_no, txn_date: initial.txn_date, notes: initial.notes };

  const sub = validatePayment(syntheticPayload, grandTotal, today);
  for (const [k, v] of Object.entries(sub)) {
    if (k === 'amount') {
      if (!e.payment_amount) e.payment_amount = v;
    } else {
      e[`payment_${k}`] = v;
    }
  }
  return e;
}

/** Computes initial paid_total, amount_due, and Firestore bill status for Job Work bill creation. */
export function computeInitialPaymentSummary(
  status: InitialPaymentStatus,
  grandTotal: number,
  enteredAmountPaise: number | null
): { paidTotal: number; amountDue: number; billStatus: 'PENDING' | 'SETTLED' } {
  const total = Math.max(0, grandTotal);
  if (status === 'UNPAID') {
    return { paidTotal: 0, amountDue: total, billStatus: 'PENDING' };
  }
  if (status === 'FULLY_PAID') {
    return { paidTotal: total, amountDue: 0, billStatus: total > 0 ? 'SETTLED' : 'PENDING' };
  }
  const paid = Math.max(0, Math.min(total, enteredAmountPaise ?? 0));
  const due = Math.max(0, total - paid);
  return { paidTotal: paid, amountDue: due, billStatus: due <= 0 && total > 0 ? 'SETTLED' : 'PENDING' };
}
