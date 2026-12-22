// §19.2 integration tests for the Firestore security rules (our backend on the Spark plan).
// Run with the emulator:  npm run test:rules
// Writes mirror exactly what web/src/lib/data/*.ts writes.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';

let env;
const A = 'owner-a', B = 'owner-b', P = 'owner-pending', ADMIN = 'admin-1';
const now = '2026-11-11';

before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-yorledger',
    firestore: { rules: readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8'), host: '127.0.0.1', port: 8080 }
  });
});
after(async () => { await env?.cleanup(); });

const shop = (owner, status = 'APPROVED') => ({
  owner_uid: owner, gstin: '37AAACH7409R1Z0', name: `Shop ${owner}`, owner_name: 'O', phone: '9848022338', email: 'o@x.in',
  address: 'a', state_code: '37', status, default_gst_bp: 500, created_at: now, updated_at: now
});
const party = { name: 'Customer', type: 'CUSTOMER', owner_name: 'C', phone: '9000000001', state_code: '37', created_at: now };
const bill = (kind, invoice_no, extra = {}) => ({
  kind, party_id: 'p1', party_name: 'Customer', party_type: 'CUSTOMER', invoice_no, bill_date: now, gst_bp: 500, tax_mode: 'INTRA',
  items: [{ name: 'Saree', qty: 2, rate: 100000, line_total: 200000 }], subtotal: 200000, cgst: 5000, sgst: 5000, igst: 0,
  grand_total: 210000, paid_total: 0, returned_total: 0, returned_qty: {}, amount_due: 210000, status: 'PENDING',
  remind_on: null, remind_lead_days: null, notes: null, source: 'MANUAL', created_at: now, updated_at: now, ...extra
});

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async ctx => {
    const db = ctx.firestore();
    await db.doc('shops/sA').set(shop(A));
    await db.doc('shops/sB').set(shop(B));
    await db.doc('shops/sP').set(shop(P, 'PENDING'));
    await db.doc('shops/sA/parties/p1').set(party);
    await db.doc('shops/sB/parties/p1').set(party);
    await db.doc('shops/sA/bills/b1').set(bill('SALE', 1));
    await db.doc('shops/sA/saleInvoices/1').set({ bill_id: 'b1' });
    await db.doc('shops/sB/bills/b1').set(bill('SALE', 1));
  });
});

const as = (uid, claims) => env.authenticatedContext(uid, claims).firestore();

// ---------------- tenant isolation & approval gate ----------------

test('a shop owner cannot read or write another shop', async () => {
  const db = as(A);
  await assertSucceeds(db.doc('shops/sA/bills/b1').get());
  await assertFails(db.doc('shops/sB/bills/b1').get());
  await assertFails(db.collection('shops/sB/parties').get());
  await assertFails(db.doc('shops/sB/parties/x').set(party));
  await assertFails(db.doc('shops/sB').get());
});

test('signed-out users can read nothing', async () => {
  const db = env.unauthenticatedContext().firestore();
  await assertFails(db.doc('shops/sA').get());
  await assertFails(db.doc('shops/sA/bills/b1').get());
});

test('an unapproved shop gets no business data access (ledger, dues, reports)', async () => {
  const db = as(P);
  await assertSucceeds(db.doc('shops/sP').get()); // can see its own status
  await assertFails(db.doc('shops/sP/parties/x').set(party));
  await assertFails(db.collection('shops/sP/bills').get());
});

test('only the admin can approve; an owner cannot approve itself', async () => {
  await assertFails(as(P).doc('shops/sP').update({ status: 'APPROVED' }));
  await assertSucceeds(as(ADMIN, { admin: true }).doc('shops/sP').update({ status: 'APPROVED', verified_by: 'admin', verified_at: now, updated_at: now }));
});

test('admins list shops; owners cannot list', async () => {
  await assertSucceeds(as(ADMIN, { admin: true }).collection('shops').where('status', '==', 'PENDING').get());
  await assertFails(as(A).collection('shops').get());
});

// ---------------- registration ----------------

test('registration creates a PENDING shop + user together; cannot self-approve', async () => {
  const uid = 'new-owner';
  const db = as(uid);
  const ok = db.batch();
  ok.set(db.doc('shops/sN'), { ...shop(uid, 'PENDING'), gstin: '36AAACM8401P1Z5' });
  ok.set(db.doc(`users/${uid}`), { shop_id: 'sN', role: 'OWNER', email: 'n@x.in', created_at: now });
  ok.set(db.doc('adminNotifications/n1'), { kind: 'SHOP_REGISTERED', shop_id: 'sN', shop_name: 'N', owner_uid: uid, read_at: null, created_at: now });
  await assertSucceeds(ok.commit());

  const other = as('other');
  const bad = other.batch();
  bad.set(other.doc('shops/sX'), shop('other', 'APPROVED'));
  await assertFails(bad.commit());
});

test('verification documents: JPEG only, private to owner and admin', async () => {
  const db = as(P);
  await assertSucceeds(db.doc('shops/sP/documents/GST_CERTIFICATE').set({
    type: 'GST_CERTIFICATE', data_url: 'data:image/jpeg;base64,AAAA', file_name: 'gst.jpg', uploaded_at: now, verification_status: 'PENDING', admin_comment: null
  }));
  await assertFails(db.doc('shops/sP/documents/GST_CERTIFICATE').set({
    type: 'GST_CERTIFICATE', data_url: 'data:image/png;base64,AAAA', file_name: 'x.png', uploaded_at: now, verification_status: 'PENDING', admin_comment: null
  }));
  await assertFails(db.doc('shops/sP/documents/GST_CERTIFICATE').update({ verification_status: 'APPROVED' }));
  await assertFails(as(A).doc('shops/sP/documents/GST_CERTIFICATE').get());
  await assertSucceeds(as(ADMIN, { admin: true }).doc('shops/sP/documents/GST_CERTIFICATE').update({ verification_status: 'APPROVED', admin_comment: 'ok' }));
});

// ---------------- bills & invoice numbers ----------------

test('duplicate SALE invoice number is rejected (lock document already exists)', async () => {
  const db = as(A);
  const b = db.batch();
  b.set(db.doc('shops/sA/bills/b2'), bill('SALE', 1));
  b.set(db.doc('shops/sA/saleInvoices/1'), { bill_id: 'b2' });
  await assertFails(b.commit());

  const ok = db.batch();
  ok.set(db.doc('shops/sA/bills/b3'), bill('SALE', 2));
  ok.set(db.doc('shops/sA/saleInvoices/2'), { bill_id: 'b3' });
  await assertSucceeds(ok.commit());
});

test('soft-deleting an unissued SALE bill releases its saleInvoices lock for reuse; active/paid bills cannot release locks', async () => {
  const db = as(A);
  // Seed unissued SALE bill #2 and its invoice lock
  const ok = db.batch();
  ok.set(db.doc('shops/sA/bills/b3'), bill('SALE', 2));
  ok.set(db.doc('shops/sA/saleInvoices/2'), { bill_id: 'b3' });
  await assertSucceeds(ok.commit());

  // Active bill lock cannot be deleted by itself
  await assertFails(db.doc('shops/sA/saleInvoices/2').delete());

  // Soft-delete unissued SALE bill #2 and release its lock in one batch
  const del = db.batch();
  del.update(db.doc('shops/sA/bills/b3'), { deleted_at: now, updated_at: now });
  del.delete(db.doc('shops/sA/saleInvoices/2'));
  await assertSucceeds(del.commit());

  // Invoice #2 can now be reused for a new SALE bill
  const reuse = db.batch();
  reuse.set(db.doc('shops/sA/bills/b3_reused'), bill('SALE', 2));
  reuse.set(db.doc('shops/sA/saleInvoices/2'), { bill_id: 'b3_reused' });
  await assertSucceeds(reuse.commit());

  // A bill with payments (paid_total > 0) cannot release its lock or be soft-deleted
  await env.withSecurityRulesDisabled(async ctx => {
    await ctx.firestore().doc('shops/sA/bills/b_paid').set(bill('SALE', 63, { paid_total: 1000, amount_due: 209000 }));
    await ctx.firestore().doc('shops/sA/saleInvoices/63').set({ bill_id: 'b_paid' });
  });
  const badDel = db.batch();
  badDel.update(db.doc('shops/sA/bills/b_paid'), { deleted_at: now, updated_at: now });
  badDel.delete(db.doc('shops/sA/saleInvoices/63'));
  await assertFails(badDel.commit());
  await assertFails(db.doc('shops/sA/saleInvoices/63').delete());
});

test('a SALE bill without its invoice lock is rejected', async () => {
  await assertFails(as(A).doc('shops/sA/bills/b9').set(bill('SALE', 9)));
});

test('PURCHASE invoice numbers may repeat', async () => {
  const db = as(A);
  await assertSucceeds(db.doc('shops/sA/bills/p1').set(bill('PURCHASE', 77)));
  await assertSucceeds(db.doc('shops/sA/bills/p2').set(bill('PURCHASE', 77)));
});

test('bill totals must add up and a new bill cannot start paid (except JOB_WORK with atomic payment)', async () => {
  const db = as(A);
  await assertFails(db.doc('shops/sA/bills/x').set(bill('PURCHASE', 5, { grand_total: 999 })));
  await assertFails(db.doc('shops/sA/bills/x').set(bill('PURCHASE', 5, { paid_total: 1000, amount_due: 209000 })));

  // Unpaid JOB_WORK bill
  await assertSucceeds(db.doc('shops/sA/bills/jw_unpaid').set(bill('JOB_WORK', 9)));

  // JOB_WORK with atomic initial partial payment + audit records
  const jwPartial = db.batch();
  jwPartial.set(db.doc('shops/sA/bills/jw_part'), bill('JOB_WORK', 10, {
    paid_total: 100000, amount_due: 110000, status: 'PENDING', last_op: 'jw_pay_1'
  }));
  jwPartial.set(db.doc('shops/sA/payments/jw_pay_1'), {
    bill_id: 'jw_part', party_id: 'p1', amount: 100000, mode: 'CASH', paid_on: '2026-11-11', collected_by: 'Owner', created_at: now
  });
  jwPartial.set(db.doc('shops/sA/audit/jw_aud_1'), {
    actor_uid: A, entity: 'bill', entity_id: 'jw_part', action: 'CREATE', before: null, after: { paid_total: 100000 }, at: now
  });
  jwPartial.set(db.doc('shops/sA/audit/jw_aud_2'), {
    actor_uid: A, entity: 'payment', entity_id: 'jw_pay_1', action: 'CREATE', before: { amount_due: 210000 }, after: { amount_due: 110000 }, at: now
  });
  await assertSucceeds(jwPartial.commit());

  // JOB_WORK with atomic initial full payment -> SETTLED + audit records
  const jwFull = db.batch();
  jwFull.set(db.doc('shops/sA/bills/jw_full'), bill('JOB_WORK', 11, {
    paid_total: 210000, amount_due: 0, status: 'SETTLED', last_op: 'jw_pay_2'
  }));
  jwFull.set(db.doc('shops/sA/payments/jw_pay_2'), {
    bill_id: 'jw_full', party_id: 'p1', amount: 210000, mode: 'CASH', paid_on: '2026-11-11', collected_by: 'Owner', created_at: now
  });
  jwFull.set(db.doc('shops/sA/audit/jw_aud_3'), {
    actor_uid: A, entity: 'bill', entity_id: 'jw_full', action: 'CREATE', before: null, after: { paid_total: 210000 }, at: now
  });
  jwFull.set(db.doc('shops/sA/audit/jw_aud_4'), {
    actor_uid: A, entity: 'payment', entity_id: 'jw_pay_2', action: 'CREATE', before: { amount_due: 210000 }, after: { amount_due: 0 }, at: now
  });
  await assertSucceeds(jwFull.commit());

  // Mismatched paid_total vs payment amount must fail and roll back all writes
  const jwBad = db.batch();
  jwBad.set(db.doc('shops/sA/bills/jw_bad'), bill('JOB_WORK', 12, {
    paid_total: 150000, amount_due: 60000, status: 'PENDING', last_op: 'jw_pay_bad'
  }));
  jwBad.set(db.doc('shops/sA/payments/jw_pay_bad'), {
    bill_id: 'jw_bad', party_id: 'p1', amount: 100000, mode: 'CASH', paid_on: '2026-11-11', collected_by: 'Owner', created_at: now
  });
  jwBad.set(db.doc('shops/sA/audit/jw_aud_bad'), {
    actor_uid: A, entity: 'bill', entity_id: 'jw_bad', action: 'CREATE', before: null, after: {}, at: now
  });
  await assertFails(jwBad.commit());
  assert.equal((await db.doc('shops/sA/bills/jw_bad').get()).exists, false);
  assert.equal((await db.doc('shops/sA/payments/jw_pay_bad').get()).exists, false);
  assert.equal((await db.doc('shops/sA/audit/jw_aud_bad').get()).exists, false);
});

// ---------------- shop partners ----------------

test('approved owner can manage shop partners; cannot delete; other shop denied', async () => {
  const db = as(A);
  await assertSucceeds(db.doc('shops/sA/partners/p_madhu').set({
    name: 'Madhu', phone: null, role: 'PARTNER', active: true, created_at: now, updated_at: now
  }));
  await assertSucceeds(db.doc('shops/sA/partners/p_madhu').update({
    name: 'Madhu K', active: false, updated_at: now
  }));
  await assertFails(db.doc('shops/sA/partners/p_madhu').delete());
  await assertFails(as(B).doc('shops/sA/partners/p_madhu').get());
  await assertFails(as(B).doc('shops/sA/partners/p_x').set({
    name: 'X', role: 'PARTNER', active: true, created_at: now
  }));
});

// ---------------- feedback ----------------

test('feedback allows owner submit/read/reply; internalNotes are admin-only', async () => {
  const dbA = as(A);
  await assertSucceeds(dbA.doc('feedback/fb1').set({
    uid: A, user_email: 'o@x.in', shop_id: 'sA', shop_name: 'Shop A',
    category: 'BUG_REPORT', subject: 'Test', description: 'Details', message: 'Details',
    priority: 'HIGH', status: 'SUBMITTED', app_version: '1.3.0', platform: 'Web',
    attachment_data_url: null, attachment_name: null, assigned_admin: null, admin_response: null,
    created_at: now, updated_at: now, resolved_at: null
  }));
  await assertSucceeds(dbA.doc('feedback/fb1').get());
  await assertFails(as(B).doc('feedback/fb1').get());
  await assertFails(dbA.doc('feedback/fb1').update({ status: 'RESOLVED', updated_at: now }));
  await assertSucceeds(dbA.doc('feedback/fb1/replies/r1').set({
    author_uid: A, author_email: 'o@x.in', author_role: 'OWNER', message: 'More info', created_at: now
  }));
  await assertFails(dbA.doc('feedback/fb1/internalNotes/n1').get());
  await assertFails(dbA.doc('feedback/fb1/internalNotes/n1').set({
    author_uid: A, author_email: 'o@x.in', note: 'Forge', created_at: now
  }));
});

test('tax snapshot and items are immutable; bills are never hard-deleted', async () => {
  const db = as(A);
  await assertFails(db.doc('shops/sA/bills/b1').update({ gst_bp: 1200 }));
  await assertFails(db.doc('shops/sA/bills/b1').update({ grand_total: 1 }));
  await assertFails(db.doc('shops/sA/bills/b1').delete());
  await assertSucceeds(db.doc('shops/sA/bills/b1').update({ remind_on: '2026-12-01', remind_lead_days: 3, notes: 'x', updated_at: now }));
});

// ---------------- payments ----------------

const payBatch = (db, id, amount, record = null) => {
  const b = db.batch();
  b.set(db.doc(`shops/sA/payments/${id}`), record ?? { bill_id: 'b1', party_id: 'p1', amount, mode: 'CASH', paid_on: now, collected_by: 'Ravi', notes: null, created_at: now });
  const paid = amount;
  b.update(db.doc('shops/sA/bills/b1'), { paid_total: paid, amount_due: 210000 - paid, status: 210000 - paid <= 0 ? 'SETTLED' : 'PENDING', last_op: id, updated_at: now });
  return b;
};

test('payment within the due is accepted and updates the bill', async () => {
  await assertSucceeds(payBatch(as(A), 'pay1', 10000).commit());
});

test('payment more than the amount due is rejected', async () => {
  await assertFails(payBatch(as(A), 'pay2', 210001).commit());
});

test('bill paid_total must move by exactly the payment amount', async () => {
  const db = as(A);
  const b = db.batch();
  b.set(db.doc('shops/sA/payments/pay3'), { bill_id: 'b1', party_id: 'p1', amount: 100, mode: 'CASH', paid_on: now, collected_by: 'R', created_at: now });
  b.update(db.doc('shops/sA/bills/b1'), { paid_total: 5000, amount_due: 205000, status: 'PENDING', last_op: 'pay3', updated_at: now });
  await assertFails(b.commit());
});

test('individual payment soft-delete reverses bill totals atomically; double-delete and hard-delete are rejected', async () => {
  const db = as(A);
  await assertSucceeds(payBatch(db, 'pay1', 10000).commit());

  // Hard delete is never allowed
  await assertFails(db.doc('shops/sA/payments/pay1').delete());

  // Soft-deleting pay1 (10000) without updating the bill is rejected
  await assertFails(db.doc('shops/sA/payments/pay1').update({ deleted_at: now, deleted_by: A, delete_reason: 'typo', updated_at: now }));

  // Atomic soft-delete of pay1 + bill balance update succeeds
  const rev = db.batch();
  rev.update(db.doc('shops/sA/payments/pay1'), { deleted_at: now, deleted_by: A, delete_reason: 'typo', updated_at: now });
  rev.update(db.doc('shops/sA/bills/b1'), { paid_total: 0, amount_due: 210000, status: 'PENDING', last_op: 'pay1', updated_at: now });
  await assertSucceeds(rev.commit());

  // Attempting to delete the same already-deleted payment again is rejected
  const rev2 = db.batch();
  rev2.update(db.doc('shops/sA/payments/pay1'), { deleted_at: now, deleted_by: A, delete_reason: 'again', updated_at: now });
  rev2.update(db.doc('shops/sA/bills/b1'), { paid_total: 0, amount_due: 210000, status: 'PENDING', last_op: 'pay1', updated_at: now });
  await assertFails(rev2.commit());
});

test('NEFT UTR numbers are unique per shop', async () => {
  const db = as(A);
  const neft = (id, amount, paidBefore) => {
    const b = db.batch();
    b.set(db.doc('shops/sA/utrs/SBIN0000000001'), { payment_id: id });
    b.set(db.doc(`shops/sA/payments/${id}`), { bill_id: 'b1', party_id: 'p1', amount, mode: 'NEFT', paid_on: now, utr_no: 'SBIN0000000001', txn_date: now, created_at: now });
    b.update(db.doc('shops/sA/bills/b1'), { paid_total: paidBefore + amount, amount_due: 210000 - paidBefore - amount, status: 'PENDING', last_op: id, updated_at: now });
    return b.commit();
  };
  await assertSucceeds(neft('n1', 1000, 0));
  await assertFails(neft('n2', 1000, 1000));
});

test('payments cannot be edited or deleted (cheque dates excepted)', async () => {
  const db = as(A);
  await assertSucceeds(payBatch(db, 'c1', 1000, {
    bill_id: 'b1', party_id: 'p1', amount: 1000, mode: 'CHEQUE', paid_on: now, cheque_no: '482913', cheque_date: now,
    deposit_date: null, clearing_date: null, clearing_status: 'PENDING', notes: null, created_at: now
  }).commit());
  await assertFails(db.doc('shops/sA/payments/c1').update({ amount: 1 }));
  await assertFails(db.doc('shops/sA/payments/c1').delete());
  await assertSucceeds(db.doc('shops/sA/payments/c1').update({ clearing_status: 'CLEARED', clearing_date: now, updated_at: now }));
});

// ---------------- returns ----------------

test('a return reduces the bill by exactly its total; returns are append-only', async () => {
  const db = as(A);
  const b = db.batch();
  b.set(db.doc('shops/sA/returns/r1'), { bill_id: 'b1', party_id: 'p1', returned_on: now, reason: null, items: [{ index: 0, name: 'Saree', qty: 1 }],
    taxable_reduction: 100000, cgst: 2500, sgst: 2500, igst: 0, total_reduction: 105000, created_at: now });
  b.update(db.doc('shops/sA/bills/b1'), { returned_total: 105000, returned_qty: { 0: 1 }, amount_due: 105000, status: 'PENDING', last_op: 'r1', updated_at: now });
  await assertSucceeds(b.commit());
  await assertFails(db.doc('shops/sA/returns/r1').update({ total_reduction: 1 }));
  await assertFails(db.doc('shops/sA/returns/r1').delete());
});

// ---------------- audit ----------------

test('audit rows are append-only and carry the real actor', async () => {
  const db = as(A);
  await assertSucceeds(db.doc('shops/sA/audit/a1').set({ actor_uid: A, entity: 'bill', entity_id: 'b1', action: 'CREATE', before: null, after: null, at: now }));
  await assertFails(db.doc('shops/sA/audit/a2').set({ actor_uid: 'someone-else', entity: 'bill', entity_id: 'b1', action: 'CREATE', at: now }));
  await assertFails(db.doc('shops/sA/audit/a1').update({ action: 'X' }));
  await assertFails(db.doc('shops/sA/audit/a1').delete());
});

// ---------------- admin RBAC & data isolation ----------------

test('normal users cannot read or write admin collections; admins read shop records but cannot change them', async () => {
  await env.withSecurityRulesDisabled(async ctx => {
    const db = ctx.firestore();
    await db.doc('adminStats/latest').set({ total_documents: 10 });
    await db.doc('adminHealth/current').set({ overall: 'OK' });
    await db.doc('adminAudit/a1').set({ action: 'TEST' });
    await db.doc('adminSettings/limits').set({ daily_reads_limit: 50000 });
  });

  // Normal user A is blocked from all admin collections
  const ownerDb = as(A);
  await assertFails(ownerDb.doc('adminStats/latest').get());
  await assertFails(ownerDb.doc('adminHealth/current').get());
  await assertFails(ownerDb.doc('adminAudit/a1').get());
  await assertFails(ownerDb.doc('adminSettings/limits').get());
  await assertFails(ownerDb.doc('adminStats/latest').set({ total_documents: 999 }));

  // Admin can read aggregated adminStats/adminHealth/adminAudit, but viewer CANNOT write them
  const adminDb = as(ADMIN, { admin: true, adminRole: 'super_admin' });
  await assertSucceeds(adminDb.doc('adminStats/latest').get());
  await assertSucceeds(adminDb.doc('adminHealth/current').get());
  await assertSucceeds(adminDb.doc('adminAudit/a1').get());
  const viewerDb = as('viewer-1', { admin: true, adminRole: 'viewer' });
  await assertFails(viewerDb.doc('adminStats/latest').set({ total_documents: 0 }));

  // Admins review every shop's records for fraud / risk (product decision 2026-11-29): read only.
  await assertSucceeds(adminDb.doc('shops/sA/bills/b1').get());
  await assertSucceeds(adminDb.collection('shops/sA/parties').get());
  await assertSucceeds(viewerDb.doc('shops/sA/bills/b1').get());
  await assertFails(adminDb.doc('shops/sA/bills/b1').update({ notes: 'x' }));
  await assertFails(viewerDb.doc('shops/sA/parties/p1').set(party));

  // Viewer admin cannot approve or reject shops
  await assertFails(viewerDb.doc('shops/sP').update({ status: 'APPROVED', verified_by: 'v', verified_at: now, updated_at: now }));
});

// ---------------- security hardening: systemErrors, feedback, return_series, invoice_links ----------------

test('systemErrors and feedback enforce schema, uid, and size bounds', async () => {
  const db = as(A);
  await assertSucceeds(db.doc('systemErrors/e1').set({ message: 'Network timeout', code: 'NET', uid: A }));
  await assertFails(db.doc('systemErrors/e2').set({ message: 'x'.repeat(1001), uid: A }));
  await assertFails(db.doc('systemErrors/e3').set({ message: 'ok', extra_junk: true, uid: A }));
  await assertFails(db.doc('systemErrors/e4').set({ message: 'spoof', uid: B }));

  await assertSucceeds(db.doc('feedback/f1').set({ uid: A, message: 'Great app!', status: 'NEW' }));
  await assertFails(db.doc('feedback/f2').set({ uid: A, message: '' }));
  await assertFails(db.doc('feedback/f3').set({ uid: A, message: 'x'.repeat(2001) }));
  await assertFails(db.doc('feedback/f4').set({ uid: B, message: 'spoof' }));
});

test('return_series enforces non-negative integer last_seq; invoice_links is server-only', async () => {
  const db = as(A);
  await assertSucceeds(db.doc('shops/sA/return_series/2026-27_SR').set({ last_seq: 1 }));
  await assertFails(db.doc('shops/sA/return_series/2026-27_SR').set({ last_seq: -1 }));
  await assertFails(db.doc('invoice_links/l1').get());
  await assertFails(db.doc('invoice_links/l1').set({ status: 'ACTIVE' }));
});

test('new user without profile, profile without shopId, first shop creation, and admin list', async () => {
  const noProfileDb = as('no-profile-uid');
  await assertSucceeds(noProfileDb.doc('users/no-profile-uid').get());
  // Missing shop must deny cleanly without a Null value evaluation error
  await assertFails(noProfileDb.doc('shops/non-existent-shop').get());

  await env.withSecurityRulesDisabled(async ctx => {
    await ctx.firestore().doc('users/no-shop-uid').set({ role: 'OWNER', email: 'noshop@x.in', created_at: now });
  });
  const noShopDb = as('no-shop-uid');
  await assertSucceeds(noShopDb.doc('users/no-shop-uid').get());
  await assertFails(noShopDb.doc('shops/missing-shop').get());

  // New user creating their first shop
  const firstShopDb = as('first-shop-uid');
  const batch = firstShopDb.batch();
  batch.set(firstShopDb.doc('shops/sFirst'), { ...shop('first-shop-uid', 'PENDING'), gstin: '29AAACB1234C1Z5' });
  batch.set(firstShopDb.doc('users/first-shop-uid'), { shop_id: 'sFirst', role: 'OWNER', email: 'first@x.in', created_at: now });
  await assertSucceeds(batch.commit());

  // Admin reading the shop list
  await assertSucceeds(as(ADMIN, { admin: true, adminRole: 'super_admin' }).collection('shops').get());
});

// ---------------- adminInvites/adminMembers ----------------

test('adminInvites: create invite, accept as verified email, reject wrong/unverified/expired/reused', async () => {
  const superAdmin = as(ADMIN, { admin: true, adminRole: 'super_admin', email: 'super@x.in', email_verified: true });
  const invitedEmail = 'staff@shop.in';
  await assertSucceeds(superAdmin.doc(`adminInvites/${invitedEmail}`).set({
    email: invitedEmail, role: 'support', invited_by_uid: ADMIN, created_at: now
  }));

  // Wrong email & unverified email are denied
  const wrongUser = as('wrong-uid', { email: 'other@shop.in', email_verified: true });
  await assertFails(wrongUser.doc(`adminInvites/${invitedEmail}`).get());
  await assertFails(wrongUser.doc('adminMembers/wrong-uid').set({ uid: 'wrong-uid', email: 'other@shop.in', role: 'support' }));

  const unverifiedUser = as('unverified-uid', { email: invitedEmail, email_verified: false });
  await assertFails(unverifiedUser.doc(`adminInvites/${invitedEmail}`).get());
  await assertFails(unverifiedUser.doc('adminMembers/unverified-uid').set({ uid: 'unverified-uid', email: invitedEmail, role: 'support' }));

  // Invited verified user accepts invite and marks it used in a batch
  const invitedDb = as('invited-uid', { email: invitedEmail, email_verified: true });
  await assertSucceeds(invitedDb.doc(`adminInvites/${invitedEmail}`).get());
  const acceptBatch = invitedDb.batch();
  acceptBatch.set(invitedDb.doc('adminMembers/invited-uid'), { uid: 'invited-uid', email: invitedEmail, role: 'support', active: true });
  acceptBatch.update(invitedDb.doc(`adminInvites/${invitedEmail}`), { used_at: now, used_by_uid: 'invited-uid' });
  await assertSucceeds(acceptBatch.commit());

  // Reused invite is denied
  const secondUid = as('second-uid', { email: invitedEmail, email_verified: true });
  await assertFails(secondUid.doc('adminMembers/second-uid').set({ uid: 'second-uid', email: invitedEmail, role: 'support' }));

  // Expired invite is denied
  const expEmail = 'expired@shop.in';
  await assertSucceeds(superAdmin.doc(`adminInvites/${expEmail}`).set({
    email: expEmail, role: 'viewer', expires_at: new Date(Date.now() - 60_000), created_at: now
  }));
  const expUser = as('exp-uid', { email: expEmail, email_verified: true });
  await assertFails(expUser.doc('adminMembers/exp-uid').set({ uid: 'exp-uid', email: expEmail, role: 'viewer' }));
});

// ---------------- admin team: super admin email, trustees, members ----------------

test('super admin by verified email; trustee adds members; invites are role-bound', async () => {
  const sup = as('super-uid', { email: 'muzamilmohammadk@gmail.com', email_verified: true });
  const fake = as('fake-uid', { email: 'muzamilmohammadk@gmail.com', email_verified: false });
  await assertSucceeds(sup.collection('shops').get());
  await assertSucceeds(sup.doc('shops/sA/bills/b1').get());
  await assertFails(fake.collection('shops').get());

  // super admin invites a trustee; trustee joins with a verified email
  await assertSucceeds(sup.doc('adminInvites/t@x.in').set({ email: 't@x.in', role: 'trustee', invited_by_uid: 'super-uid', created_at: now }));
  await assertFails(sup.doc('adminInvites/muzamilmohammadk@gmail.com').set({ email: 'muzamilmohammadk@gmail.com', role: 'trustee' }));
  const unverified = as('t-uid', { email: 't@x.in', email_verified: false });
  await assertFails(unverified.doc('adminMembers/t-uid').set({ email: 't@x.in', role: 'trustee', active: true }));
  const trustee = as('t-uid', { email: 't@x.in', email_verified: true });
  await assertFails(trustee.doc('adminMembers/t-uid').set({ email: 't@x.in', role: 'super_admin', active: true }));
  await assertSucceeds(trustee.doc('adminMembers/t-uid').set({ email: 't@x.in', role: 'trustee', active: true }));
  await assertSucceeds(trustee.collection('shops').get());

  // trustee may add support / viewer, never another trustee or super admin
  await assertSucceeds(trustee.doc('adminInvites/v@x.in').set({ email: 'v@x.in', role: 'viewer' }));
  await assertFails(trustee.doc('adminInvites/t2@x.in').set({ email: 't2@x.in', role: 'trustee' }));
  await assertFails(trustee.doc('adminInvites/s2@x.in').set({ email: 's2@x.in', role: 'super_admin' }));

  // viewer joins, can read but not approve or invite
  const viewer = as('v-uid', { email: 'v@x.in', email_verified: true });
  await assertSucceeds(viewer.doc('adminMembers/v-uid').set({ email: 'v@x.in', role: 'viewer', active: true }));
  await assertSucceeds(viewer.doc('shops/sA/bills/b1').get());
  await assertFails(viewer.doc('shops/sP').update({ status: 'APPROVED', verified_by: 'v', verified_at: now, updated_at: now }));
  await assertFails(viewer.doc('adminInvites/x@x.in').set({ email: 'x@x.in', role: 'viewer' }));
  // trustee removes the viewer; the viewer loses access
  await assertSucceeds(trustee.doc('adminMembers/v-uid').delete());
  await assertFails(viewer.collection('shops').get());
  // a trustee cannot remove another trustee; super admin can
  await assertFails(trustee.doc('adminMembers/t-uid').update({ role: 'support' }));
  await assertSucceeds(sup.doc('adminMembers/t-uid').delete());
});

test('missing shop/membership docs and partial adminMembers docs deny cleanly without evaluation error', async () => {
  const newUser = as('brand-new-uid', { email: 'new@x.in', email_verified: true });
  const cols = ['bills', 'payments', 'parties', 'stockMovements', 'returns'];
  await assertFails(newUser.doc('shops/nonexistent-shop').get());
  for (const col of cols) {
    await assertFails(newUser.collection(`shops/nonexistent-shop/${col}`).get());
    await assertFails(newUser.collection(`shops/sP/${col}`).get()); // PENDING shop
  }

  // Partial adminMembers doc without `role` must evaluate to false, not throw.
  await env.withSecurityRulesDisabled(async ctx => {
    await ctx.firestore().doc('adminMembers/brand-new-uid').set({ active: true });
  });
  await assertFails(newUser.doc('shops/sA').get());
  for (const col of cols) {
    await assertFails(newUser.collection(`shops/sA/${col}`).get());
  }

  // Approved owner can read/list all 5 collections; other user & unauthenticated are denied.
  for (const col of cols) {
    await assertSucceeds(as(A).collection(`shops/sA/${col}`).get());
    await assertFails(as(B).collection(`shops/sA/${col}`).get());
    await assertFails(env.unauthenticatedContext().firestore().collection(`shops/sA/${col}`).get());
  }
});

// ---------------- subscription, test shop, adminShopMeta & audit ----------------

test('super admin can update subscription, test-shop mode, entitlements and adminShopMeta; viewer and owner cannot', async () => {
  const sup = as('sup-1', { admin: true, adminRole: 'super_admin' });
  const viewer = as('view-1', { admin: true, adminRole: 'viewer' });
  const ownerA = as(A);

  // Owner cannot enable test-shop mode, feature overrides, or entitlements before super admin sets them
  await assertFails(ownerA.doc('shops/sA').update({ is_test_shop: true }));
  await assertFails(ownerA.doc('shops/sA').update({ feature_overrides: { ocr_scan: true } }));
  await assertFails(ownerA.doc('shops/sA').update({ feature_entitlements: { ocr_scan: { effective_enabled: true } } }));

  // Super admin updates subscription, feature_entitlements, feature_overrides, is_test_shop
  await assertSucceeds(sup.doc('shops/sA').update({
    plan: 'PRO',
    is_test_shop: true,
    subscription: { plan_id: 'PRO', subscription_status: 'ACTIVE' },
    feature_overrides: { ocr_scan: true },
    feature_entitlements: { ocr_scan: { effective_enabled: true } },
    feature_flags: { ocr_scan: true },
    updated_at: now,
    updated_by: 'sup-1'
  }));
  await assertSucceeds(sup.doc('adminShopMeta/sA').set({ admin_notes: 'VIP test shop', updated_at: now, updated_by: 'sup-1' }));
  await assertSucceeds(sup.doc('adminShopMeta/sA').get());

  // Viewer can read adminShopMeta but cannot write it or update shop subscription
  await assertSucceeds(viewer.doc('adminShopMeta/sA').get());
  await assertFails(viewer.doc('adminShopMeta/sA').set({ admin_notes: 'hacked' }));
  await assertFails(viewer.doc('shops/sA').update({ plan: 'FREE', is_test_shop: false, updated_at: now }));

  // Support admin cannot update subscription, test-shop flag, or entitlements directly
  const support = as('sup-2', { admin: true, adminRole: 'support' });
  await assertFails(support.doc('shops/sA').update({ plan: 'ENTERPRISE', is_test_shop: true, updated_at: now }));

  // Owner cannot read adminShopMeta or modify subscription, test flag, entitlements, or status
  await assertFails(ownerA.doc('adminShopMeta/sA').get());
  await assertFails(ownerA.doc('adminShopMeta/sA').set({ admin_notes: 'self' }));
  await assertFails(ownerA.doc('shops/sA').update({ plan: 'ENTERPRISE' }));
  await assertFails(ownerA.doc('shops/sA').update({ subscription: { plan_id: 'ENTERPRISE' } }));
  await assertFails(ownerA.doc('shops/sA').update({ is_test_shop: false }));
  await assertFails(ownerA.doc('shops/sA').update({ feature_entitlements: { ocr_scan: { effective_enabled: false }, stock_management: { effective_enabled: false } } }));
  await assertFails(ownerA.doc('shops/sA').update({ feature_overrides: { ocr_scan: false, stock_management: true } }));
  await assertFails(ownerA.doc('shops/sA').update({ status: 'SUSPENDED' }));
});

test('test shop bypasses feature restrictions when approved, while suspended/unapproved test shops and restricted Free shops remain blocked', async () => {
  await env.withSecurityRulesDisabled(async ctx => {
    const db = ctx.firestore();
    // Normal FREE shop with stock_management and job_work_billing disabled
    await db.doc('shops/sA').update({
      plan: 'FREE',
      is_test_shop: false,
      subscription: { plan_id: 'FREE', subscription_status: 'ACTIVE' },
      feature_entitlements: {
        stock_management: { effective_enabled: false },
        job_work_billing: { effective_enabled: false }
      },
      feature_flags: { stock_management: false, job_work_billing: false }
    });
    // Test shop on FREE plan with disabled flags -> test mode unlocks features
    await db.doc('shops/sB').update({
      plan: 'FREE',
      is_test_shop: true,
      subscription: { plan_id: 'FREE', subscription_status: 'EXPIRED' },
      feature_entitlements: {
        stock_management: { effective_enabled: false },
        job_work_billing: { effective_enabled: false }
      },
      feature_flags: { stock_management: false, job_work_billing: false }
    });
    // Pending test shop
    await db.doc('shops/sP').update({ is_test_shop: true });
  });

  // Normal restricted shop is blocked from stockMovements and JOB_WORK bills
  await assertFails(as(A).doc('shops/sA/stockMovements/m1').set({ item_name: 'Silk', qty: 1 }));
  await assertFails(as(A).doc('shops/sA/bills/jw1').set(bill('JOB_WORK', 10)));

  // Approved test shop bypasses plan/feature restrictions
  await assertSucceeds(as(B).doc('shops/sB/stockMovements/m1').set({ item_name: 'Silk', qty: 1 }));
  await assertSucceeds(as(B).doc('shops/sB/bills/jw1').set(bill('JOB_WORK', 10)));

  // Pending test shop is still blocked by approval gate
  await assertFails(as(P).doc('shops/sP/stockMovements/m1').set({ item_name: 'Silk', qty: 1 }));
  await assertFails(as(P).doc('shops/sP/bills/jw1').set(bill('JOB_WORK', 10)));

  // Suspending test shop immediately blocks writes
  await env.withSecurityRulesDisabled(async ctx => {
    await ctx.firestore().doc('shops/sB').update({ status: 'SUSPENDED' });
  });
  await assertFails(as(B).doc('shops/sB/stockMovements/m2').set({ item_name: 'Silk', qty: 1 }));
  await assertFails(as(B).doc('shops/sB/bills/jw2').set(bill('SALE', 11)));
});

test('adminAudit is append-only for admins and inaccessible to shop owners', async () => {
  const sup = as('sup-1', { admin: true, adminRole: 'super_admin' });
  const ownerA = as(A);

  await assertSucceeds(sup.doc('adminAudit/a1').set({
    admin_uid: 'sup-1',
    action: 'SHOP_SETTINGS_UPDATED',
    target_shop_id: 'sA',
    created_at: now
  }));
  await assertSucceeds(sup.doc('adminAudit/a1').get());
  await assertFails(sup.doc('adminAudit/a1').update({ action: 'TAMPERED' }));
  await assertFails(sup.doc('adminAudit/a1').delete());
  await assertFails(ownerA.doc('adminAudit/a1').get());
  await assertFails(ownerA.doc('adminAudit/a2').set({ admin_uid: A, action: 'FORGED' }));
});

// ---------------- inter-shop bill exchange ----------------

const validExchange = (overrides = {}) => ({
  exchange_id: 'sA__b1',
  seller_shop_id: 'sA',
  buyer_shop_id: 'sB',
  seller_uid: A,
  seller_shop_name_snapshot: `Shop ${A}`,
  seller_gstin_snapshot: '37AAACH7409R1Z0',
  seller_address_snapshot: 'a',
  seller_state_snapshot: 'Andhra Pradesh',
  seller_state_code_snapshot: '37',
  buyer_shop_name_snapshot: `Shop ${B}`,
  buyer_gstin_snapshot: '37AAACH7409R1Z0',
  buyer_address_snapshot: 'a',
  buyer_state_snapshot: 'Andhra Pradesh',
  buyer_state_code_snapshot: '37',
  original_invoice_id: 'b1',
  original_invoice_number: 'INV-1',
  invoice_no_num: 1,
  invoice_prefix: 'INV-',
  invoice_date: '2026-12-20',
  due_date: null,
  payment_terms: null,
  invoice_snapshot: {
    items: [{ name: 'Saree', qty: 2, rate: 100000, line_total: 200000 }],
    gst_bp: 500,
    tax_mode: 'INTRA',
    subtotal: 200000,
    discount_total: 0,
    taxable_amount: 200000,
    cgst: 5000,
    sgst: 5000,
    igst: 0,
    other_charges: 0,
    round_off: 0,
    grand_total: 210000,
    notes: null
  },
  invoice_total: 210000,
  status: 'PENDING_ACCEPTANCE',
  sent_at: now,
  delivered_at: now,
  accepted_at: null,
  accepted_by: null,
  rejected_at: null,
  rejected_by: null,
  rejection_reason: null,
  dispute_details: null,
  cancelled_at: null,
  cancelled_by: null,
  cancellation_reason: null,
  purchase_entry_id: null,
  schema_version: 1,
  ...overrides
});

test('shopDirectory allows owner sync with matching shop fields and blocks spoofing', async () => {
  const dbA = as(A);
  const dbB = as(B);

  await assertSucceeds(dbA.doc('shopDirectory/sA').set({
    shop_id: 'sA',
    name: `Shop ${A}`,
    gstin: '37AAACH7409R1Z0',
    address: 'a',
    state: 'Andhra Pradesh',
    state_code: '37',
    pin_code: '522001',
    status: 'APPROVED',
    updated_at: now
  }));
  await assertSucceeds(dbB.doc('shopDirectory/sA').get());

  // Cannot spoof another shop's directory entry or mismatched GSTIN
  await assertFails(dbB.doc('shopDirectory/sA').set({
    shop_id: 'sA', name: 'Fake', gstin: '37AAACH7409R1Z0', address: 'a',
    state: 'Andhra Pradesh', state_code: '37', status: 'APPROVED', updated_at: now
  }));
  await assertFails(dbA.doc('shopDirectory/sA').set({
    shop_id: 'sA', name: `Shop ${A}`, gstin: '27AAACR5055K1Z7', address: 'a',
    state: 'Maharashtra', state_code: '27', status: 'APPROVED', updated_at: now
  }));
  await assertFails(dbA.doc('shopDirectory/sA').delete());
});

test('interShopInvoices blocks direct client creation and enforces isolation and atomic acceptance', async () => {
  const dbA = as(A);
  const dbB = as(B);
  const dbC = as('user-c');

  // Direct client creation of exchange docs is blocked (must go through deliverInterShopInvoice backend)
  await assertFails(dbA.doc('interShopInvoices/sA__b1').set(validExchange({ buyer_shop_id: 'sA' })));
  await assertFails(dbA.doc('interShopInvoices/sA__b1').set(validExchange({ buyer_shop_id: 'sP' })));
  await assertFails(dbA.doc('interShopInvoices/sA__b1').set(validExchange()));

  // Seed exchange record as trusted backend Admin SDK
  await env.withSecurityRulesDisabled(async ctx => {
    await ctx.firestore().doc('interShopInvoices/sA__b1').set(validExchange());
  });

  // Clients cannot forge SENT events directly; non-SENT participant events are append-only
  await assertFails(dbA.doc('interShopInvoices/sA__b1/events/e1').set({
    id: 'e1', type: 'SENT', actor_uid: A, actor_shop_id: 'sA', note: 'Forged', at: now
  }));
  await assertSucceeds(dbB.doc('interShopInvoices/sA__b1/events/e2').set({
    id: 'e2', type: 'DELIVERED', actor_uid: B, actor_shop_id: 'sB', note: 'Viewed', at: now
  }));
  await assertFails(dbB.doc('interShopInvoices/sA__b1/events/e2').update({ note: 'Tamper' }));
  await assertFails(dbB.doc('interShopInvoices/sA__b1/events/e2').delete());

  // Unrelated shop cannot read or update
  await assertFails(dbC.doc('interShopInvoices/sA__b1').get());
  await assertFails(dbC.doc('interShopInvoices/sA__b1').update({ status: 'REJECTED', rejection_reason: 'Hack' }));

  // Buyer cannot accept without atomically creating purchase bill
  await assertFails(dbB.doc('interShopInvoices/sA__b1').update({
    status: 'ACCEPTED', accepted_at: now, accepted_by: B, purchase_entry_id: 'pur1'
  }));

  // Buyer can accept atomically with PURCHASE bill creation
  const batch = dbB.batch();
  batch.set(dbB.doc('shops/sB/bills/pur1'), bill('PURCHASE', 1, { party_type: 'SUPPLIER', exchange_id: 'sA__b1' }));
  batch.update(dbB.doc('interShopInvoices/sA__b1'), {
    status: 'ACCEPTED', accepted_at: now, accepted_by: B, purchase_entry_id: 'pur1'
  });
  await assertSucceeds(batch.commit());

  // Duplicate acceptance or seller cancellation after acceptance is rejected
  await assertFails(dbB.doc('interShopInvoices/sA__b1').update({
    status: 'REJECTED', rejected_at: now, rejected_by: B, rejection_reason: 'Too late'
  }));
  await assertFails(dbA.doc('interShopInvoices/sA__b1').update({
    status: 'CANCELLED', cancelled_at: now, cancelled_by: A, cancellation_reason: 'Cancel'
  }));
});

test('interShopInvoices allows existence check on non-existent doc for signed-in users and blocks unauthenticated', async () => {
  const dbA = as(A);
  const anon = env.unauthenticatedContext().firestore();
  await assertSucceeds(dbA.doc('interShopInvoices/sA__doesnotexist').get());
  await assertFails(anon.doc('interShopInvoices/sA__doesnotexist').get());
});

test('gstinRegistry is backend-controlled and read-only to admins', async () => {
  const dbA = as(A);
  const sup = as('sup-1', { admin: true, adminRole: 'super_admin' });
  await env.withSecurityRulesDisabled(async ctx => {
    await ctx.firestore().doc('gstinRegistry/37AAACH7409R1Z0').set({
      gstin: '37AAACH7409R1Z0', shop_id: 'sA', registration_status: 'APPROVED', created_at: now, updated_at: now
    });
  });

  await assertFails(dbA.doc('gstinRegistry/37AAACH7409R1Z0').get());
  await assertFails(dbA.doc('gstinRegistry/37AAACH7409R1Z0').set({ gstin: '37AAACH7409R1Z0', shop_id: 'sB' }));
  await assertSucceeds(sup.doc('gstinRegistry/37AAACH7409R1Z0').get());
  await assertFails(sup.doc('gstinRegistry/37AAACH7409R1Z0').set({ gstin: '37AAACH7409R1Z0', shop_id: 'sB' }));
});

test('shop owner can save valid bank_details in settings/invoice; invalid details and other shops are rejected', async () => {
  const dbA = as(A);
  const dbB = as(B);
  const dbP = as(P);
  const anon = env.unauthenticatedContext().firestore();

  const validBank = {
    bank_name: 'State Bank of India',
    branch: 'Dharmavaram Main',
    account_holder_name: 'Krishna Silks',
    account_number: '123456789012',
    ifsc_code: 'SBIN0001234',
    updated_at: now
  };

  // Owner A can write and read their own shop's invoice bank_details
  await assertSucceeds(dbA.doc('shops/sA/settings/invoice').set({ bank_details: validBank }, { merge: true }));
  await assertSucceeds(dbA.doc('shops/sA/settings/invoice').get());

  // Invalid IFSC or account number is rejected
  await assertFails(dbA.doc('shops/sA/settings/invoice').set({
    bank_details: { ...validBank, ifsc_code: 'BADIFSC' }
  }, { merge: true }));
  await assertFails(dbA.doc('shops/sA/settings/invoice').set({
    bank_details: { ...validBank, account_number: '12345' }
  }, { merge: true }));

  // Other shop, unapproved shop, and signed-out user cannot read or write Shop A's bank_details
  await assertFails(dbB.doc('shops/sA/settings/invoice').get());
  await assertFails(dbB.doc('shops/sA/settings/invoice').set({ bank_details: validBank }, { merge: true }));
  await assertFails(dbP.doc('shops/sP/settings/invoice').set({ bank_details: validBank }, { merge: true }));
  await assertFails(anon.doc('shops/sA/settings/invoice').get());
});

test('shop owner can update permitted Shop Profile fields; protected fields and cross-shop access are blocked', async () => {
  const dbA = as(A);
  const dbB = as(B);

  // Owner A can update permitted profile fields
  await assertSucceeds(dbA.doc('shops/sA').update({
    display_name: 'Shop A Silks',
    business_username: 'shop_a_silks',
    business_category: 'Silk & Sarees',
    description: 'Handwoven silk sarees',
    established_year: 1998,
    locations_count: 2,
    city: 'Dharmavaram',
    profile_visibility: 'PRIVATE',
    updated_at: now
  }));

  // Owner A cannot modify protected GSTIN, legal name, state_code, or approval status
  await assertFails(dbA.doc('shops/sA').update({ gstin: '27AAACR5055K1Z1' }));
  await assertFails(dbA.doc('shops/sA').update({ name: 'Forged Legal Name' }));
  await assertFails(dbA.doc('shops/sA').update({ status: 'SUSPENDED' }));
  await assertFails(dbA.doc('shops/sA').update({ verified_at: now }));

  // Invalid established_year or gallery > 6 is rejected
  await assertFails(dbA.doc('shops/sA').update({ established_year: 1800 }));
  await assertFails(dbA.doc('shops/sA').update({
    gallery: [1, 2, 3, 4, 5, 6, 7].map(i => ({ id: String(i), url: 'https://x.test/a.jpg', uploaded_at: now }))
  }));

  // Shop B cannot read or update Shop A's private profile
  await assertFails(dbB.doc('shops/sA').get());
  await assertFails(dbB.doc('shops/sA').update({ display_name: 'Hijacked' }));
});

test('owner can update HSN/SAC on active SALE bill with audit metadata without altering totals; PURCHASE and totals tampering rejected', async () => {
  const dbA = as(A);
  const dbB = as(B);

  const bSale = dbA.batch();
  bSale.set(dbA.doc('shops/sA/bills/hsnSale1'), bill('SALE', 501));
  bSale.set(dbA.doc('shops/sA/saleInvoices/501'), { bill_id: 'hsnSale1', invoice_no: 501, created_at: now });
  await assertSucceeds(bSale.commit());

  await assertSucceeds(dbA.doc('shops/sA/bills/hsnPur1').set(bill('PURCHASE', 502, { party_type: 'SUPPLIER' })));

  // Valid HSN/SAC update on SALE bill
  await assertSucceeds(dbA.doc('shops/sA/bills/hsnSale1').update({
    items: [{ name: 'Saree', qty: 2, rate: 100000, line_total: 200000, hsn_code: '5007' }],
    last_hsn_edit: { edited_by: A, edited_at: now, changes: [{ index: 0, from: null, to: '5007' }] },
    updated_at: now
  }));

  // Cannot alter totals or tax alongside HSN edit
  await assertFails(dbA.doc('shops/sA/bills/hsnSale1').update({
    items: [{ name: 'Saree', qty: 2, rate: 100000, line_total: 200000, hsn_code: '5407' }],
    grand_total: 1000,
    last_hsn_edit: { edited_by: A, edited_at: now },
    updated_at: now
  }));

  // Cannot edit items on PURCHASE bill or another shop's SALE bill
  await assertFails(dbA.doc('shops/sA/bills/hsnPur1').update({
    items: [{ name: 'Saree', qty: 2, rate: 100000, line_total: 200000, hsn_code: '5007' }],
    last_hsn_edit: { edited_by: A, edited_at: now },
    updated_at: now
  }));
  await assertFails(dbB.doc('shops/sA/bills/hsnSale1').update({
    items: [{ name: 'Saree', qty: 2, rate: 100000, line_total: 200000, hsn_code: '5007' }],
    last_hsn_edit: { edited_by: B, edited_at: now },
    updated_at: now
  }));
});
