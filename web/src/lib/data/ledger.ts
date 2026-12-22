// Write side: parties, bills, payments, returns, settings — Firestore implementation.
// Every financial change is one Firestore transaction: the bill's cached totals,
// the payment/return record and an audit row are written together, and
// firestore.rules re-checks the arithmetic.
import {
  collection, deleteDoc, doc, getCountFromServer, getDoc, getDocs, query, runTransaction, serverTimestamp, setDoc, updateDoc, where, writeBatch
} from 'firebase/firestore';
import {
  CreateBillPayload, CreatePartyPayload, InvoiceSettings, NotificationSettings, AppPreferences,
  Party, PaymentDirection, PaymentPayload, ReturnPayload, Shop, ShopPartnerRole, ShopSettingsData, UpdatePartyPayload,
  UpdateShopProfilePayload, UpdateGSTSettingsPayload, computeTax, computeReturn,
  normalizeInvoice, normalizePhone, validateGSTIN, getStateCodeByName, validatePayment,
  validateInitialPayment, computeInitialPaymentSummary,
  validatePolishReceive, wouldVoidCauseNegative, allocatePolishPayments, TallyMovementKind,
  StockMovementType, PolishingStatus, validateShopProfileUpdate, validateHsnSacCode
} from '@yorbalance/shared';
import { auth, db } from '../firebase';
import { cache } from './cache';
import { AppError, todayIST } from './util';
import { shopFromDoc } from './session';

const col = (shopId: string, name: string) => collection(db, 'shops', shopId, name);
const ref = (shopId: string, name: string, id: string) => doc(db, 'shops', shopId, name, id);

type Setter = { set(r: ReturnType<typeof doc>, data: Record<string, unknown>): unknown };
function audit(tx: Setter, shopId: string, entity: string, entityId: string,
  action: string, before: unknown, after: unknown) {
  tx.set(doc(col(shopId, 'audit')), {
    actor_uid: auth.currentUser!.uid, entity, entity_id: entityId, action,
    before: before ?? null, after: after ?? null, at: serverTimestamp()
  });
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
function requireDate(v: string | null | undefined, field: string) {
  if (!v || !DATE_RE.test(v)) throw new AppError('Please pick a date', 'VALIDATION_ERROR', { [field]: 'Date is required' });
}

// ---------------- Parties ----------------

function cleanParty(p: CreatePartyPayload | UpdatePartyPayload, partial: boolean) {
  const fields: Record<string, string> = {};
  const out: Record<string, unknown> = {};
  if (!partial || p.name !== undefined) {
    if (!p.name?.trim()) fields.name = 'Shop / business name is required'; else out.name = p.name.trim();
  }
  if (!partial || p.owner_name !== undefined) {
    if (!p.owner_name?.trim()) {
      if (p.type === 'ARTISAN' && p.name?.trim()) {
        out.owner_name = p.name.trim();
      } else {
        fields.owner_name = 'Owner name is required';
      }
    } else {
      out.owner_name = p.owner_name.trim();
    }
  }
  if (!partial || p.type !== undefined) out.type = p.type;
  if (!partial || p.phone !== undefined) {
    const ph = normalizePhone(p.phone ?? '');
    if (!ph) fields.phone = 'Enter a 10-digit mobile number'; else out.phone = ph;
  }
  if (p.additional_phones !== undefined) {
    const extra: string[] = [];
    p.additional_phones.filter(x => x.trim()).forEach((x, i) => {
      const n = normalizePhone(x);
      if (!n) fields[`additional_phones.${i}`] = 'Enter a 10-digit mobile number'; else extra.push(n);
    });
    out.additional_phones = extra;
  }
  if (p.gstin !== undefined) {
    const g = (p.gstin ?? '').trim().toUpperCase();
    if (g) {
      const v = validateGSTIN(g);
      if (!v.valid) fields.gstin = v.error ?? 'GSTIN is not valid';
      else { out.gstin = g; out.state_code = v.stateCode; }
    } else out.gstin = null;
  }
  if (p.address !== undefined) {
    if (p.type === 'ARTISAN' && !p.address.trim()) {
      fields.address = 'Address is required for weavers';
    } else {
      out.address = p.address.trim();
    }
  } else if (!partial && p.type === 'ARTISAN') {
    fields.address = 'Address is required for weavers';
  }
  if (p.state !== undefined) {
    out.state = p.state.trim();
    if (!out.state_code) out.state_code = p.state_code || getStateCodeByName(p.state) || '';
  }
  if (p.pin_code !== undefined) out.pin_code = p.pin_code.trim();
  if (p.notes !== undefined) out.notes = p.notes?.trim() || null;
  if (!partial || p.loom_type !== undefined) out.loom_type = p.loom_type || 'HANDLOOM';
  if (!partial || p.looms_count !== undefined) out.looms_count = Math.max(1, Math.floor(p.looms_count || 1));
  if (Object.keys(fields).length) throw new AppError('Please correct the highlighted fields', 'VALIDATION_ERROR', fields);
  return out;
}

export async function createParty(shopId: string, payload: CreatePartyPayload): Promise<Party> {
  const data = cleanParty(payload, false);
  const r = doc(col(shopId, 'parties'));
  const batch = writeBatch(db);
  batch.set(r, { ...data, joined_on: todayIST(), created_at: serverTimestamp(), updated_at: serverTimestamp() });
  audit(batch, shopId, 'party', r.id, 'CREATE', null, data);
  await batch.commit();
  await cache.ready(shopId);
  return cache.parties().find(p => p.id === r.id)!;
}

export async function updateParty(shopId: string, partyId: string, payload: UpdatePartyPayload): Promise<Party> {
  const before = cache.rawParty(partyId);
  if (!before) throw new AppError('Party not found', 'NOT_FOUND', undefined, 404);
  const data = cleanParty(payload, true);
  const batch = writeBatch(db);
  batch.update(ref(shopId, 'parties', partyId), { ...data, updated_at: serverTimestamp() });
  audit(batch, shopId, 'party', partyId, 'UPDATE', before, data);
  await batch.commit();
  return cache.parties().find(p => p.id === partyId)!;
}

/**
 * Soft delete (§7.5): allowed only when no bill of this party has money open
 * (amount due > 0, or a credit < 0). Financial history is never deleted: bills keep
 * the party name and stay in History and reports.
 */
export async function deleteParty(shopId: string, partyId: string) {
  const p = cache.rawParty(partyId);
  const open = cache.rawBills().filter(b => b.party_id === partyId && b.amount_due !== 0);
  if (open.length) {
    throw new AppError('This party still has money pending or a credit. Settle it first.', 'PARTY_HAS_OPEN_DUES', undefined, 409);
  }
  const hasBills = cache.rawBills().some(b => b.party_id === partyId);
  if (p?.type === 'ARTISAN' && hasBills) {
    throw new AppError('Cannot delete this artisan: they have recorded bills. Clear them before removing.', 'WEAVER_HAS_TRANSACTIONS', undefined, 409);
  }
  const batch = writeBatch(db);
  batch.update(ref(shopId, 'parties', partyId), { deleted_at: serverTimestamp(), updated_at: serverTimestamp() });
  audit(batch, shopId, 'party', partyId, 'DELETE', null, null);
  await batch.commit();
}

// ---------------- Bills ----------------

/** A digits-only bill number for auto-created bills (createBill accepts digits only). */
function autoBillNo(): string {
  return String(Date.now()).slice(-9);
}

/** Split a typed bill number like "RM-0042" or "INV/12" into prefix + digits for createBill. */
function splitBillNo(raw: string | null | undefined): { invoice_no: string; invoice_prefix?: string } {
  const t = (raw ?? '').trim();
  const m = /^(.*?)(\d+)$/.exec(t);
  if (!m || !m[2].replace(/^0+/, '')) return { invoice_no: autoBillNo() };
  return m[1] ? { invoice_no: m[2], invoice_prefix: m[1] } : { invoice_no: m[2] };
}

/** One bill line for a weight-based item: qty 1, rate = exact total, so the bill equals kg × rate. */
function kgBillLine(name: string, qtyKg: number, totalPaise: number, hsn?: string | null) {
  return { name: `${name} (${Number(qtyKg.toFixed(3))} kg)`, qty: 1, rate: Math.round(totalPaise), hsn_code: hsn?.trim() || null };
}

export function nextSaleInvoiceNo(): number {
  const max = cache.rawBills().filter(b => b.kind === 'SALE').reduce((m, b) => Math.max(m, b.invoice_no), 0);
  return max + 1;
}

export async function isSaleInvoiceFree(shopId: string, raw: string): Promise<boolean> {
  const n = normalizeInvoice(raw);
  if (!n) return false;
  const lockSnap = await getDoc(ref(shopId, 'saleInvoices', String(n)));
  if (!lockSnap.exists()) return true;
  const billId = lockSnap.data()?.bill_id;
  if (typeof billId !== 'string' || !billId) return false;
  const billSnap = await getDoc(ref(shopId, 'bills', billId));
  if (!billSnap.exists()) return true;
  const b = billSnap.data();
  return Boolean(b.deleted_at) && Number(b.paid_total ?? 0) === 0 && Number(b.returned_total ?? 0) === 0;
}

export async function createBill(shop: Shop, payload: CreateBillPayload) {
  const fields: Record<string, string> = {};
  const invoiceNo = normalizeInvoice(payload.invoice_no);
  if (!invoiceNo) fields.invoice_no = 'Invoice number must be digits and not zero';
  requireDate(payload.bill_date, 'bill_date');
  const isJobWork = payload.kind === 'JOB_WORK';
  const items = payload.items.filter(i => i.name.trim() || i.qty || i.rate || i.hsn_code?.trim());
  if (!items.length) fields.items = 'Add at least one item';
  items.forEach((it, i) => {
    if (!it.name.trim()) fields[`items.${i}.name`] = 'Item name is required';
    if (!(it.qty > 0) || !Number.isInteger(it.qty)) fields[`items.${i}.qty`] = 'Quantity must be 1 or more';
    if (!(it.rate >= 0) || !Number.isInteger(it.rate)) fields[`items.${i}.rate`] = 'Enter a valid rate';
    if (!isJobWork && it.hsn_code && it.hsn_code.trim()) {
      const h = it.hsn_code.trim();
      if (!/^\d{4,8}$/.test(h)) fields[`items.${i}.hsn_code`] = 'HSN / SAC must be 4 to 8 digits';
    }
  });
  if (!Number.isInteger(payload.gst_bp) || payload.gst_bp < 0 || payload.gst_bp > 2800) fields.gst_bp = 'Invalid GST rate';
  let party = payload.party_id ? cache.rawParty(payload.party_id) : undefined;
  let customerName = party?.name ?? '';
  let customerPhone = party?.phone ?? '';

  if (isJobWork) {
    customerName = (payload.customer_name || '').trim();
    if (!customerName) fields.customer_name = 'Customer name is required';
    const cleanPhone = (payload.customer_phone || '').replace(/\D/g, '');
    if (cleanPhone.length !== 10) fields.customer_phone = 'Phone number must be 10 digits';
    customerPhone = cleanPhone;
  } else {
    if (!party) fields.party_id = 'Choose a party';
  }

  if (Object.keys(fields).length) throw new AppError('Please correct the highlighted fields', 'VALIDATION_ERROR', fields);

  // Party without GSTIN is treated as same-state (spec §8.6); manual override allowed.
  const partyState = party?.gstin ? party.state_code : shop.state_code;
  const effectiveGstBp = isJobWork ? (payload.gst_bp ?? 0) : payload.gst_bp;
  const tax = computeTax(items.map(i => ({ name: i.name, qty: i.qty, rate: i.rate })), effectiveGstBp, shop.state_code,
    payload.tax_mode_override === 'INTER' ? '__other__' : payload.tax_mode_override === 'INTRA' ? shop.state_code : partyState);

  const initPay = payload.initial_payment ?? null;
  if (initPay && initPay.status !== 'UNPAID') {
    if (!isJobWork) {
      throw new AppError('Initial payment during bill creation is only supported for Job Work bills', 'VALIDATION_ERROR', { payment_status: 'Unsupported for this bill type' });
    }
    const payErrs = validateInitialPayment(initPay, tax.grandTotal);
    if (Object.keys(payErrs).length) {
      throw new AppError('Please correct the highlighted fields', 'VALIDATION_ERROR', payErrs);
    }
  }

  const paySummary = initPay
    ? computeInitialPaymentSummary(initPay.status, tax.grandTotal, initPay.status === 'UNPAID' ? 0 : initPay.amount)
    : { paidTotal: 0, amountDue: tax.grandTotal, billStatus: 'PENDING' as const };
  const hasInitialPayment = Boolean(isJobWork && initPay && initPay.status !== 'UNPAID' && paySummary.paidTotal > 0);
  const payRef = hasInitialPayment ? doc(col(shop.id, 'payments')) : null;

  const billRef = doc(col(shop.id, 'bills'));
  const finalPartyId = isJobWork ? (payload.party_id || `jw_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`) : party!.id;
  const bill: Record<string, unknown> = {
    kind: payload.kind,
    party_id: finalPartyId,
    party_name: isJobWork ? customerName : party!.name,
    party_phone: isJobWork ? customerPhone : (party?.phone ?? null),
    customer_name: isJobWork ? customerName : null,
    customer_phone: isJobWork ? customerPhone : null,
    party_type: 'CUSTOMER',
    invoice_no: invoiceNo!,
    invoice_prefix: payload.invoice_prefix ?? null,
    bill_date: payload.bill_date,
    gst_bp: effectiveGstBp,
    tax_mode: tax.taxMode,
    items: items.map(i => ({
      name: i.name.trim(),
      qty: i.qty,
      rate: i.rate,
      line_total: i.qty * i.rate,
      hsn_code: isJobWork ? null : (i.hsn_code?.trim() || null)
    })),
    hsn_code: null,
    subtotal: tax.subtotal,
    cgst: tax.cgst,
    sgst: tax.sgst,
    igst: tax.igst,
    grand_total: tax.grandTotal,
    paid_total: paySummary.paidTotal,
    returned_total: 0,
    returned_qty: {},
    amount_due: paySummary.amountDue,
    status: paySummary.billStatus,
    ...(payRef ? { last_op: payRef.id } : {}),
    remind_on: payload.remind_on || null,
    remind_lead_days: payload.remind_lead_days ?? null,
    notes: payload.notes?.trim() || null,
    source: payload.source ?? 'MANUAL',
    created_at: serverTimestamp(),
    updated_at: serverTimestamp()
  };

  if (payload.kind === 'SALE') {
    const lockRef = ref(shop.id, 'saleInvoices', String(invoiceNo));
    const lockSnap = await getDoc(lockRef);
    if (lockSnap.exists()) {
      const oldBillId = lockSnap.data()?.bill_id;
      if (typeof oldBillId === 'string' && oldBillId) {
        const oldBillSnap = await getDoc(ref(shop.id, 'bills', oldBillId));
        const ob = oldBillSnap.exists() ? oldBillSnap.data() : null;
        if (!ob || (ob.deleted_at && Number(ob.paid_total ?? 0) === 0 && Number(ob.returned_total ?? 0) === 0)) {
          await deleteDoc(lockRef);
        }
      }
    }
  }

  await runTransaction(db, async tx => {
    if (payload.kind === 'SALE') {
      const lock = ref(shop.id, 'saleInvoices', String(invoiceNo));
      if ((await tx.get(lock)).exists()) {
        throw new AppError(`Invoice ${invoiceNo} is already used. Next free number: ${nextSaleInvoiceNo()}`,
          'DUPLICATE_INVOICE', { invoice_no: 'Already used' }, 409);
      }
      tx.set(lock, { bill_id: billRef.id });
    }
    let initialPayRecord: Record<string, unknown> | null = null;
    if (payRef && initPay && initPay.status !== 'UNPAID') {
      const direction: PaymentDirection = initPay.payment_direction ?? 'OUT';
      const partnerSnap = initPay.partner_name_snapshot?.trim() || (initPay.mode === 'CASH' ? initPay.collected_by.trim() : null);
      const base = {
        bill_id: billRef.id,
        party_id: finalPartyId,
        amount: initPay.amount,
        mode: initPay.mode,
        partner_id: initPay.partner_id ?? null,
        partner_name_snapshot: partnerSnap,
        payment_direction: direction,
        notes: initPay.notes?.trim() || null,
        created_at: serverTimestamp()
      };
      if (initPay.mode === 'CASH') {
        initialPayRecord = {
          ...base,
          payment_date: initPay.paid_on,
          paid_on: initPay.paid_on,
          collected_by: partnerSnap || initPay.collected_by.trim()
        };
      } else if (initPay.mode === 'CHEQUE') {
        initialPayRecord = {
          ...base,
          payment_date: initPay.cheque_date,
          paid_on: initPay.cheque_date,
          cheque_no: initPay.cheque_no?.trim() || null,
          cheque_date: initPay.cheque_date,
          deposit_date: initPay.deposit_date || null,
          clearing_date: initPay.clearing_date || null,
          clearing_status: initPay.clearing_date ? 'CLEARED' : 'PENDING'
        };
      } else {
        const utr = initPay.utr_no.trim().toUpperCase();
        const utrRef = ref(shop.id, 'utrs', utr);
        if ((await tx.get(utrRef)).exists()) {
          throw new AppError('This UTR number is already recorded', 'DUPLICATE_UTR', { payment_utr_no: 'Already used' }, 409);
        }
        tx.set(utrRef, { payment_id: payRef.id });
        initialPayRecord = {
          ...base,
          payment_date: initPay.txn_date,
          paid_on: initPay.txn_date,
          utr_no: utr,
          txn_date: initPay.txn_date
        };
      }
    }
    tx.set(billRef, bill);
    if (payRef && initialPayRecord && initPay && initPay.status !== 'UNPAID') {
      tx.set(payRef, initialPayRecord);
      audit(tx, shop.id, 'payment', payRef.id, 'CREATE', { amount_due: tax.grandTotal }, {
        amount: initPay.amount,
        mode: initPay.mode,
        amount_due: paySummary.amountDue,
        initial_payment: true
      });
    }
    if (payload.kind === 'SALE' || payload.kind === 'PURCHASE') {
      const movKind: TallyMovementKind = payload.kind === 'SALE' ? 'SALE' : 'PURCHASE';
      const sign = payload.kind === 'SALE' ? -1 : 1;
      const refNo = payload.invoice_prefix ? `${payload.invoice_prefix}${invoiceNo}` : String(invoiceNo);
      const billItems = bill.items as { name: string; qty: number; rate: number; hsn_code: string | null }[];
      for (const it of billItems) {
        const movRef = doc(col(shop.id, 'stockMovements'));
        tx.set(movRef, {
          item_name: it.name,
          hsn_code: it.hsn_code ?? null,
          date: payload.bill_date,
          kind: movKind,
          movement_type: payload.kind,
          qty: sign * it.qty,
          rate_paise: it.rate,
          bill_id: billRef.id,
          party_id: finalPartyId,
          party_name: bill.party_name,
          ref_no: refNo,
          status: 'ACTIVE',
          created_at: serverTimestamp()
        });
      }
    }
    audit(tx, shop.id, 'bill', billRef.id, 'CREATE', null, {
      kind: payload.kind,
      invoice_no: invoiceNo,
      grand_total: tax.grandTotal,
      paid_total: paySummary.paidTotal,
      status: paySummary.billStatus
    });
  });
  return { id: billRef.id, ...bill };
}

export async function updateBillReminder(shopId: string, billId: string, remind_on: string | null,
  remind_lead_days: number | null, notes?: string | null) {
  const batch = writeBatch(db);
  const patch: Record<string, unknown> = { remind_on, remind_lead_days, updated_at: serverTimestamp() };
  if (notes !== undefined) patch.notes = notes;
  batch.update(ref(shopId, 'bills', billId), patch);
  audit(batch, shopId, 'bill', billId, 'UPDATE_REMINDER', null, patch);
  await batch.commit();
}

/**
 * Updates item-level HSN/SAC codes on an existing SALE bill without modifying item descriptions,
 * quantities, rates, line totals, or tax amounts. Records actor, timestamp, and before/after audit.
 */
export async function updateSaleBillHsn(
  shopId: string,
  billId: string,
  nextHsnCodes: Array<string | null | undefined>
): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new AppError('Authentication required', 'UNAUTHENTICATED', undefined, 401);

  const billRef = ref(shopId, 'bills', billId);
  const snap = await getDoc(billRef);
  if (!snap.exists()) throw new AppError('Bill not found', 'NOT_FOUND', undefined, 404);
  const data = snap.data()!;
  if (data.deleted_at) throw new AppError('Deleted bills cannot be edited.', 'BILL_LOCKED', undefined, 409);
  if (data.kind !== 'SALE') {
    throw new AppError('HSN/SAC editing is only supported on sales invoices.', 'VALIDATION_ERROR', undefined, 400);
  }
  const items = Array.isArray(data.items) ? data.items : [];
  if (nextHsnCodes.length !== items.length) {
    throw new AppError('Item count mismatch while updating HSN/SAC.', 'VALIDATION_ERROR', undefined, 400);
  }

  const beforeHsn: Array<string | null> = [];
  const afterHsn: Array<string | null> = [];
  const changes: Array<{ index: number; item_name: string; from: string | null; to: string | null }> = [];

  const updatedItems = items.map((it: any, idx: number) => {
    const res = validateHsnSacCode(nextHsnCodes[idx]);
    if (!res.valid) {
      throw new AppError(res.error || 'Invalid HSN/SAC code.', 'VALIDATION_ERROR', undefined, 400);
    }
    const prev = typeof it.hsn_code === 'string' && it.hsn_code.trim() ? it.hsn_code.trim() : null;
    beforeHsn.push(prev);
    afterHsn.push(res.normalized);
    if (prev !== res.normalized) {
      changes.push({
        index: idx,
        item_name: String(it.name ?? ''),
        from: prev,
        to: res.normalized
      });
    }
    return {
      ...it,
      hsn_code: res.normalized
    };
  });

  if (changes.length === 0) return;

  const batch = writeBatch(db);
  batch.update(billRef, {
    items: updatedItems,
    last_hsn_edit: {
      edited_by: uid,
      edited_at: new Date().toISOString(),
      changes
    },
    updated_at: serverTimestamp()
  });
  audit(batch, shopId, 'bill', billId, 'UPDATE_HSN_SAC', { hsn_codes: beforeHsn }, { hsn_codes: afterHsn, changes });
  await batch.commit();
}

/** Soft delete only; bills with payments or returns can never be deleted (spec §17.4). */
export async function deleteBill(shopId: string, billId: string, _shop?: Shop) {
  const b = cache.rawBill(billId);
  if (!b) throw new AppError('Bill not found', 'NOT_FOUND', undefined, 404);
  if (b.paid_total > 0 || b.returned_total > 0) {
    throw new AppError('This bill has payments or returns, so it cannot be deleted.', 'BILL_LOCKED', undefined, 409);
  }
  const batch = writeBatch(db);
  batch.update(ref(shopId, 'bills', billId), { deleted_at: serverTimestamp(), updated_at: serverTimestamp() });
  // Release the SALE invoice lock atomically so an unissued deleted draft number can be reused.
  if (b.kind === 'SALE' && b.invoice_no) {
    const lockRef = ref(shopId, 'saleInvoices', String(b.invoice_no));
    if ((await getDoc(lockRef)).exists()) {
      batch.delete(lockRef);
    }
  }
  // Reverse any linked stock movements so Finished Stock & Tally stay in sync
  for (const m of cache.rawStockMovements()) {
    if (m.bill_id === billId && m.status !== 'VOID') {
      batch.update(ref(shopId, 'stockMovements', m.id), {
        status: 'VOID',
        void_reason: 'Bill deleted',
        voided_at: serverTimestamp(),
        voided_by: auth.currentUser?.uid ?? null
      });
    }
  }
  audit(batch, shopId, 'bill', billId, 'DELETE', { invoice_no: b.invoice_no, grand_total: b.grand_total }, null);
  await batch.commit();
}

// ---------------- Payments ----------------

export async function recordPayment(shopId: string, p: PaymentPayload) {
  // Same validation as the form (shared), checked again against the live due inside the transaction.
  const pre = validatePayment(p, Number.MAX_SAFE_INTEGER);
  if (Object.keys(pre).length) throw new AppError('Please correct the highlighted fields', 'VALIDATION_ERROR', pre);

  const billRef = ref(shopId, 'bills', p.bill_id);
  const payRef = doc(col(shopId, 'payments'));
  await runTransaction(db, async tx => {
    const b = await tx.get(billRef);
    if (!b.exists() || b.data().deleted_at) throw new AppError('Bill not found', 'NOT_FOUND', undefined, 404);
    const bill = b.data();
    if (validatePayment(p, bill.amount_due).amount) {
      throw new AppError(`Amount is more than the due (₹${(bill.amount_due / 100).toLocaleString('en-IN')})`,
        'AMOUNT_EXCEEDS_DUE', { amount: 'More than due' });
    }
    const direction: PaymentDirection = p.payment_direction ?? (bill.kind === 'SALE' ? 'IN' : 'OUT');
    const partnerSnap = p.partner_name_snapshot?.trim() || (p.mode === 'CASH' ? p.collected_by.trim() : null);
    const base = {
      bill_id: p.bill_id, party_id: bill.party_id, amount: p.amount, mode: p.mode,
      partner_id: p.partner_id ?? null,
      partner_name_snapshot: partnerSnap,
      payment_direction: direction,
      notes: p.notes?.trim() || null, created_at: serverTimestamp()
    };
    let record: Record<string, unknown>;
    const payDate = p.mode === 'CASH' ? p.paid_on : p.mode === 'CHEQUE' ? p.cheque_date : p.txn_date;
    if (p.mode === 'CASH') {
      record = { ...base, payment_date: payDate, paid_on: p.paid_on, collected_by: partnerSnap || p.collected_by.trim() };
    } else if (p.mode === 'CHEQUE') {
      record = {
        ...base, payment_date: payDate, paid_on: p.cheque_date, cheque_no: p.cheque_no?.trim() || null, cheque_date: p.cheque_date,
        deposit_date: p.deposit_date || null, clearing_date: p.clearing_date || null,
        clearing_status: p.clearing_date ? 'CLEARED' : 'PENDING'
      };
    } else {
      const utr = p.utr_no.trim().toUpperCase();
      const utrRef = ref(shopId, 'utrs', utr);
      if ((await tx.get(utrRef)).exists()) {
        throw new AppError('This UTR number is already recorded', 'DUPLICATE_UTR', { utr_no: 'Already used' }, 409);
      }
      tx.set(utrRef, { payment_id: payRef.id });
      record = { ...base, payment_date: payDate, paid_on: p.txn_date, utr_no: utr, txn_date: p.txn_date };
    }
    const paid_total = bill.paid_total + p.amount;
    const amount_due = bill.grand_total - paid_total - bill.returned_total;
    tx.set(payRef, record);
    tx.update(billRef, {
      paid_total, amount_due, status: amount_due <= 0 ? 'SETTLED' : 'PENDING',
      last_op: payRef.id, updated_at: serverTimestamp()
    });
    audit(tx, shopId, 'payment', payRef.id, 'CREATE', { amount_due: bill.amount_due }, { amount: p.amount, mode: p.mode, amount_due });
  });
  return payRef.id;
}

export async function updateChequeStatus(shopId: string, paymentId: string,
  patch: { deposit_date?: string | null; clearing_date?: string | null; clearing_status?: 'PENDING' | 'CLEARED' | 'BOUNCED' }) {
  const batch = writeBatch(db);
  batch.update(ref(shopId, 'payments', paymentId), { ...patch, updated_at: serverTimestamp() });
  audit(batch, shopId, 'payment', paymentId, 'UPDATE_CHEQUE', null, patch);
  await batch.commit();
}

/**
 * Auditable soft-delete of an individual payment transaction.
 * Atomically marks the payment deleted, releases any NEFT UTR lock,
 * recalculates the parent bill's paid_total/amount_due/status, and records an audit entry.
 */
export async function deletePayment(shopId: string, billId: string, paymentId: string, reason?: string) {
  if (!billId || !paymentId) {
    throw new AppError('Invalid bill or payment identifier', 'VALIDATION_ERROR', undefined, 400);
  }
  const billRef = ref(shopId, 'bills', billId);
  const payRef = ref(shopId, 'payments', paymentId);
  const uid = auth.currentUser?.uid ?? null;
  const cleanReason = reason?.trim() || 'Deleted incorrect payment';

  await runTransaction(db, async tx => {
    const [bSnap, pSnap] = await Promise.all([tx.get(billRef), tx.get(payRef)]);
    if (!bSnap.exists() || bSnap.data().deleted_at) {
      throw new AppError('Bill not found', 'NOT_FOUND', undefined, 404);
    }
    if (!pSnap.exists()) {
      throw new AppError('Payment transaction not found', 'NOT_FOUND', undefined, 404);
    }
    const pay = pSnap.data();
    if (pay.bill_id !== billId) {
      throw new AppError('Payment does not belong to the selected bill', 'FORBIDDEN', undefined, 403);
    }
    if (pay.deleted_at) {
      throw new AppError('This payment has already been deleted', 'ALREADY_DELETED', undefined, 409);
    }
    if (pay.mode === 'CHEQUE' && pay.clearing_status === 'CLEARED') {
      throw new AppError(
        'This cheque payment is already marked as cleared and cannot be deleted directly.',
        'PAYMENT_LOCKED',
        undefined,
        409
      );
    }

    const bill = bSnap.data();
    const amount = Number(pay.amount ?? 0);
    const paid_total = Math.max(0, Number(bill.paid_total ?? 0) - amount);
    const amount_due = Number(bill.grand_total ?? 0) - paid_total - Number(bill.returned_total ?? 0);

    if (pay.mode === 'NEFT' && typeof pay.utr_no === 'string' && pay.utr_no) {
      const utrRef = ref(shopId, 'utrs', pay.utr_no);
      const utrSnap = await tx.get(utrRef);
      if (utrSnap.exists() && utrSnap.data()?.payment_id === paymentId) {
        tx.delete(utrRef);
      }
    }

    tx.update(payRef, {
      deleted_at: serverTimestamp(),
      deleted_by: uid,
      delete_reason: cleanReason,
      updated_at: serverTimestamp()
    });
    tx.update(billRef, {
      paid_total,
      amount_due,
      status: amount_due <= 0 ? 'SETTLED' : 'PENDING',
      last_op: paymentId,
      updated_at: serverTimestamp()
    });
    audit(
      tx,
      shopId,
      'payment',
      paymentId,
      'DELETE',
      {
        bill_id: billId,
        amount,
        mode: pay.mode ?? null,
        payment_date: pay.payment_date ?? null,
        amount_due: bill.amount_due
      },
      {
        deleted_by: uid,
        delete_reason: cleanReason,
        paid_total,
        amount_due
      }
    );
  });
}

// ---------------- Returns ----------------

export async function recordReturn(shopId: string, p: ReturnPayload) {
  requireDate(p.returned_on, 'returned_on');
  const billRef = ref(shopId, 'bills', p.bill_id);
  const retRef = doc(col(shopId, 'returns'));
  await runTransaction(db, async tx => {
    const b = await tx.get(billRef);
    if (!b.exists() || b.data().deleted_at) throw new AppError('Bill not found', 'NOT_FOUND', undefined, 404);
    const bill = b.data();
    let calc;
    try {
      calc = computeReturn({
        items: bill.items, gstBp: bill.gst_bp, taxMode: bill.tax_mode, grandTotal: bill.grand_total,
        returnedTotal: bill.returned_total, returnedQty: bill.returned_qty ?? {}
      }, p.lines);
    } catch (e: any) {
      throw new AppError(e.message, 'INVALID_RETURN', { lines: e.message });
    }
    const returned_total = bill.returned_total + calc.totalReduction;
    const amount_due = bill.grand_total - bill.paid_total - returned_total;
    const prefix = bill.kind === 'PURCHASE' ? 'PR' : bill.kind === 'JOB_WORK' ? 'JW' : 'SR';
    const dM = /^(\d{4})-(\d{2})/.exec(p.returned_on || '');
    const rYear = dM ? Number(dM[1]) : new Date().getFullYear();
    const rMonth = dM ? Number(dM[2]) : new Date().getMonth() + 1;
    const fyStart = rMonth >= 4 ? rYear : rYear - 1;
    const fy = `${fyStart}-${String((fyStart + 1) % 100).padStart(2, '0')}`;
    const seriesRef = ref(shopId, 'return_series', `${fy}_${prefix}`);
    const seriesSnap = await tx.get(seriesRef);
    const nextSeq = (seriesSnap.exists() ? Number(seriesSnap.data()?.last_seq ?? 0) : 0) + 1;
    const returnNo = `${prefix}/${fy}/${String(nextSeq).padStart(4, '0')}`;
    tx.set(seriesRef, { fy, prefix, last_seq: nextSeq, updated_at: serverTimestamp() }, { merge: true });

    const activeLines = p.lines.filter(l => l.qty > 0);
    const totalLineTaxable = activeLines.reduce((s, l) => s + l.qty * Number(bill.items[l.index]?.rate ?? 0), 0);
    const totalReturnTax = calc.cgst + calc.sgst + calc.igst;
    let allocatedTax = 0;
    const lineItems = activeLines.map((l, idx) => {
      const src = bill.items[l.index];
      const ratePaise = Number(src?.rate ?? 0);
      const taxablePaise = l.qty * ratePaise;
      const lineTax = idx === activeLines.length - 1
        ? Math.max(0, totalReturnTax - allocatedTax)
        : (totalLineTaxable > 0 ? Math.round((totalReturnTax * taxablePaise) / totalLineTaxable) : 0);
      allocatedTax += lineTax;
      const igstPaise = bill.tax_mode === 'INTER' ? lineTax : 0;
      const sgstPaise = bill.tax_mode === 'INTER' ? 0 : Math.floor(lineTax / 2);
      const cgstPaise = bill.tax_mode === 'INTER' ? 0 : lineTax - sgstPaise;
      return {
        index: l.index,
        name: src.name,
        qty: l.qty,
        rate_paise: ratePaise,
        hsn_code: src?.hsn_code ?? null,
        gst_rate_bp: Number(bill.gst_bp ?? 0),
        taxable_paise: taxablePaise,
        cgst_paise: cgstPaise,
        sgst_paise: sgstPaise,
        igst_paise: igstPaise,
        tax_paise: lineTax,
        total_paise: taxablePaise + lineTax
      };
    });

    tx.set(retRef, {
      bill_id: p.bill_id, party_id: bill.party_id, return_no: returnNo, returned_on: p.returned_on, reason: p.reason?.trim() || null,
      items: lineItems,
      taxable_reduction: calc.taxableReduction, cgst: calc.cgst, sgst: calc.sgst, igst: calc.igst,
      total_reduction: calc.totalReduction, created_at: serverTimestamp()
    });
    tx.update(billRef, {
      returned_total, returned_qty: calc.newReturnedQty, amount_due,
      status: amount_due <= 0 ? 'SETTLED' : 'PENDING', last_op: retRef.id, updated_at: serverTimestamp()
    });
    if (bill.kind === 'SALE' || bill.kind === 'PURCHASE') {
      const movKind: TallyMovementKind = bill.kind === 'SALE' ? 'SALE_RETURN' : 'PURCHASE_RETURN';
      const sign = bill.kind === 'SALE' ? 1 : -1;
      const refNo = bill.invoice_prefix ? `${bill.invoice_prefix}${bill.invoice_no}` : String(bill.invoice_no);
      const party = bill.party_id ? cache.rawParty(bill.party_id) : undefined;
      const partyName = party?.name ?? bill.party_name ?? 'Party';
      for (const l of p.lines) {
        if (l.qty <= 0) continue;
        const item = bill.items[l.index];
        const movRef = doc(col(shopId, 'stockMovements'));
        tx.set(movRef, {
          item_name: item.name,
          hsn_code: item.hsn_code ?? null,
          date: p.returned_on,
          kind: movKind,
          movement_type: movKind,
          qty: sign * l.qty,
          bill_id: p.bill_id,
          party_id: bill.party_id,
          party_name: partyName,
          ref_no: refNo,
          status: 'ACTIVE',
          created_at: serverTimestamp()
        });
      }
    }
    audit(tx, shopId, 'return', retRef.id, 'CREATE', { amount_due: bill.amount_due },
      { total_reduction: calc.totalReduction, amount_due });
  });
  return retRef.id;
}

// ---------------- Settings ----------------

export const DEFAULT_INVOICE: InvoiceSettings = {
  invoice_prefix: '', suggested_next_number: 1, date_format: 'DD/MM/YYYY', show_logo: true, show_gstin: true,
  show_tax_breakdown: true, invoice_footer: 'Thank you for your business.', terms_and_conditions: '',
  watermark_enabled: false, watermark_url: null, watermark_data_url: null, watermark_opacity: 0.10,
  watermark_size: 'MEDIUM', watermark_position: 'CENTER', watermark_version: 1,
  signature_enabled: false, signature_url: null, signature_data_url: null, signature_name: null, signature_designation: null,
  qr_enabled: true, qr_expiry_days: null, show_returns_on_pdf: true, show_payments_on_pdf: true
};
export const DEFAULT_NOTIFICATIONS: NotificationSettings = {
  push_notifications: true,
  in_app_notifications: true,
  due_reminders: true,
  reminder_lead_time_days: 3,
  daily_reminder_time: '08:00 IST',
  overdue_alerts: true,
  stock_alerts: true,
  job_work_alerts: true,
  system_alerts: true,
  app_update_alerts: true
};
export const DEFAULT_PREFERENCES: AppPreferences = {
  currency: 'INR', time_zone: 'Asia/Kolkata', date_format: 'DD/MM/YYYY', theme: 'system',
  language: 'en', default_landing_page: '/dashboard', item_hsn_map: {}
};

export async function getShopSettings(shopId: string): Promise<ShopSettingsData> {
  const [s, inv, notif, pref] = await Promise.all([
    getDoc(doc(db, 'shops', shopId)),
    getDoc(ref(shopId, 'settings', 'invoice')),
    getDoc(ref(shopId, 'settings', 'notifications')),
    getDoc(ref(shopId, 'settings', 'preferences'))
  ]);
  return {
    shop: shopFromDoc(s.id, s.data()!),
    invoice_settings: { ...DEFAULT_INVOICE, ...(inv.data() ?? {}) } as InvoiceSettings,
    notification_settings: { ...DEFAULT_NOTIFICATIONS, ...(notif.data() ?? {}) } as NotificationSettings,
    app_preferences: { ...DEFAULT_PREFERENCES, ...(pref.data() ?? {}) } as AppPreferences
  };
}

export async function saveSettings<T extends object>(shopId: string, docId: 'invoice' | 'notifications' | 'preferences', patch: Partial<T>) {
  await setDoc(ref(shopId, 'settings', docId), patch, { merge: true });
  return (await getShopSettings(shopId));
}

export interface ShopProfileStats {
  salesCount: number;
  customersCount: number;
  suppliersCount: number;
}

export async function getShopProfileStats(shopId: string): Promise<ShopProfileStats> {
  // Use O(1) Firestore count aggregations so profile statistics never trigger full-collection reads.
  const [salesSnap, custSnap, supSnap] = await Promise.all([
    getCountFromServer(query(col(shopId, 'bills'), where('kind', '==', 'SALE'))),
    getCountFromServer(query(col(shopId, 'parties'), where('type', '==', 'CUSTOMER'))),
    getCountFromServer(query(col(shopId, 'parties'), where('type', '==', 'SUPPLIER')))
  ]);
  return {
    salesCount: salesSnap.data().count,
    customersCount: custSnap.data().count,
    suppliersCount: supSnap.data().count
  };
}

export async function updateShopProfile(shopId: string, payload: UpdateShopProfilePayload): Promise<Shop> {
  const s = await getDoc(doc(db, 'shops', shopId));
  const cur = s.data()!;
  if (payload.name !== undefined && payload.name.trim() !== cur.name) {
    throw new AppError('Changing the registered shop name needs admin review. Please contact support.',
      'NEEDS_REVIEW', { name: 'Needs admin review' }, 403);
  }
  const validation = validateShopProfileUpdate(payload);
  if (!validation.valid) {
    const firstMsg = Object.values(validation.errors)[0] || 'Please check your profile details.';
    throw new AppError(firstMsg, 'VALIDATION_ERROR', validation.errors);
  }
  const patch: Record<string, unknown> = { updated_at: serverTimestamp() };
  if (payload.display_name !== undefined) patch.display_name = payload.display_name?.trim() || null;
  if (payload.business_username !== undefined) {
    patch.business_username = payload.business_username
      ? payload.business_username.trim().toLowerCase().replace(/^@/, '') || null
      : null;
  }
  if (payload.business_category !== undefined) patch.business_category = payload.business_category?.trim() || null;
  if (payload.business_type !== undefined) patch.business_type = payload.business_type?.trim() || null;
  if (payload.description !== undefined) patch.description = payload.description?.trim() || null;
  if (payload.established_year !== undefined) patch.established_year = payload.established_year ?? null;
  if (payload.locations_count !== undefined) patch.locations_count = payload.locations_count ?? null;
  if (payload.owner_name !== undefined) patch.owner_name = payload.owner_name.trim();
  if (payload.phone !== undefined) {
    const ph = normalizePhone(payload.phone);
    if (!ph) throw new AppError('Enter a 10-digit mobile number', 'VALIDATION_ERROR', { phone: 'Invalid' });
    patch.phone = ph;
  }
  if (payload.alternate_phone !== undefined) {
    const alt = payload.alternate_phone?.trim() ? normalizePhone(payload.alternate_phone) : null;
    patch.alternate_phone = alt;
  }
  if (payload.email !== undefined) patch.email = payload.email.trim().toLowerCase();
  if (payload.website !== undefined) patch.website = payload.website?.trim() || null;
  if (payload.address !== undefined) patch.address = payload.address.trim();
  if (payload.city !== undefined) patch.city = payload.city?.trim() || null;
  if (payload.pin_code !== undefined) patch.pin_code = payload.pin_code.trim();
  if (payload.country !== undefined) patch.country = payload.country?.trim() || 'India';
  if (payload.logo_url !== undefined) patch.logo_url = payload.logo_url;
  if (payload.cover_url !== undefined) patch.cover_url = payload.cover_url;
  if (payload.gallery !== undefined) patch.gallery = payload.gallery;
  if (payload.profile_visibility !== undefined) patch.profile_visibility = payload.profile_visibility;
  await updateDoc(doc(db, 'shops', shopId), patch);
  const after = await getDoc(doc(db, 'shops', shopId));
  return shopFromDoc(after.id, after.data()!);
}

export async function updateGSTSettings(shopId: string, payload: UpdateGSTSettingsPayload): Promise<Shop> {
  const s = await getDoc(doc(db, 'shops', shopId));
  if (payload.gstin !== undefined && payload.gstin.trim().toUpperCase() !== s.data()!.gstin) {
    throw new AppError('Changing GSTIN needs admin review. Please contact support.', 'NEEDS_REVIEW', { gstin: 'Needs admin review' }, 403);
  }
  if (payload.default_gst_bp !== undefined) {
    // Only new bills use the new default; existing bills keep their snapshot.
    await updateDoc(doc(db, 'shops', shopId), { default_gst_bp: payload.default_gst_bp, updated_at: serverTimestamp() });
  }
  const after = await getDoc(doc(db, 'shops', shopId));
  return shopFromDoc(after.id, after.data()!);
}

// ---------------- Stock & Production ----------------

export async function recordStockMovement(shopId: string, payload: {
  item_name: string;
  movement_type: StockMovementType;
  qty: number;
  rate_paise?: number;
  date?: string;
  notes?: string | null;
}) {
  if (!payload.item_name?.trim()) throw new AppError('Item name is required', 'VALIDATION_ERROR', { item_name: 'Required' });
  if (!payload.qty || payload.qty <= 0) throw new AppError('Quantity must be greater than zero', 'VALIDATION_ERROR', { qty: 'Must be > 0' });

  const r = doc(col(shopId, 'stockMovements'));
  await setDoc(r, {
    item_name: payload.item_name.trim(),
    movement_type: payload.movement_type,
    qty: Math.floor(payload.qty),
    rate_paise: payload.rate_paise != null ? Math.floor(payload.rate_paise) : null,
    date: payload.date || todayIST(),
    notes: payload.notes?.trim() || null,
    created_at: serverTimestamp()
  });
  return r.id;
}

export async function createPolishingBatch(shopId: string, payload: {
  person_name: string;
  item_name: string;
  sarees_sent: number;
  unit_price_paise: number;
  sent_date?: string;
  notes?: string | null;
}) {
  if (!payload.person_name?.trim()) throw new AppError('Person name is required', 'VALIDATION_ERROR', { person_name: 'Required' });
  if (!payload.sarees_sent || payload.sarees_sent <= 0) throw new AppError('Number of sarees must be > 0', 'VALIDATION_ERROR', { sarees_sent: 'Must be > 0' });

  const total_amount_paise = Math.round(payload.sarees_sent * payload.unit_price_paise);
  const r = doc(col(shopId, 'polishing'));
  await setDoc(r, {
    person_name: payload.person_name.trim(),
    item_name: payload.item_name?.trim() || 'Silk Saree',
    sarees_sent: Math.floor(payload.sarees_sent),
    sarees_received: 0,
    unit_price_paise: Math.floor(payload.unit_price_paise),
    total_amount_paise,
    sent_date: payload.sent_date || todayIST(),
    received_date: null,
    status: 'PENDING',
    notes: payload.notes?.trim() || null,
    created_at: serverTimestamp(),
    updated_at: serverTimestamp()
  });
  return r.id;
}

export async function updatePolishingBatch(shopId: string, batchId: string, payload: {
  sarees_received: number;
  received_date?: string;
  notes?: string | null;
}) {
  const cur = cache.polishing().find(p => p.id === batchId);
  if (!cur) throw new AppError('Polishing batch not found', 'NOT_FOUND');

  const newReceived = Math.min(cur.sarees_sent, Math.max(0, Math.floor(payload.sarees_received)));
  const status: PolishingStatus = newReceived >= cur.sarees_sent ? 'RECEIVED' : (newReceived > 0 ? 'PARTIAL' : 'PENDING');

  await updateDoc(ref(shopId, 'polishing', batchId), {
    sarees_received: newReceived,
    received_date: payload.received_date || (newReceived > 0 ? todayIST() : null),
    status,
    notes: payload.notes !== undefined ? (payload.notes?.trim() || null) : cur.notes,
    updated_at: serverTimestamp()
  });
}

export async function postStockCount(shopId: string, payload: {
  hsn_code: string;
  item_name?: string;
  counted_qty: number;
  book_balance: number;
  date?: string;
  notes?: string | null;
}) {
  const hsn = payload.hsn_code.trim() || 'UNSPECIFIED';
  const counted = Math.floor(payload.counted_qty);
  if (counted < 0) throw new AppError('Counted quantity cannot be negative', 'VALIDATION_ERROR', { counted_qty: 'Invalid' });
  const date = payload.date || todayIST();
  const diff = counted - Math.floor(payload.book_balance);
  const batch = writeBatch(db);
  batch.set(doc(col(shopId, 'stockMovements')), {
    item_name: payload.item_name?.trim() || `HSN ${hsn}`,
    hsn_code: hsn,
    date,
    kind: 'COUNT_SNAPSHOT',
    movement_type: 'COUNT_SNAPSHOT',
    qty: 0,
    counted_qty: counted,
    created_at: serverTimestamp()
  });
  if (diff !== 0) {
    batch.set(doc(col(shopId, 'stockMovements')), {
      item_name: payload.item_name?.trim() || `HSN ${hsn}`,
      hsn_code: hsn === 'UNSPECIFIED' ? null : hsn,
      date,
      kind: 'COUNT_ADJUST',
      movement_type: 'ADJUSTMENT',
      qty: diff,
      notes: payload.notes?.trim() || `Physical count variance (${diff > 0 ? '+' : ''}${diff})`,
      created_at: serverTimestamp()
    });
  }
  await batch.commit();
}

export async function postStockAdjust(shopId: string, payload: {
  item_name: string;
  hsn_code?: string | null;
  kind: TallyMovementKind;
  qty: number;
  date?: string;
  notes?: string | null;
}) {
  if (!payload.item_name?.trim()) throw new AppError('Item name is required', 'VALIDATION_ERROR', { item_name: 'Required' });
  if (!Number.isInteger(payload.qty) || payload.qty === 0) throw new AppError('Quantity must be non-zero', 'VALIDATION_ERROR', { qty: 'Non-zero integer required' });
  const r = doc(col(shopId, 'stockMovements'));
  await setDoc(r, {
    item_name: payload.item_name.trim(),
    hsn_code: payload.hsn_code?.trim() || null,
    date: payload.date || todayIST(),
    kind: payload.kind,
    movement_type: payload.kind,
    qty: payload.qty,
    notes: payload.notes?.trim() || null,
    created_at: serverTimestamp()
  });
  return r.id;
}

export async function givePolish(shop: Shop, payload: {
  date?: string;
  party_id?: string | null;
  person_name: string;
  item_name: string;
  hsn_code?: string | null;
  qty: number;
  unit_price_paise: number;
  create_job_work_bill?: boolean;
  gst_bp?: number;
  notes?: string | null;
}) {
  const qty = Math.floor(payload.qty);
  const unit = Math.floor(payload.unit_price_paise);
  if (!payload.person_name?.trim()) throw new AppError('Polisher name is required', 'VALIDATION_ERROR', { person_name: 'Required' });
  if (!(qty > 0)) throw new AppError('Number of sarees must be > 0', 'VALIDATION_ERROR', { qty: 'Must be > 0' });
  if (unit < 0) throw new AppError('Unit price cannot be negative', 'VALIDATION_ERROR', { unit_price_paise: 'Invalid' });

  const date = payload.date || todayIST();
  const total_paise = qty * unit;
  let bill_id: string | null = null;

  if (payload.create_job_work_bill && payload.party_id) {
    const party = cache.rawParty(payload.party_id);
    const created = await createBill(shop, {
      kind: 'JOB_WORK',
      party_id: payload.party_id,
      customer_name: party?.name ?? payload.person_name.trim(),
      customer_phone: String(party?.phone ?? ''),
      invoice_no: autoBillNo(),
      invoice_prefix: 'JW-',
      bill_date: date,
      gst_bp: Math.max(0, Math.floor(payload.gst_bp ?? 0)),
      items: [{ name: `${payload.item_name.trim()} (Polish)`, qty, rate: unit, hsn_code: null }],
      notes: payload.notes?.trim() || 'Polishing job work',
      source: 'MANUAL'
    });
    bill_id = created.id;
  }

  const r = doc(col(shop.id, 'polishing'));
  const batch = writeBatch(db);
  batch.set(r, {
    party_id: payload.party_id ?? null,
    person_name: payload.person_name.trim(),
    item_name: payload.item_name.trim() || 'Silk Saree',
    hsn_code: payload.hsn_code?.trim() || null,
    sarees_sent: qty,
    sarees_received: 0,
    unit_price_paise: unit,
    total_amount_paise: total_paise,
    sent_date: date,
    received_date: null,
    status: 'PENDING',
    bill_id,
    notes: payload.notes?.trim() || null,
    created_at: serverTimestamp(),
    updated_at: serverTimestamp()
  });
  batch.set(doc(col(shop.id, 'stockMovements')), {
    item_name: payload.item_name.trim() || 'Silk Saree',
    hsn_code: payload.hsn_code?.trim() || null,
    date,
    kind: 'POLISH_OUT',
    movement_type: 'POLISH_OUT',
    qty: -qty,
    party_id: payload.party_id ?? null,
    bill_id,
    source_type: 'POLISH',
    source_id: r.id,
    status: 'ACTIVE',
    created_at: serverTimestamp()
  });
  await batch.commit();
  return { id: r.id, bill_id };
}

export async function receivePolish(shopId: string, batchId: string, payload: {
  receive_qty: number;
  received_date?: string;
  notes?: string | null;
}) {
  const raw = cache.rawPolishing().find(p => p.id === batchId);
  if (!raw) throw new AppError('Polishing entry not found', 'NOT_FOUND', undefined, 404);
  if (raw.record_status === 'VOID') throw new AppError('This polishing entry is void', 'ALREADY_VOID', undefined, 409);
  const sent = Number(raw.sarees_sent ?? 0);
  const already = Number(raw.sarees_received ?? 0);
  const err = validatePolishReceive(sent, already, Math.floor(payload.receive_qty));
  if (err) throw new AppError(err, 'VALIDATION_ERROR', { receive_qty: err });

  const receiveNow = Math.floor(payload.receive_qty);
  const newReceived = already + receiveNow;
  const status: PolishingStatus = newReceived >= sent ? 'RECEIVED' : 'PARTIAL';
  const date = payload.received_date || todayIST();

  const batch = writeBatch(db);
  batch.update(ref(shopId, 'polishing', batchId), {
    sarees_received: newReceived,
    received_date: date,
    status,
    notes: payload.notes !== undefined ? (payload.notes?.trim() || null) : (raw.notes ?? null),
    updated_at: serverTimestamp()
  });
  batch.set(doc(col(shopId, 'stockMovements')), {
    item_name: raw.item_name || 'Silk Saree',
    hsn_code: raw.hsn_code ?? null,
    date,
    kind: 'POLISH_IN',
    movement_type: 'POLISH_IN',
    qty: receiveNow,
    party_id: raw.party_id ?? null,
    source_type: 'POLISH',
    source_id: batchId,
    status: 'ACTIVE',
    created_at: serverTimestamp()
  });
  await batch.commit();
}

// ---------------- Stock Rework: Void, Edit, Raw Yarn, Looms, Polishing Payments ----------------

export async function voidStockMovement(
  shopId: string,
  movementId: string,
  reason: string,
  overrideNegative = false
) {
  if (!reason?.trim()) throw new AppError('Void reason is required', 'VALIDATION_ERROR', { reason: 'Required' });
  const raw = cache.rawStockMovements().find(m => m.id === movementId);
  if (!raw) throw new AppError('Stock entry not found', 'NOT_FOUND', undefined, 404);
  if (raw.bill_id || raw.source_id) {
    throw new AppError('This entry was created by another document. Void it from the source document.', 'SOURCE_LINKED', undefined, 409);
  }

  const targetKey = String(raw.item_name ?? '').trim().toLowerCase();
  if (!overrideNegative) {
    const entries = cache.rawStockMovements()
      .filter(m => String(m.item_name ?? '').trim().toLowerCase() === targetKey && m.kind !== 'COUNT_SNAPSHOT')
      .map(m => ({
        id: m.id,
        date: String(m.date ?? ''),
        qty: Number(m.qty ?? 0),
        status: (m.status === 'VOID' ? 'VOID' : 'ACTIVE') as 'ACTIVE' | 'VOID'
      }));
    const conflict = wouldVoidCauseNegative(entries, movementId);
    if (conflict) {
      throw new AppError(
        `Voiding would push stock to ${conflict.balanceAfter} on ${conflict.date}. Override with reason if intentional.`,
        'NEGATIVE_STOCK_BLOCK',
        { balance: String(conflict.balanceAfter), date: conflict.date },
        409
      );
    }
  }

  const batch = writeBatch(db);
  batch.update(ref(shopId, 'stockMovements', movementId), {
    status: 'VOID',
    voided_by: auth.currentUser?.uid ?? null,
    voided_at: serverTimestamp(),
    void_reason: reason.trim(),
    updated_at: serverTimestamp()
  });
  audit(batch, shopId, 'stock_movement', movementId, 'VOID', raw, { status: 'VOID', void_reason: reason.trim() });
  await batch.commit();
}

export async function editStockMovement(
  shopId: string,
  movementId: string,
  patch: { date?: string; qty?: number; notes?: string | null; rate_paise?: number }
) {
  const raw = cache.rawStockMovements().find(m => m.id === movementId);
  if (!raw) throw new AppError('Stock entry not found', 'NOT_FOUND', undefined, 404);
  const next: Record<string, unknown> = { updated_at: serverTimestamp() };
  if (patch.date !== undefined) next.date = patch.date;
  if (patch.qty !== undefined) {
    if (!Number.isInteger(patch.qty) || patch.qty === 0) {
      throw new AppError('Quantity must be a non-zero integer', 'VALIDATION_ERROR', { qty: 'Invalid' });
    }
    next.qty = patch.qty;
  }
  if (patch.notes !== undefined) next.notes = patch.notes?.trim() || null;
  if (patch.rate_paise !== undefined) next.rate_paise = Math.floor(patch.rate_paise);

  const batch = writeBatch(db);
  batch.update(ref(shopId, 'stockMovements', movementId), next);
  audit(batch, shopId, 'stock_movement', movementId, 'EDIT', raw, next);
  await batch.commit();
}

export async function recordPolishPayment(
  shopId: string,
  payload: {
    person_name: string;
    party_id?: string | null;
    amount_paise: number;
    date?: string;
    mode: string;
    is_advance?: boolean;
    notes?: string | null;
  }
) {
  if (!payload.person_name?.trim()) throw new AppError('Person name is required', 'VALIDATION_ERROR', { person_name: 'Required' });
  if (!(payload.amount_paise > 0)) throw new AppError('Amount must be > 0', 'VALIDATION_ERROR', { amount_paise: 'Must be > 0' });
  const r = doc(col(shopId, 'polishing'));
  const batch = writeBatch(db);
  batch.set(r, {
    entry_kind: 'PAYMENT',
    person_name: payload.person_name.trim(),
    party_id: payload.party_id ?? null,
    amount_paise: Math.floor(payload.amount_paise),
    sent_date: payload.date || todayIST(),
    payment_mode: payload.mode || 'CASH',
    is_advance: Boolean(payload.is_advance),
    notes: payload.notes?.trim() || null,
    status: 'ACTIVE',
    created_by: auth.currentUser?.uid ?? null,
    created_at: serverTimestamp()
  });
  audit(batch, shopId, 'polish_payment', r.id, 'CREATE', null, { person_name: payload.person_name, amount_paise: payload.amount_paise });
  await batch.commit();
  return r.id;
}

export async function voidPolishingEntry(shopId: string, id: string, reason: string) {
  if (!reason?.trim()) throw new AppError('Void reason is required', 'VALIDATION_ERROR', { reason: 'Required' });
  const raw = cache.rawPolishing();
  const cur = raw.find(p => p.id === id);
  if (!cur) throw new AppError('Polishing entry not found', 'NOT_FOUND', undefined, 404);

  // Block voiding if this entry has allocated payments
  const batches = raw
    .filter(p => p.entry_kind !== 'PAYMENT')
    .map(p => ({
      id: p.id,
      shop_id: shopId,
      person_name: String(p.person_name ?? ''),
      party_id: p.party_id ?? null,
      sent_date: String(p.sent_date ?? ''),
      sarees_sent: Number(p.sarees_sent ?? 0),
      sarees_received: Number(p.sarees_received ?? 0),
      unit_price_paise: Number(p.unit_price_paise ?? 0),
      status: (p.record_status === 'VOID' ? 'VOID' : 'ACTIVE') as 'ACTIVE' | 'VOID'
    }));
  const payments = raw
    .filter(p => p.entry_kind === 'PAYMENT')
    .map(p => ({
      id: p.id,
      shop_id: shopId,
      person_name: String(p.person_name ?? ''),
      party_id: p.party_id ?? null,
      date: String(p.sent_date ?? ''),
      amount_paise: Number(p.amount_paise ?? 0),
      status: (p.record_status === 'VOID' ? 'VOID' : 'ACTIVE') as 'ACTIVE' | 'VOID'
    }));
  const allocated = allocatePolishPayments({ shopId, batches, payments });
  const target = allocated.entries.find(e => e.id === id);
  if (target && target.paid_paise > 0) {
    throw new AppError('Cannot void: this entry has payments recorded.', 'HAS_PAYMENTS', undefined, 409);
  }

  if (cur.record_status === 'VOID') throw new AppError('This entry is already void', 'ALREADY_VOID', undefined, 409);

  const batch = writeBatch(db);
  batch.update(ref(shopId, 'polishing', id), {
    record_status: 'VOID',
    voided_by: auth.currentUser?.uid ?? null,
    voided_at: serverTimestamp(),
    void_reason: reason.trim()
  });
  // Its POLISH_OUT / POLISH_IN stock rows must go too, or Tally keeps the sarees "at polish".
  for (const sm of cache.rawStockMovements()) {
    if (sm.status === 'VOID') continue;
    const linked = sm.source_type === 'POLISH' && sm.source_id === id;
    // Older rows had no source_id: match the POLISH_OUT made with the same item, date, qty and person.
    const legacyOut = !sm.source_id && sm.kind === 'POLISH_OUT' && cur.entry_kind !== 'PAYMENT'
      && sm.item_name === (cur.item_name || 'Silk Saree') && sm.date === cur.sent_date
      && Number(sm.qty) === -Number(cur.sarees_sent ?? 0) && (sm.party_id ?? null) === (cur.party_id ?? null);
    if (linked || legacyOut) {
      batch.update(ref(shopId, 'stockMovements', sm.id), {
        status: 'VOID', voided_by: auth.currentUser?.uid ?? null, voided_at: serverTimestamp(), void_reason: `Polishing entry voided: ${reason.trim()}`
      });
    }
  }
  audit(batch, shopId, 'polishing', id, 'VOID', cur, { record_status: 'VOID', void_reason: reason.trim() });
  await batch.commit();
}

/** Merge duplicate stock item names into a single canonical target item across movements, bills, and polishing. */
export async function mergeStockItems(shopId: string, sourceItemName: string, targetItemName: string) {
  const src = sourceItemName.trim();
  const dst = targetItemName.trim();
  if (!src || !dst) throw new AppError('Both source and target item names are required', 'VALIDATION_ERROR');
  const srcKey = src.toLowerCase();
  if (srcKey === dst.toLowerCase()) {
    throw new AppError('Source and target items must be different', 'VALIDATION_ERROR');
  }

  let batch = writeBatch(db);
  let ops = 0;
  let movementsUpdated = 0;
  let billsUpdated = 0;
  let polishingUpdated = 0;

  const flushIfNeeded = async () => {
    if (ops >= 400) {
      await batch.commit();
      batch = writeBatch(db);
      ops = 0;
    }
  };

  for (const m of cache.rawStockMovements()) {
    if (String(m.item_name ?? '').trim().toLowerCase() === srcKey) {
      batch.update(ref(shopId, 'stockMovements', m.id), { item_name: dst });
      movementsUpdated++;
      ops++;
      await flushIfNeeded();
    }
  }

  for (const b of cache.rawBills()) {
    const items = (b.items || []) as Array<Record<string, unknown>>;
    let changed = false;
    const nextItems = items.map(it => {
      if (String(it.name ?? '').trim().toLowerCase() === srcKey) {
        changed = true;
        return { ...it, name: dst };
      }
      return it;
    });
    if (changed) {
      batch.update(ref(shopId, 'bills', b.id), { items: nextItems, updated_at: serverTimestamp() });
      billsUpdated++;
      ops++;
      await flushIfNeeded();
    }
  }

  for (const p of cache.rawPolishing()) {
    if (String(p.item_name ?? '').trim().toLowerCase() === srcKey) {
      batch.update(ref(shopId, 'polishing', p.id), { item_name: dst });
      polishingUpdated++;
      ops++;
      await flushIfNeeded();
    }
  }

  audit(batch, shopId, 'stock_item', dst, 'MERGE', { source: src }, { target: dst, movementsUpdated, billsUpdated, polishingUpdated });
  ops++;
  await batch.commit();

  return { movementsUpdated, billsUpdated, polishingUpdated };
}

// ---------------- Shop Partners (Collectors / Payers) ----------------

const DEFAULT_PARTNERS: { id: string; name: string; role: ShopPartnerRole }[] = [
  { id: 'partner_madhu', name: 'Madhu', role: 'PARTNER' },
  { id: 'partner_vedanth', name: 'Vedanth', role: 'PARTNER' },
  { id: 'partner_sharath', name: 'Sharath', role: 'PARTNER' }
];

export async function ensureDefaultShopPartners(shopId: string) {
  const existing = await getDocs(col(shopId, 'partners'));
  if (!existing.empty) return;
  const batch = writeBatch(db);
  for (const p of DEFAULT_PARTNERS) {
    batch.set(ref(shopId, 'partners', p.id), {
      name: p.name,
      phone: null,
      role: p.role,
      active: true,
      created_at: serverTimestamp(),
      updated_at: serverTimestamp()
    });
  }
  await batch.commit();
}

export async function createShopPartner(
  shopId: string,
  payload: { name: string; phone?: string | null; role: ShopPartnerRole }
) {
  const name = payload.name.trim();
  if (!name) throw new AppError('Partner name is required', 'VALIDATION_ERROR', { name: 'Required' });
  const existing = await getDocs(col(shopId, 'partners'));
  if (existing.docs.some(d => String(d.data().name ?? '').trim().toLowerCase() === name.toLowerCase())) {
    throw new AppError(`Partner "${name}" already exists`, 'DUPLICATE_PARTNER', { name: 'Already exists' }, 409);
  }
  const cleanPhone = payload.phone ? normalizePhone(payload.phone) : null;
  if (payload.phone?.trim() && !cleanPhone) {
    throw new AppError('Enter a valid 10-digit mobile number', 'VALIDATION_ERROR', { phone: 'Invalid phone' });
  }
  const partnerRef = doc(col(shopId, 'partners'));
  const batch = writeBatch(db);
  batch.set(partnerRef, {
    name,
    phone: cleanPhone,
    role: payload.role,
    active: true,
    created_at: serverTimestamp(),
    updated_at: serverTimestamp()
  });
  audit(batch, shopId, 'partner', partnerRef.id, 'CREATE', null, { name, role: payload.role });
  await batch.commit();
  return partnerRef.id;
}

export async function updateShopPartner(
  shopId: string,
  partnerId: string,
  payload: { name: string; phone?: string | null; role: ShopPartnerRole }
) {
  const name = payload.name.trim();
  if (!name) throw new AppError('Partner name is required', 'VALIDATION_ERROR', { name: 'Required' });
  const existing = await getDocs(col(shopId, 'partners'));
  if (existing.docs.some(d => d.id !== partnerId && String(d.data().name ?? '').trim().toLowerCase() === name.toLowerCase())) {
    throw new AppError(`Partner "${name}" already exists`, 'DUPLICATE_PARTNER', { name: 'Already exists' }, 409);
  }
  const cleanPhone = payload.phone ? normalizePhone(payload.phone) : null;
  if (payload.phone?.trim() && !cleanPhone) {
    throw new AppError('Enter a valid 10-digit mobile number', 'VALIDATION_ERROR', { phone: 'Invalid phone' });
  }
  const batch = writeBatch(db);
  batch.update(ref(shopId, 'partners', partnerId), {
    name,
    phone: cleanPhone,
    role: payload.role,
    updated_at: serverTimestamp()
  });
  audit(batch, shopId, 'partner', partnerId, 'UPDATE', null, { name, role: payload.role });
  await batch.commit();
}

export async function setShopPartnerActive(shopId: string, partnerId: string, active: boolean) {
  const batch = writeBatch(db);
  batch.update(ref(shopId, 'partners', partnerId), {
    active,
    updated_at: serverTimestamp()
  });
  audit(batch, shopId, 'partner', partnerId, active ? 'ACTIVATE' : 'DEACTIVATE', null, { active });
  await batch.commit();
}


// ---------------- Own looms: status, rent-out, yarn, output, work, attendance, money ----------------
