// Write side: parties, bills, payments, returns, settings — Firestore implementation.
// Every financial change is one Firestore transaction: the bill's cached totals,
// the payment/return record and an audit row are written together, and
// firestore.rules re-checks the arithmetic.
import {
  collection, deleteDoc, doc, getDoc, getDocs, runTransaction, serverTimestamp, setDoc, updateDoc, writeBatch
} from 'firebase/firestore';
import {
  CreateBillPayload, CreatePartyPayload, InvoiceSettings, NotificationSettings, AppPreferences,
  Party, PaymentPayload, ReturnPayload, Shop, ShopSettingsData, UpdatePartyPayload,
  UpdateShopProfilePayload, UpdateGSTSettingsPayload, computeTax, computeReturn,
  normalizeInvoice, normalizePhone, validateGSTIN, getStateCodeByName, validatePayment,
  validatePolishReceive, wouldVoidCauseNegative, allocatePolishPayments, TallyMovementKind,
  StockMovementType, RawMaterialTxType, LoomType, WeaverTxType, StaffWageType, StaffRecordType, PolishingStatus,
  LoomLease, LoomStatus, LoomOperation, LoomWageType, LoomAttendance, LoomLogKind, splitGst, computeRentCharge,
  loomStatusCounts, LOOM_DEFAULT_ALLOWED_WASTAGE_BP, getStateByCode
} from '@yorbalance/shared';
import { auth, db } from '../firebase';
import { cache } from './cache';
import { AppError, todayIST } from './util';
import { shopFromDoc } from './session';
import { buildInboxCopy, inboxRef, cancelInboxCopy, assertImportable, markReceivedImported, ReceivedBill } from './network';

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
  const hasYarn = cache.rawMaterialTx().some(t => t.weaver_id === partyId);
  const hasWeaverTx = cache.weaverTx().some(t => t.weaver_id === partyId);
  if (p?.type === 'ARTISAN' && (hasBills || hasYarn || hasWeaverTx)) {
    throw new AppError('Cannot delete this weaver: they have recorded bills or yarn/stock transactions. Clear them before removing.', 'WEAVER_HAS_TRANSACTIONS', undefined, 409);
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

/** Add a sale bill a supplier sent to your GSTIN as a purchase (creates the supplier if needed). */
export async function importReceivedBill(shop: Shop, r: ReceivedBill) {
  assertImportable(r);
  let partyId = cache.parties().find(p => (p.gstin ?? '').toUpperCase() === r.seller_gstin)?.id;
  if (!partyId) {
    const st = getStateByCode(r.seller_state_code);
    const created = await createParty(shop.id, {
      type: 'SUPPLIER', name: r.seller_name, owner_name: r.seller_name, phone: r.seller_phone,
      gstin: r.seller_gstin, address: r.seller_address || r.seller_name, state: st?.name ?? '', state_code: r.seller_state_code,
      pin_code: '', notes: 'Added from a bill received on YorLedger'
    });
    partyId = created.id;
  }
  const created = await createBill(shop, {
    kind: 'PURCHASE',
    party_id: partyId,
    invoice_no: String(r.invoice_no),
    invoice_prefix: r.invoice_prefix ?? undefined,
    bill_date: r.bill_date,
    gst_bp: r.gst_bp,
    tax_mode_override: r.tax_mode,
    items: r.items.map(it => ({ name: it.name, qty: it.qty, rate: it.rate, hsn_code: it.hsn_code })),
    notes: `Received from ${r.seller_name} on YorLedger`,
    source: 'MANUAL',
    network_source_id: r.id
  });
  await markReceivedImported(shop, r.id, created.id);
  return created.id;
}

export function nextSaleInvoiceNo(): number {
  const max = cache.rawBills().filter(b => b.kind === 'SALE').reduce((m, b) => Math.max(m, b.invoice_no), 0);
  return max + 1;
}

export async function isSaleInvoiceFree(shopId: string, raw: string): Promise<boolean> {
  const n = normalizeInvoice(raw);
  if (!n) return false;
  return !(await getDoc(ref(shopId, 'saleInvoices', String(n)))).exists();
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

  const billRef = doc(col(shop.id, 'bills'));
  const finalPartyId = isJobWork ? (payload.party_id || `jw_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`) : party!.id;
  const bill = {
    kind: payload.kind,
    party_id: finalPartyId,
    party_name: isJobWork ? customerName : party!.name,
    party_phone: isJobWork ? customerPhone : (party?.phone ?? null),
    customer_name: isJobWork ? customerName : null,
    customer_phone: isJobWork ? customerPhone : null,
    party_type: 'CUSTOMER',
    invoice_no: invoiceNo!,
    invoice_prefix: payload.invoice_prefix ?? null,
    network_source_id: payload.network_source_id ?? null,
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
    paid_total: 0,
    returned_total: 0,
    returned_qty: {},
    amount_due: tax.grandTotal,
    status: 'PENDING',
    remind_on: payload.remind_on || null,
    remind_lead_days: payload.remind_lead_days ?? null,
    notes: payload.notes?.trim() || null,
    source: payload.source ?? 'MANUAL',
    created_at: serverTimestamp(),
    updated_at: serverTimestamp()
  };

  await runTransaction(db, async tx => {
    if (payload.kind === 'SALE') {
      const lock = ref(shop.id, 'saleInvoices', String(invoiceNo));
      if ((await tx.get(lock)).exists()) {
        throw new AppError(`Invoice ${invoiceNo} is already used. Next free number: ${nextSaleInvoiceNo()}`,
          'DUPLICATE_INVOICE', { invoice_no: 'Already used' }, 409);
      }
      tx.set(lock, { bill_id: billRef.id });
    }
    tx.set(billRef, bill);
    // GST network: the buyer's GSTIN receives a copy of the sale bill (same transaction).
    const copy = buildInboxCopy(shop, billRef.id, bill, party?.gstin);
    if (copy) tx.set(inboxRef(copy.gstin, shop.id, billRef.id), copy.data);
    if (payload.kind === 'SALE' || payload.kind === 'PURCHASE') {
      const movKind: TallyMovementKind = payload.kind === 'SALE' ? 'SALE' : 'PURCHASE';
      const sign = payload.kind === 'SALE' ? -1 : 1;
      const refNo = bill.invoice_prefix ? `${bill.invoice_prefix}${bill.invoice_no}` : String(bill.invoice_no);
      for (const it of bill.items) {
        const movRef = doc(col(shop.id, 'stockMovements'));
        tx.set(movRef, {
          item_name: it.name,
          hsn_code: it.hsn_code ?? null,
          date: bill.bill_date,
          kind: movKind,
          movement_type: payload.kind,
          qty: sign * it.qty,
          rate_paise: it.rate,
          bill_id: billRef.id,
          party_id: bill.party_id,
          party_name: bill.party_name,
          ref_no: refNo,
          status: 'ACTIVE',
          created_at: serverTimestamp()
        });
      }
    }
    audit(tx, shop.id, 'bill', billRef.id, 'CREATE', null, { kind: bill.kind, invoice_no: bill.invoice_no, grand_total: bill.grand_total });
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

/** Soft delete only; bills with payments or returns can never be deleted (spec §17.4). */
export async function deleteBill(shopId: string, billId: string, shop?: Shop) {
  const b = cache.rawBill(billId);
  if (!b) throw new AppError('Bill not found', 'NOT_FOUND', undefined, 404);
  if (b.paid_total > 0 || b.returned_total > 0) {
    throw new AppError('This bill has payments or returns, so it cannot be deleted.', 'BILL_LOCKED', undefined, 409);
  }
  const batch = writeBatch(db);
  batch.update(ref(shopId, 'bills', billId), { deleted_at: serverTimestamp(), updated_at: serverTimestamp() });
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
  if (b.kind === 'SALE' && shop) await cancelInboxCopy(shop, billId, cache.rawParty(b.party_id)?.gstin);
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
    const base = {
      bill_id: p.bill_id, party_id: bill.party_id, amount: p.amount, mode: p.mode,
      notes: p.notes?.trim() || null, created_at: serverTimestamp()
    };
    let record: Record<string, unknown>;
    const payDate = p.mode === 'CASH' ? p.paid_on : p.mode === 'CHEQUE' ? p.cheque_date : p.txn_date;
    if (p.mode === 'CASH') {
      record = { ...base, payment_date: payDate, paid_on: p.paid_on, collected_by: p.collected_by.trim() };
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
  push_notifications: true, in_app_notifications: true, due_reminders: true,
  reminder_lead_time_days: 3, daily_reminder_time: '08:00 IST'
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

export async function updateShopProfile(shopId: string, payload: UpdateShopProfilePayload): Promise<Shop> {
  const s = await getDoc(doc(db, 'shops', shopId));
  const cur = s.data()!;
  if (payload.name !== undefined && payload.name.trim() !== cur.name) {
    throw new AppError('Changing the registered shop name needs admin review. Please contact support.',
      'NEEDS_REVIEW', { name: 'Needs admin review' }, 403);
  }
  const patch: Record<string, unknown> = { updated_at: serverTimestamp() };
  if (payload.owner_name !== undefined) patch.owner_name = payload.owner_name.trim();
  if (payload.phone !== undefined) {
    const ph = normalizePhone(payload.phone);
    if (!ph) throw new AppError('Enter a 10-digit mobile number', 'VALIDATION_ERROR', { phone: 'Invalid' });
    patch.phone = ph;
  }
  if (payload.email !== undefined) patch.email = payload.email.trim().toLowerCase();
  if (payload.address !== undefined) patch.address = payload.address.trim();
  if (payload.state !== undefined) patch.state = payload.state.trim();
  if (payload.pin_code !== undefined) patch.pin_code = payload.pin_code.trim();
  if (payload.logo_url !== undefined) patch.logo_url = payload.logo_url;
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

export async function createRawMaterial(shopId: string, payload: {
  name: string;
  unit?: string;
  unit_price_paise: number;
  low_stock_threshold_kg?: number;
}) {
  if (!payload.name?.trim()) throw new AppError('Material name is required', 'VALIDATION_ERROR', { name: 'Required' });
  if (payload.unit_price_paise < 0) throw new AppError('Unit price cannot be negative', 'VALIDATION_ERROR', { unit_price_paise: 'Invalid' });

  const r = doc(col(shopId, 'rawMaterials'));
  await setDoc(r, {
    name: payload.name.trim(),
    unit: payload.unit?.trim() || 'kg',
    unit_price_paise: Math.floor(payload.unit_price_paise),
    low_stock_threshold_kg: payload.low_stock_threshold_kg != null ? Number(payload.low_stock_threshold_kg) : 5,
    created_at: serverTimestamp(),
    updated_at: serverTimestamp()
  });
  return r.id;
}

export async function updateRawMaterial(shopId: string, materialId: string, payload: Partial<{
  name: string;
  unit_price_paise: number;
  low_stock_threshold_kg: number;
}>) {
  const patch: Record<string, unknown> = { updated_at: serverTimestamp() };
  if (payload.name !== undefined) patch.name = payload.name.trim();
  if (payload.unit_price_paise !== undefined) patch.unit_price_paise = Math.floor(payload.unit_price_paise);
  if (payload.low_stock_threshold_kg !== undefined) patch.low_stock_threshold_kg = Number(payload.low_stock_threshold_kg);

  await updateDoc(ref(shopId, 'rawMaterials', materialId), patch);
}

export async function recordRawMaterialTx(shopId: string, payload: {
  material_id: string;
  tx_type: RawMaterialTxType;
  qty_kg: number;
  rate_per_kg_paise: number;
  weaver_id?: string | null;
  date?: string;
  ref_no?: string | null;
  notes?: string | null;
}) {
  if (!payload.material_id) throw new AppError('Material is required', 'VALIDATION_ERROR', { material_id: 'Required' });
  if (!payload.qty_kg || payload.qty_kg <= 0) throw new AppError('Quantity must be greater than zero', 'VALIDATION_ERROR', { qty_kg: 'Must be > 0' });

  const mat = cache.rawMaterials().find(m => m.id === payload.material_id);
  if (!mat) throw new AppError('Material not found', 'NOT_FOUND', { material_id: 'Not found' }, 404);
  const total_amount_paise = Math.round(payload.qty_kg * payload.rate_per_kg_paise);
  const w = payload.weaver_id ? cache.weavers().find(x => x.id === payload.weaver_id) : null;

  const r = doc(col(shopId, 'rawMaterialTx'));
  const batch = writeBatch(db);
  batch.set(r, {
    material_id: payload.material_id,
    material_name: mat.name,
    tx_type: payload.tx_type,
    qty_kg: payload.qty_kg,
    rate_per_kg_paise: Math.floor(payload.rate_per_kg_paise),
    total_amount_paise,
    weaver_id: payload.weaver_id || null,
    weaver_name: w?.name ?? null,
    date: payload.date || todayIST(),
    ref_no: payload.ref_no?.trim() || null,
    notes: payload.notes?.trim() || null,
    status: 'ACTIVE',
    created_by: auth.currentUser?.uid ?? null,
    created_at: serverTimestamp()
  });
  audit(batch, shopId, 'raw_movement', r.id, 'CREATE', null, { tx_type: payload.tx_type, qty_kg: payload.qty_kg });
  await batch.commit();
  return r.id;
}

export async function createWeaver(shopId: string, payload: {
  name: string;
  phone: string;
  additional_phones?: string[];
  address: string;
  type: LoomType;
  looms_count: number;
  notes?: string | null;
}) {
  if (!payload.name?.trim()) throw new AppError('Weaver name is required', 'VALIDATION_ERROR', { name: 'Required' });
  const ph = normalizePhone(payload.phone);
  if (!ph) throw new AppError('Enter a 10-digit mobile number', 'VALIDATION_ERROR', { phone: '10-digit mobile required' });
  if (!payload.address?.trim()) throw new AppError('Address is required for weavers', 'VALIDATION_ERROR', { address: 'Required' });

  const extra: string[] = [];
  (payload.additional_phones || []).filter(x => x.trim()).forEach((x, i) => {
    const n = normalizePhone(x);
    if (n) extra.push(n);
  });

  const r = doc(col(shopId, 'weavers'));
  await setDoc(r, {
    name: payload.name.trim(),
    phone: ph,
    additional_phones: extra,
    address: payload.address.trim(),
    type: payload.type || 'HANDLOOM',
    looms_count: Math.max(1, Math.floor(payload.looms_count || 1)),
    notes: payload.notes?.trim() || null,
    created_at: serverTimestamp(),
    updated_at: serverTimestamp()
  });
  return r.id;
}

export async function updateWeaver(shopId: string, weaverId: string, payload: Partial<{
  name: string;
  phone: string;
  additional_phones: string[];
  address: string;
  type: LoomType;
  looms_count: number;
  notes: string | null;
}>) {
  const patch: Record<string, unknown> = { updated_at: serverTimestamp() };
  if (payload.name !== undefined) {
    if (!payload.name.trim()) throw new AppError('Weaver name is required', 'VALIDATION_ERROR', { name: 'Required' });
    patch.name = payload.name.trim();
  }
  if (payload.phone !== undefined) {
    const ph = normalizePhone(payload.phone);
    if (!ph) throw new AppError('Enter a 10-digit mobile number', 'VALIDATION_ERROR', { phone: '10-digit mobile required' });
    patch.phone = ph;
  }
  if (payload.additional_phones !== undefined) {
    patch.additional_phones = payload.additional_phones.map(x => normalizePhone(x)).filter(Boolean);
  }
  if (payload.address !== undefined) {
    if (!payload.address.trim()) throw new AppError('Address is required for weavers', 'VALIDATION_ERROR', { address: 'Required' });
    patch.address = payload.address.trim();
  }
  if (payload.type !== undefined) patch.type = payload.type;
  if (payload.looms_count !== undefined) patch.looms_count = Math.max(1, Math.floor(payload.looms_count || 1));
  if (payload.notes !== undefined) patch.notes = payload.notes?.trim() || null;

  if (cache.hasWeaverDoc(weaverId)) {
    await updateDoc(ref(shopId, 'weavers', weaverId), patch);
    return;
  }

  // Legacy weaver stored in `parties` (type ARTISAN): copy it into `weavers` under the same id,
  // so yarn / wage history keyed by weaver_id stays attached. The party is soft-deleted only when
  // no bill points at it (rules forbid hard deletes, and bills must keep their party).
  const existing = cache.weavers().find(w => w.id === weaverId);
  if (!existing) throw new AppError('Weaver not found', 'NOT_FOUND', undefined, 404);
  const batch = writeBatch(db);
  batch.set(ref(shopId, 'weavers', weaverId), {
    name: existing.name,
    phone: existing.phone,
    additional_phones: existing.additional_phones ?? [],
    address: existing.address,
    type: existing.type,
    looms_count: existing.looms_count,
    notes: existing.notes ?? null,
    created_at: serverTimestamp(),
    ...patch
  });
  if (!cache.rawBills().some(b => b.party_id === weaverId)) {
    batch.update(ref(shopId, 'parties', weaverId), { deleted_at: serverTimestamp(), updated_at: serverTimestamp() });
  }
  audit(batch, shopId, 'weaver', weaverId, 'EDIT', null, patch);
  await batch.commit();
}

export async function deleteWeaver(shopId: string, weaverId: string) {
  // Block delete when weaver has yarn or wage entries
  const hasYarn = cache.rawMaterialTx().some(t => t.weaver_id === weaverId && t.status !== 'VOID');
  const hasWeaverTx = cache.weaverTx().some(t => t.weaver_id === weaverId && t.status !== 'VOID');
  const onLoom = cache.looms().some(l => l.weaver_id === weaverId);
  if (hasYarn || hasWeaverTx) {
    throw new AppError('Cannot delete this weaver: they have recorded yarn issues or wage transactions. Clear them before removing.', 'WEAVER_HAS_TRANSACTIONS', undefined, 400);
  }
  if (onLoom) {
    throw new AppError('This weaver is assigned to one of your looms. Change the loom\'s weaver first.', 'WEAVER_ON_LOOM', undefined, 400);
  }

  if (cache.hasWeaverDoc(weaverId)) {
    await deleteDoc(ref(shopId, 'weavers', weaverId));
  }
  // Legacy ARTISAN party with the same id: soft delete (hard deletes are blocked by rules),
  // and never touch a party that has bills.
  const party = cache.rawParty(weaverId);
  if (party && party.type === 'ARTISAN' && !party.deleted_at && !cache.rawBills().some(b => b.party_id === weaverId)) {
    await updateDoc(ref(shopId, 'parties', weaverId), { deleted_at: serverTimestamp(), updated_at: serverTimestamp() });
  }
}

export async function updateOwnLooms(shopId: string, payload: {
  handloom_running: number;
  handloom_idle: number;
  handloom_repair: number;
  powerloom_running: number;
  powerloom_idle: number;
  powerloom_repair: number;
}) {
  const r = ref(shopId, 'ownLooms', 'current');
  await setDoc(r, {
    handloom_running: Math.max(0, Math.floor(payload.handloom_running || 0)),
    handloom_idle: Math.max(0, Math.floor(payload.handloom_idle || 0)),
    handloom_repair: Math.max(0, Math.floor(payload.handloom_repair || 0)),
    powerloom_running: Math.max(0, Math.floor(payload.powerloom_running || 0)),
    powerloom_idle: Math.max(0, Math.floor(payload.powerloom_idle || 0)),
    powerloom_repair: Math.max(0, Math.floor(payload.powerloom_repair || 0)),
    updated_at: serverTimestamp()
  }, { merge: true });
}

export async function recordWeaverTx(shopId: string, payload: {
  weaver_id: string;
  action_type: WeaverTxType;
  date?: string;
  material_id?: string | null;
  qty_kg?: number;
  unit_price_paise?: number;
  finished_item_name?: string;
  sarees_count?: number;
  wastage_kg?: number;
  wage_amount_paise?: number;
  payment_amount_paise?: number;
  payment_mode?: 'CASH' | 'CHEQUE' | 'NEFT' | 'UPI';
  notes?: string | null;
}) {
  if (!payload.weaver_id) throw new AppError('Weaver is required', 'VALIDATION_ERROR', { weaver_id: 'Required' });

  // ISSUE and RECEIVE go through the atomic writers so the yarn / stock rows are linked
  // (source_id) and voiding the weaver entry also voids them.
  if (payload.action_type === 'ISSUE') {
    if (!payload.material_id) throw new AppError('Material is required for issue', 'VALIDATION_ERROR', { material_id: 'Required' });
    const mat = cache.rawMaterials().find(m => m.id === payload.material_id);
    return issueYarnToWeaver(shopId, {
      weaver_id: payload.weaver_id,
      material_id: payload.material_id,
      qty_kg: Number(payload.qty_kg),
      mode: 'JOBWORK',
      rate_per_kg_paise: payload.unit_price_paise ?? mat?.unit_price_paise ?? 0,
      date: payload.date,
      notes: payload.notes
    });
  }
  if (payload.action_type === 'RECEIVE') {
    return receiveSareesFromWeaver(shopId, {
      weaver_id: payload.weaver_id,
      finished_item_name: payload.finished_item_name?.trim() || 'Silk Saree',
      sarees_count: Number(payload.sarees_count),
      wastage_kg: payload.wastage_kg,
      wage_amount_paise: payload.wage_amount_paise ?? 0,
      date: payload.date,
      notes: payload.notes
    });
  }

  const w = cache.weavers().find(x => x.id === payload.weaver_id);
  const data: Record<string, unknown> = {
    weaver_id: payload.weaver_id,
    weaver_name: w?.name ?? 'Weaver',
    action_type: payload.action_type,
    date: payload.date || todayIST(),
    notes: payload.notes?.trim() || null,
    created_at: serverTimestamp()
  };

  if (payload.action_type === 'WAGE_PAYMENT') {
    if (!payload.payment_amount_paise || payload.payment_amount_paise <= 0) throw new AppError('Payment amount must be > 0', 'VALIDATION_ERROR', { payment_amount_paise: 'Must be > 0' });
    data.payment_amount_paise = Math.floor(payload.payment_amount_paise);
    data.payment_mode = payload.payment_mode || 'CASH';
  } else if (payload.action_type === 'ADVANCE') {
    if (!payload.payment_amount_paise || payload.payment_amount_paise <= 0) throw new AppError('Advance amount must be > 0', 'VALIDATION_ERROR', { payment_amount_paise: 'Must be > 0' });
    data.payment_amount_paise = Math.floor(payload.payment_amount_paise);
    data.payment_mode = payload.payment_mode || 'CASH';
  } else {
    throw new AppError('Unknown weaver entry type', 'VALIDATION_ERROR');
  }
  data.status = 'ACTIVE';
  data.created_by = auth.currentUser?.uid ?? null;

  const r = doc(col(shopId, 'weaverTx'));
  const batch = writeBatch(db);
  batch.set(r, data);
  audit(batch, shopId, 'weaver_tx', r.id, 'CREATE', null, { action_type: payload.action_type, amount_paise: data.payment_amount_paise });
  await batch.commit();
  return r.id;
}

export async function createStaff(shopId: string, payload: {
  name: string;
  role: string;
  phone: string;
  wage_type: StaffWageType;
  wage_amount_paise: number;
  joining_date?: string;
}) {
  if (!payload.name?.trim()) throw new AppError('Staff name is required', 'VALIDATION_ERROR', { name: 'Required' });

  const r = doc(col(shopId, 'staff'));
  await setDoc(r, {
    name: payload.name.trim(),
    role: payload.role?.trim() || 'Staff',
    phone: payload.phone?.trim() || '',
    wage_type: payload.wage_type || 'MONTHLY',
    wage_amount_paise: Math.max(0, Math.floor(payload.wage_amount_paise || 0)),
    joining_date: payload.joining_date || todayIST(),
    status: 'ACTIVE',
    created_at: serverTimestamp(),
    updated_at: serverTimestamp()
  });
  return r.id;
}

export async function updateStaff(shopId: string, staffId: string, payload: Partial<{
  name: string;
  role: string;
  phone: string;
  wage_type: StaffWageType;
  wage_amount_paise: number;
  status: 'ACTIVE' | 'INACTIVE';
}>) {
  const patch: Record<string, unknown> = { updated_at: serverTimestamp() };
  if (payload.name !== undefined) patch.name = payload.name.trim();
  if (payload.role !== undefined) patch.role = payload.role.trim();
  if (payload.phone !== undefined) patch.phone = payload.phone.trim();
  if (payload.wage_type !== undefined) patch.wage_type = payload.wage_type;
  if (payload.wage_amount_paise !== undefined) patch.wage_amount_paise = Math.floor(payload.wage_amount_paise);
  if (payload.status !== undefined) patch.status = payload.status;

  await updateDoc(ref(shopId, 'staff', staffId), patch);
}

export async function recordStaffRecord(shopId: string, payload: {
  staff_id: string;
  record_type: StaffRecordType;
  date?: string;
  attendance_status?: 'PRESENT' | 'ABSENT' | 'HALF_DAY';
  amount_paise?: number;
  notes?: string | null;
}) {
  if (!payload.staff_id) throw new AppError('Staff is required', 'VALIDATION_ERROR', { staff_id: 'Required' });
  const s = cache.staff().find(x => x.id === payload.staff_id);
  if (payload.record_type === 'ATTENDANCE' && !payload.attendance_status) {
    throw new AppError('Choose Present, Half day or Absent', 'VALIDATION_ERROR', { attendance_status: 'Required' });
  }
  if ((payload.record_type === 'ADVANCE' || payload.record_type === 'SALARY_PAY') && !((payload.amount_paise ?? 0) > 0)) {
    throw new AppError('Amount must be greater than zero', 'VALIDATION_ERROR', { amount_paise: 'Must be > 0' });
  }

  const r = doc(col(shopId, 'staffRecords'));
  await setDoc(r, {
    staff_id: payload.staff_id,
    staff_name: s?.name ?? 'Staff',
    record_type: payload.record_type,
    date: payload.date || todayIST(),
    attendance_status: payload.attendance_status ?? null,
    amount_paise: payload.amount_paise != null ? Math.floor(payload.amount_paise) : null,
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

export async function addRawStockPurchase(
  shop: Shop,
  payload: {
    date: string;
    material_id: string;
    supplier_id?: string | null;
    qty_kg: number;
    rate_per_kg_paise: number;
    bill_no?: string | null;
    create_payable_bill?: boolean;
    gst_bp?: number;
    hsn_code?: string | null;
    notes?: string | null;
  }
) {
  if (!payload.material_id) throw new AppError('Choose the yarn / material', 'VALIDATION_ERROR', { material_id: 'Required' });
  if (!(payload.qty_kg > 0)) throw new AppError('Quantity must be > 0', 'VALIDATION_ERROR', { qty_kg: 'Must be > 0' });
  if (!(payload.rate_per_kg_paise >= 0)) throw new AppError('Rate cannot be negative', 'VALIDATION_ERROR', { rate_per_kg_paise: 'Invalid' });
  if (payload.create_payable_bill && !payload.supplier_id) throw new AppError('Choose the supplier to create a purchase bill', 'VALIDATION_ERROR', { supplier_id: 'Required' });
  const totalAmount = Math.round(payload.qty_kg * payload.rate_per_kg_paise);
  const mat = cache.rawMaterials().find(m => m.id === payload.material_id);
  let billId: string | null = null;
  if (payload.create_payable_bill && payload.supplier_id) {
    const created = await createBill(shop, {
      kind: 'PURCHASE',
      party_id: payload.supplier_id,
      ...splitBillNo(payload.bill_no),
      bill_date: payload.date,
      gst_bp: Math.max(0, Math.floor(payload.gst_bp ?? 0)),
      items: [kgBillLine(mat?.name ?? 'Raw Yarn', payload.qty_kg, totalAmount, payload.hsn_code)],
      notes: payload.notes?.trim() || 'Raw material purchase',
      source: 'MANUAL'
    });
    billId = created.id;
  }

  const r = doc(col(shop.id, 'rawMaterialTx'));
  const batch = writeBatch(db);
  batch.set(r, {
    material_id: payload.material_id,
    material_name: mat?.name ?? 'Yarn',
    tx_type: 'PURCHASE',
    qty_kg: payload.qty_kg,
    rate_per_kg_paise: Math.floor(payload.rate_per_kg_paise),
    total_amount_paise: totalAmount,
    party_id: payload.supplier_id ?? null,
    ref_no: payload.bill_no?.trim() || null,
    bill_id: billId,
    date: payload.date || todayIST(),
    notes: payload.notes?.trim() || null,
    status: 'ACTIVE',
    created_by: auth.currentUser?.uid ?? null,
    created_at: serverTimestamp()
  });
  audit(batch, shop.id, 'raw_movement', r.id, 'CREATE', null, { tx_type: 'PURCHASE', qty_kg: payload.qty_kg });
  await batch.commit();
  return r.id;
}

export async function sellRawMaterial(
  shop: Shop,
  payload: {
    date: string;
    party_id: string;
    material_id: string;
    qty_kg: number;
    rate_per_kg_paise: number;
    create_sale_bill?: boolean;
    gst_bp?: number;
    hsn_code?: string | null;
    notes?: string | null;
  }
) {
  if (!payload.party_id) throw new AppError('Buyer is required', 'VALIDATION_ERROR', { party_id: 'Required' });
  if (!payload.material_id) throw new AppError('Choose the yarn / material', 'VALIDATION_ERROR', { material_id: 'Required' });
  if (!(payload.qty_kg > 0)) throw new AppError('Quantity must be > 0', 'VALIDATION_ERROR', { qty_kg: 'Must be > 0' });
  const totalAmount = Math.round(payload.qty_kg * payload.rate_per_kg_paise);
  const mat = cache.rawMaterials().find(m => m.id === payload.material_id);

  let billId: string | null = null;
  if (payload.create_sale_bill) {
    const created = await createBill(shop, {
      kind: 'SALE',
      party_id: payload.party_id,
      invoice_no: String(nextSaleInvoiceNo()),
      bill_date: payload.date,
      gst_bp: Math.max(0, Math.floor(payload.gst_bp ?? 0)),
      items: [kgBillLine(mat?.name ?? 'Yarn', payload.qty_kg, totalAmount, payload.hsn_code)],
      notes: payload.notes?.trim() || 'Yarn sale',
      source: 'MANUAL'
    });
    billId = created.id;
  }

  const r = doc(col(shop.id, 'rawMaterialTx'));
  const batch = writeBatch(db);
  batch.set(r, {
    material_id: payload.material_id,
    material_name: mat?.name ?? 'Yarn',
    tx_type: 'SOLD',
    qty_kg: payload.qty_kg,
    rate_per_kg_paise: Math.floor(payload.rate_per_kg_paise),
    total_amount_paise: totalAmount,
    party_id: payload.party_id,
    bill_id: billId,
    date: payload.date || todayIST(),
    notes: payload.notes?.trim() || null,
    status: 'ACTIVE',
    created_by: auth.currentUser?.uid ?? null,
    created_at: serverTimestamp()
  });
  audit(batch, shop.id, 'raw_movement', r.id, 'CREATE', null, { tx_type: 'SOLD', qty_kg: payload.qty_kg });
  await batch.commit();
  return r.id;
}

export async function voidRawMaterialTx(shopId: string, txId: string, reason: string) {
  if (!reason?.trim()) throw new AppError('Void reason is required', 'VALIDATION_ERROR', { reason: 'Required' });
  const cur = cache.rawMaterialTx().find(t => t.id === txId);
  if (!cur) throw new AppError('Raw material movement not found', 'NOT_FOUND', undefined, 404);
  if (cur.status === 'VOID') throw new AppError('This entry is already void', 'ALREADY_VOID', undefined, 409);
  if (cur.source_type && cur.source_id) {
    throw new AppError('This yarn entry was made from a weaver or loom entry. Void it there so both sides stay in step.', 'LINKED_ENTRY', undefined, 409);
  }
  const batch = writeBatch(db);
  batch.update(ref(shopId, 'rawMaterialTx', txId), {
    status: 'VOID',
    voided_by: auth.currentUser?.uid ?? null,
    voided_at: serverTimestamp(),
    void_reason: reason.trim()
  });
  audit(batch, shopId, 'raw_movement', txId, 'VOID', cur, { status: 'VOID', void_reason: reason.trim() });
  await batch.commit();
}

export async function editRawMaterialTx(
  shopId: string,
  txId: string,
  patch: { date?: string; qty_kg?: number; rate_per_kg_paise?: number; notes?: string | null }
) {
  const cur = cache.rawMaterialTx().find(t => t.id === txId);
  if (!cur) throw new AppError('Raw material movement not found', 'NOT_FOUND', undefined, 404);
  const qty = patch.qty_kg ?? cur.qty_kg;
  const rate = patch.rate_per_kg_paise ?? cur.rate_per_kg_paise;
  const next: Record<string, unknown> = {
    qty_kg: qty,
    rate_per_kg_paise: Math.floor(rate),
    total_amount_paise: Math.round(qty * rate),
    updated_at: serverTimestamp()
  };
  if (patch.date !== undefined) next.date = patch.date;
  if (patch.notes !== undefined) next.notes = patch.notes?.trim() || null;

  const batch = writeBatch(db);
  batch.update(ref(shopId, 'rawMaterialTx', txId), next);
  audit(batch, shopId, 'raw_movement', txId, 'EDIT', cur, next);
  await batch.commit();
}

export async function issueYarnToWeaver(
  shopId: string,
  payload: {
    weaver_id: string;
    material_id: string;
    qty_kg: number;
    mode: 'JOBWORK' | 'SOLD';
    rate_per_kg_paise?: number;
    date?: string;
    notes?: string | null;
  }
) {
  if (!payload.weaver_id) throw new AppError('Weaver is required', 'VALIDATION_ERROR', { weaver_id: 'Required' });
  if (!payload.material_id) throw new AppError('Choose the yarn / material', 'VALIDATION_ERROR', { material_id: 'Required' });
  if (!(payload.qty_kg > 0)) throw new AppError('Quantity must be > 0', 'VALIDATION_ERROR', { qty_kg: 'Must be > 0' });
  const date = payload.date || todayIST();
  const rate = Math.floor(payload.rate_per_kg_paise ?? 0);
  const totalAmount = Math.round(payload.qty_kg * rate);
  const w = cache.weavers().find(x => x.id === payload.weaver_id);
  const mat = cache.rawMaterials().find(m => m.id === payload.material_id);

  const rawRef = doc(col(shopId, 'rawMaterialTx'));
  const wRef = doc(col(shopId, 'weaverTx'));
  const batch = writeBatch(db);

  batch.set(rawRef, {
    material_id: payload.material_id,
    material_name: mat?.name ?? 'Yarn',
    tx_type: payload.mode === 'SOLD' ? 'SOLD' : 'ISSUE_WEAVER',
    qty_kg: payload.qty_kg,
    rate_per_kg_paise: rate,
    total_amount_paise: totalAmount,
    weaver_id: payload.weaver_id,
    weaver_name: w?.name ?? 'Weaver',
    date,
    notes: payload.notes?.trim() || null,
    status: 'ACTIVE',
    source_type: 'WEAVER_ISSUE',
    source_id: wRef.id,
    created_by: auth.currentUser?.uid ?? null,
    created_at: serverTimestamp()
  });

  batch.set(wRef, {
    weaver_id: payload.weaver_id,
    weaver_name: w?.name ?? 'Weaver',
    action_type: payload.mode === 'SOLD' ? 'YARN_SOLD' : 'ISSUE',
    material_id: payload.material_id,
    material_name: mat?.name ?? 'Yarn',
    qty_kg: payload.qty_kg,
    rate_per_kg_paise: rate,
    payment_amount_paise: payload.mode === 'SOLD' ? totalAmount : 0,
    date,
    notes: payload.notes?.trim() || null,
    status: 'ACTIVE',
    created_by: auth.currentUser?.uid ?? null,
    created_at: serverTimestamp()
  });

  audit(batch, shopId, 'weaver_tx', wRef.id, 'CREATE', null, { mode: payload.mode, qty_kg: payload.qty_kg });
  await batch.commit();
  return wRef.id;
}

export async function receiveSareesFromWeaver(
  shopId: string,
  payload: {
    weaver_id: string;
    finished_item_name: string;
    sarees_count: number;
    /** Total weight of the sarees received: the yarn now inside them (5 kg yarn → ~5 kg sarees). */
    output_kg?: number;
    wastage_kg?: number;
    leftover_kg?: number;
    material_id?: string | null;
    wage_amount_paise: number;
    date?: string;
    notes?: string | null;
  }
) {
  if (!payload.weaver_id) throw new AppError('Weaver is required', 'VALIDATION_ERROR', { weaver_id: 'Required' });
  if (!(payload.sarees_count > 0)) throw new AppError('Sarees count must be > 0', 'VALIDATION_ERROR', { sarees_count: 'Must be > 0' });
  if ((payload.leftover_kg ?? 0) > 0 && !payload.material_id) throw new AppError('Choose which yarn the leftover is', 'VALIDATION_ERROR', { material_id: 'Required' });
  const date = payload.date || todayIST();
  const w = cache.weavers().find(x => x.id === payload.weaver_id);
  const wRef = doc(col(shopId, 'weaverTx'));
  const smRef = doc(col(shopId, 'stockMovements'));
  const batch = writeBatch(db);

  batch.set(wRef, {
    weaver_id: payload.weaver_id,
    weaver_name: w?.name ?? 'Weaver',
    action_type: 'RECEIVE',
    finished_item_name: payload.finished_item_name.trim(),
    sarees_count: Math.floor(payload.sarees_count),
    output_kg: Math.max(0, Number(payload.output_kg ?? 0)),
    wastage_kg: payload.wastage_kg ?? 0,
    leftover_kg: payload.leftover_kg ?? 0,
    wage_amount_paise: Math.floor(payload.wage_amount_paise),
    date,
    notes: payload.notes?.trim() || null,
    status: 'ACTIVE',
    created_by: auth.currentUser?.uid ?? null,
    created_at: serverTimestamp()
  });

  batch.set(smRef, {
    item_name: payload.finished_item_name.trim(),
    movement_type: 'PRODUCTION',
    kind: 'PRODUCTION',
    qty: Math.floor(payload.sarees_count),
    date,
    source_type: 'WEAVER_RECEIVE',
    source_id: wRef.id,
    party_id: payload.weaver_id,
    notes: `From weaver ${w?.name ?? ''}`.trim(),
    status: 'ACTIVE',
    created_at: serverTimestamp()
  });

  if ((payload.leftover_kg ?? 0) > 0 && payload.material_id) {
    batch.set(doc(col(shopId, 'rawMaterialTx')), {
      material_id: payload.material_id,
      material_name: cache.rawMaterials().find(m => m.id === payload.material_id)?.name ?? 'Yarn',
      weaver_name: w?.name ?? 'Weaver',
      tx_type: 'RETURN',
      qty_kg: payload.leftover_kg,
      rate_per_kg_paise: 0,
      total_amount_paise: 0,
      weaver_id: payload.weaver_id,
      date,
      source_type: 'WEAVER_RECEIVE',
      source_id: wRef.id,
      status: 'ACTIVE',
      created_at: serverTimestamp()
    });
  }

  audit(batch, shopId, 'weaver_tx', wRef.id, 'CREATE', null, { sarees_count: payload.sarees_count });
  await batch.commit();
  return wRef.id;
}

export async function voidWeaverTx(shopId: string, txId: string, reason: string) {
  if (!reason?.trim()) throw new AppError('Void reason is required', 'VALIDATION_ERROR', { reason: 'Required' });
  const cur = cache.weaverTx().find(t => t.id === txId);
  if (!cur) throw new AppError('Weaver entry not found', 'NOT_FOUND', undefined, 404);
  if (cur.status === 'VOID') throw new AppError('This entry is already void', 'ALREADY_VOID', undefined, 409);
  const batch = writeBatch(db);
  batch.update(ref(shopId, 'weaverTx', txId), {
    status: 'VOID',
    voided_by: auth.currentUser?.uid ?? null,
    voided_at: serverTimestamp(),
    void_reason: reason.trim()
  });
  // Also void any linked stockMovements or rawMaterialTx with source_id === txId
  for (const sm of cache.rawStockMovements()) {
    if (sm.source_id === txId && sm.status !== 'VOID') {
      batch.update(ref(shopId, 'stockMovements', sm.id), {
        status: 'VOID',
        voided_by: auth.currentUser?.uid ?? null,
        voided_at: serverTimestamp(),
        void_reason: reason.trim()
      });
    }
  }
  for (const rtx of cache.rawMaterialTx()) {
    if (rtx.source_id === txId && rtx.status !== 'VOID') {
      batch.update(ref(shopId, 'rawMaterialTx', rtx.id), {
        status: 'VOID',
        voided_by: auth.currentUser?.uid ?? null,
        voided_at: serverTimestamp(),
        void_reason: reason.trim()
      });
    }
  }
  audit(batch, shopId, 'weaver_tx', txId, 'VOID', cur, { status: 'VOID', void_reason: reason.trim() });
  await batch.commit();
}

export async function saveOwnLoomsList(
  shopId: string,
  looms: Array<{ id: string; loom_no: string; loom_type: LoomType; status: 'RUNNING' | 'IDLE' | 'REPAIR'; assigned_worker?: string | null }>
) {
  const counts = {
    handloom_running: looms.filter(l => l.loom_type === 'HANDLOOM' && l.status === 'RUNNING').length,
    handloom_idle: looms.filter(l => l.loom_type === 'HANDLOOM' && l.status === 'IDLE').length,
    handloom_repair: looms.filter(l => l.loom_type === 'HANDLOOM' && l.status === 'REPAIR').length,
    powerloom_running: looms.filter(l => l.loom_type === 'POWERLOOM' && l.status === 'RUNNING').length,
    powerloom_idle: looms.filter(l => l.loom_type === 'POWERLOOM' && l.status === 'IDLE').length,
    powerloom_repair: looms.filter(l => l.loom_type === 'POWERLOOM' && l.status === 'REPAIR').length
  };
  await setDoc(ref(shopId, 'ownLooms', 'register'), {
    ...counts,
    looms,
    updated_at: serverTimestamp()
  });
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


// ---------------- Own looms: status, rent-out, yarn, output, work, attendance, money ----------------

export interface LoomPayload {
  loom_no: string;
  loom_type: LoomType;
  status?: LoomStatus;
  operation: LoomOperation;
  location?: string | null;
  weaver_id?: string | null;
  worker_name?: string | null;
  worker_phone?: string | null;
  wage_type: LoomWageType;
  wage_rate_paise: number;
  wage_gst_bp?: number;
  std_grams_per_saree?: number;
  allowed_wastage_bp?: number;
  default_item_name?: string;
  lease?: LoomLease | null;
  notes?: string | null;
}

function cleanLease(l: LoomLease | null | undefined, operation: LoomOperation): LoomLease | null {
  if (operation !== 'RENTED_OUT') return null;
  if (!l) throw new AppError('Enter who the loom is rented to', 'VALIDATION_ERROR', { lessee_name: 'Required' });
  const fields: Record<string, string> = {};
  if (!l.lessee_name?.trim()) fields.lessee_name = 'Required';
  const ph = normalizePhone(l.lessee_phone ?? '');
  if (!ph) fields.lessee_phone = '10-digit mobile required';
  requireDate(l.start_date, 'start_date');
  if (l.end_date && l.end_date < l.start_date) fields.end_date = 'End date is before start date';
  if (!(l.rent_paise >= 0) || !Number.isInteger(l.rent_paise)) fields.rent_paise = 'Enter a valid rent';
  if (!Number.isInteger(l.rent_gst_bp) || l.rent_gst_bp < 0 || l.rent_gst_bp > 2800) fields.rent_gst_bp = 'Invalid GST rate';
  if (!Number.isInteger(l.yarn_gst_bp) || l.yarn_gst_bp < 0 || l.yarn_gst_bp > 2800) fields.yarn_gst_bp = 'Invalid GST rate';
  let gstin: string | null = null;
  let stateCode: string | null = l.lessee_state_code ?? null;
  if (l.lessee_gstin?.trim()) {
    const v = validateGSTIN(l.lessee_gstin.trim().toUpperCase());
    if (!v.valid) fields.lessee_gstin = v.error ?? 'Invalid GSTIN';
    else { gstin = l.lessee_gstin.trim().toUpperCase(); stateCode = gstin.slice(0, 2); }
  }
  if (Object.keys(fields).length) throw new AppError('Please correct the rent-out details', 'VALIDATION_ERROR', fields);
  return {
    lessee_name: l.lessee_name.trim(),
    lessee_phone: ph!,
    lessee_gstin: gstin,
    lessee_state_code: stateCode,
    start_date: l.start_date,
    end_date: l.end_date || null,
    rent_paise: l.rent_paise,
    rent_period: l.rent_period,
    rent_gst_bp: l.rent_gst_bp,
    rent_gst_inclusive: Boolean(l.rent_gst_inclusive),
    yarn_supply: l.yarn_supply,
    yarn_gst_bp: l.yarn_gst_bp,
    wages_paid_by: l.wages_paid_by,
    output_owner: l.output_owner
  };
}

function cleanLoom(p: LoomPayload) {
  const fields: Record<string, string> = {};
  if (!p.loom_no?.trim()) fields.loom_no = 'Loom number is required';
  if (!(p.wage_rate_paise >= 0) || !Number.isInteger(p.wage_rate_paise)) fields.wage_rate_paise = 'Enter a valid wage';
  const gst = Math.floor(p.wage_gst_bp ?? 0);
  if (gst < 0 || gst > 2800) fields.wage_gst_bp = 'Invalid GST rate';
  const allowed = Math.floor(p.allowed_wastage_bp ?? LOOM_DEFAULT_ALLOWED_WASTAGE_BP);
  if (allowed < 0 || allowed > 5000) fields.allowed_wastage_bp = 'Allowed difference must be 0–50%';
  if (Object.keys(fields).length) throw new AppError('Please correct the highlighted fields', 'VALIDATION_ERROR', fields);
  const weaver = p.weaver_id ? cache.weavers().find(w => w.id === p.weaver_id) : null;
  return {
    loom_no: p.loom_no.trim(),
    loom_type: p.loom_type === 'POWERLOOM' ? 'POWERLOOM' : 'HANDLOOM',
    operation: p.operation === 'RENTED_OUT' ? 'RENTED_OUT' : 'IN_HOUSE',
    location: p.location?.trim() || null,
    weaver_id: weaver?.id ?? null,
    worker_name: (p.worker_name?.trim() || weaver?.name) ?? null,
    worker_phone: (p.worker_phone ? normalizePhone(p.worker_phone) : null) ?? weaver?.phone ?? null,
    wage_type: p.wage_type,
    wage_rate_paise: p.wage_rate_paise,
    wage_gst_bp: gst,
    std_grams_per_saree: Math.max(0, Math.round(p.std_grams_per_saree ?? 0)),
    allowed_wastage_bp: allowed,
    default_item_name: p.default_item_name?.trim() || 'Silk Saree',
    lease: cleanLease(p.lease, p.operation),
    notes: p.notes?.trim() || null
  };
}

/** Keep the legacy own-loom register counts in step with the individual looms. */
function syncOwnLoomCounts(batch: ReturnType<typeof writeBatch>, shopId: string, looms: Array<{ loom_type: LoomType; status: LoomStatus }>) {
  batch.set(ref(shopId, 'ownLooms', 'current'), { ...loomStatusCounts(looms), source: 'LOOMS', updated_at: serverTimestamp() }, { merge: true });
}

export async function createLoom(shopId: string, payload: LoomPayload) {
  const data = cleanLoom(payload);
  if (cache.looms().some(l => l.loom_no.toLowerCase() === data.loom_no.toLowerCase())) {
    throw new AppError(`Loom ${data.loom_no} already exists`, 'DUPLICATE_LOOM', { loom_no: 'Already used' }, 409);
  }
  const status: LoomStatus = payload.status ?? 'IDLE';
  const r = doc(col(shopId, 'looms'));
  const batch = writeBatch(db);
  batch.set(r, { ...data, status, status_since: todayIST(), created_by: auth.currentUser?.uid ?? null, created_at: serverTimestamp(), updated_at: serverTimestamp() });
  syncOwnLoomCounts(batch, shopId, [...cache.looms(), { loom_type: data.loom_type as LoomType, status }]);
  audit(batch, shopId, 'loom', r.id, 'CREATE', null, { loom_no: data.loom_no, operation: data.operation });
  await batch.commit();
  return r.id;
}

export async function updateLoom(shopId: string, loomId: string, payload: LoomPayload) {
  const cur = cache.looms().find(l => l.id === loomId);
  if (!cur) throw new AppError('Loom not found', 'NOT_FOUND', undefined, 404);
  const data = cleanLoom(payload);
  if (cache.looms().some(l => l.id !== loomId && l.loom_no.toLowerCase() === data.loom_no.toLowerCase())) {
    throw new AppError(`Loom ${data.loom_no} already exists`, 'DUPLICATE_LOOM', { loom_no: 'Already used' }, 409);
  }
  const batch = writeBatch(db);
  batch.update(ref(shopId, 'looms', loomId), { ...data, updated_at: serverTimestamp() });
  syncOwnLoomCounts(batch, shopId, cache.looms().map(l => (l.id === loomId ? { ...l, loom_type: data.loom_type as LoomType } : l)));
  audit(batch, shopId, 'loom', loomId, 'EDIT', cur, data);
  await batch.commit();
}

/** Change Working / Idle / Under repair. Logged so the loom keeps a status history. */
export async function setLoomStatus(shopId: string, loomId: string, status: LoomStatus, payload: { date?: string; reason?: string | null } = {}) {
  const cur = cache.looms().find(l => l.id === loomId);
  if (!cur) throw new AppError('Loom not found', 'NOT_FOUND', undefined, 404);
  if (cur.status === status) return;
  if (status === 'REPAIR' && !payload.reason?.trim()) {
    throw new AppError('Say what is wrong with the loom', 'VALIDATION_ERROR', { reason: 'Required for repair' });
  }
  const date = payload.date || todayIST();
  requireDate(date, 'date');
  const batch = writeBatch(db);
  batch.update(ref(shopId, 'looms', loomId), { status, status_since: date, updated_at: serverTimestamp() });
  const logRef = doc(col(shopId, 'loomLogs'));
  batch.set(logRef, {
    loom_id: loomId, loom_no: cur.loom_no, kind: 'STATUS', date, status: 'ACTIVE',
    from_status: cur.status, to_status: status, reason: payload.reason?.trim() || null,
    created_by: auth.currentUser?.uid ?? null, created_at: serverTimestamp()
  });
  syncOwnLoomCounts(batch, shopId, cache.looms().map(l => (l.id === loomId ? { ...l, status } : l)));
  audit(batch, shopId, 'loom', loomId, 'STATUS', { status: cur.status }, { status });
  await batch.commit();
}

/** Remove a loom from the list. Its history is kept (soft delete) so past wages, rent and yarn stay correct. */
export async function retireLoom(shopId: string, loomId: string, reason: string) {
  const cur = cache.looms().find(l => l.id === loomId);
  if (!cur) throw new AppError('Loom not found', 'NOT_FOUND', undefined, 404);
  if (!reason?.trim()) throw new AppError('Reason is required', 'VALIDATION_ERROR', { reason: 'Required' });
  const batch = writeBatch(db);
  batch.update(ref(shopId, 'looms', loomId), { deleted_at: serverTimestamp(), deleted_reason: reason.trim(), updated_at: serverTimestamp() });
  syncOwnLoomCounts(batch, shopId, cache.looms().filter(l => l.id !== loomId));
  audit(batch, shopId, 'loom', loomId, 'DELETE', cur, { reason: reason.trim() });
  await batch.commit();
}

export interface LoomLogPayload {
  loom_id: string;
  kind: Exclude<LoomLogKind, 'STATUS'>;
  date?: string;
  worker_name?: string | null;
  attendance?: LoomAttendance;
  hours?: number | null;
  meters?: number | null;
  design?: string | null;
  material_id?: string | null;
  grams?: number;
  rate_per_kg_paise?: number;
  item_name?: string | null;
  hsn_code?: string | null;
  sarees?: number;
  output_grams?: number;
  wastage_grams?: number;
  amount_paise?: number;
  gst_bp?: number;
  gst_inclusive?: boolean;
  payment_mode?: 'CASH' | 'CHEQUE' | 'NEFT' | 'UPI';
  period_label?: string | null;
  rent_units?: number;
  expense_type?: 'REPAIR' | 'SPARES' | 'POWER' | 'OTHER';
  notes?: string | null;
}

/**
 * One loom entry. Side effects in the same batch:
 * - YARN_ISSUE from shop stock → rawMaterialTx ISSUE_WEAVER (yarn leaves shop stock)
 * - YARN_RETURN to shop stock  → rawMaterialTx RETURN
 * - OUTPUT owned by the shop   → stockMovements PRODUCTION (sarees enter finished stock)
 * All linked rows carry source_id = the log id, so voiding the log voids them.
 */
export async function addLoomLog(shop: Shop, p: LoomLogPayload) {
  const shopId = shop.id;
  const loom = cache.looms().find(l => l.id === p.loom_id);
  if (!loom) throw new AppError('Loom not found', 'NOT_FOUND', undefined, 404);
  const date = p.date || todayIST();
  requireDate(date, 'date');
  if (date > todayIST()) throw new AppError('Date cannot be in the future', 'VALIDATION_ERROR', { date: 'Future date' });
  const lease = loom.operation === 'RENTED_OUT' ? loom.lease ?? null : null;
  const intra = !lease?.lessee_state_code || lease.lessee_state_code === shop.state_code;
  const logRef = doc(col(shopId, 'loomLogs'));
  const batch = writeBatch(db);
  const data: Record<string, unknown> = {
    loom_id: loom.id, loom_no: loom.loom_no, kind: p.kind, date, status: 'ACTIVE',
    worker_name: p.worker_name?.trim() || loom.worker_name || null,
    notes: p.notes?.trim() || null,
    created_by: auth.currentUser?.uid ?? null, created_at: serverTimestamp()
  };
  const money = (field = 'amount_paise') => {
    const a = Math.round(p.amount_paise ?? 0);
    if (!(a > 0)) throw new AppError('Amount must be greater than zero', 'VALIDATION_ERROR', { [field]: 'Must be > 0' });
    return a;
  };

  switch (p.kind) {
    case 'ATTENDANCE': {
      if (!p.attendance) throw new AppError('Choose Present, Half day or Absent', 'VALIDATION_ERROR', { attendance: 'Required' });
      if (!data.worker_name) throw new AppError('Enter the worker name', 'VALIDATION_ERROR', { worker_name: 'Required' });
      data.attendance = p.attendance;
      break;
    }
    case 'WORK': {
      const sarees = Math.max(0, Math.floor(p.sarees ?? 0));
      const meters = Math.max(0, Number(p.meters ?? 0));
      const hours = Math.max(0, Number(p.hours ?? 0));
      if (!sarees && !meters && !hours && !p.design?.trim() && !p.notes?.trim()) {
        throw new AppError('Enter what was done: hours, metres, sarees or a note', 'VALIDATION_ERROR', { sarees: 'Required' });
      }
      Object.assign(data, { sarees, meters, hours, design: p.design?.trim() || null });
      break;
    }
    case 'YARN_ISSUE': {
      const grams = Math.round(p.grams ?? 0);
      if (!(grams > 0)) throw new AppError('Enter the yarn weight', 'VALIDATION_ERROR', { grams: 'Must be > 0' });
      const fromShop = !lease || lease.yarn_supply !== 'LESSEE';
      const mat = p.material_id ? cache.rawMaterials().find(m => m.id === p.material_id) : null;
      if (fromShop && !mat) throw new AppError('Choose the yarn from your raw material stock', 'VALIDATION_ERROR', { material_id: 'Required' });
      const rate = Math.max(0, Math.round(p.rate_per_kg_paise ?? mat?.unit_price_paise ?? 0));
      Object.assign(data, { material_id: mat?.id ?? null, material_name: mat?.name ?? (p.item_name?.trim() || 'Yarn'), grams, rate_per_kg_paise: rate, from_shop_stock: fromShop });
      if (lease?.yarn_supply === 'SHOP_CHARGED') {
        const value = Math.round((grams * rate) / 1000);
        const g = splitGst(value, lease.yarn_gst_bp, false, intra);
        Object.assign(data, { charged_to_lessee: true, amount_paise: g.total_paise, taxable_paise: g.taxable_paise, cgst_paise: g.cgst_paise, sgst_paise: g.sgst_paise, igst_paise: g.igst_paise, gst_bp: lease.yarn_gst_bp });
      }
      if (fromShop && mat) {
        batch.set(doc(col(shopId, 'rawMaterialTx')), {
          material_id: mat.id, material_name: mat.name, tx_type: 'ISSUE_WEAVER',
          qty_kg: grams / 1000, rate_per_kg_paise: rate, total_amount_paise: Math.round((grams * rate) / 1000),
          loom_id: loom.id, weaver_name: `Loom ${loom.loom_no}${data.worker_name ? ` · ${data.worker_name}` : ''}`,
          date, notes: p.notes?.trim() || null, status: 'ACTIVE', source_type: 'LOOM_ISSUE', source_id: logRef.id,
          created_by: auth.currentUser?.uid ?? null, created_at: serverTimestamp()
        });
      }
      break;
    }
    case 'YARN_RETURN': {
      const grams = Math.round(p.grams ?? 0);
      if (!(grams > 0)) throw new AppError('Enter the yarn weight', 'VALIDATION_ERROR', { grams: 'Must be > 0' });
      const mat = p.material_id ? cache.rawMaterials().find(m => m.id === p.material_id) : null;
      Object.assign(data, { material_id: mat?.id ?? null, material_name: mat?.name ?? 'Yarn', grams });
      if (mat) {
        batch.set(doc(col(shopId, 'rawMaterialTx')), {
          material_id: mat.id, material_name: mat.name, tx_type: 'RETURN', qty_kg: grams / 1000,
          rate_per_kg_paise: 0, total_amount_paise: 0, loom_id: loom.id, weaver_name: `Loom ${loom.loom_no}`,
          date, notes: p.notes?.trim() || null, status: 'ACTIVE', source_type: 'LOOM_RETURN', source_id: logRef.id,
          created_by: auth.currentUser?.uid ?? null, created_at: serverTimestamp()
        });
      }
      break;
    }
    case 'OUTPUT': {
      const sarees = Math.floor(p.sarees ?? 0);
      if (!(sarees > 0)) throw new AppError('Enter how many sarees came off the loom', 'VALIDATION_ERROR', { sarees: 'Must be > 0' });
      const outputG = Math.max(0, Math.round(p.output_grams ?? 0));
      const wastageG = Math.max(0, Math.round(p.wastage_grams ?? 0));
      const itemName = p.item_name?.trim() || loom.default_item_name || 'Silk Saree';
      const toShop = !lease || lease.output_owner === 'SHOP';
      Object.assign(data, { sarees, output_grams: outputG, wastage_grams: wastageG, item_name: itemName, hsn_code: p.hsn_code?.trim() || null, to_shop_stock: toShop });
      if (toShop) {
        batch.set(doc(col(shopId, 'stockMovements')), {
          item_name: itemName, hsn_code: p.hsn_code?.trim() || null, movement_type: 'PRODUCTION', kind: 'PRODUCTION',
          qty: sarees, date, party_id: null, source_type: 'LOOM_OUTPUT', source_id: logRef.id, status: 'ACTIVE',
          notes: `Loom ${loom.loom_no}${data.worker_name ? ` · ${data.worker_name}` : ''}`, created_at: serverTimestamp()
        });
      }
      break;
    }
    case 'WAGE_PAYMENT': {
      if (lease?.wages_paid_by === 'LESSEE') throw new AppError('The lessee pays wages for this loom', 'VALIDATION_ERROR', { amount_paise: 'Not paid by shop' });
      Object.assign(data, { amount_paise: money(), payment_mode: p.payment_mode || 'CASH' });
      break;
    }
    case 'RENT_CHARGE': {
      if (!lease) throw new AppError('This loom is not rented out', 'VALIDATION_ERROR');
      const units = lease.rent_period === 'MONTHLY' ? 1 : Math.max(0, Number(p.rent_units ?? 0));
      if (!(units > 0)) throw new AppError(lease.rent_period === 'DAILY' ? 'Enter the number of days' : 'Enter the number of sarees', 'VALIDATION_ERROR', { rent_units: 'Must be > 0' });
      if (lease.rent_period === 'MONTHLY') {
        if (!/^\d{4}-\d{2}$/.test(p.period_label ?? '')) throw new AppError('Choose the month', 'VALIDATION_ERROR', { period_label: 'Required' });
        const dup = cache.loomLogs().some(l => l.loom_id === loom.id && l.kind === 'RENT_CHARGE' && l.status === 'ACTIVE' && l.period_label === p.period_label);
        if (dup) throw new AppError(`Rent for ${p.period_label} is already charged`, 'DUPLICATE_RENT', { period_label: 'Already charged' }, 409);
      }
      const g = computeRentCharge(lease, units, intra);
      if (!(g.total_paise > 0)) throw new AppError('Rent amount is zero. Set the rent on the loom first.', 'VALIDATION_ERROR');
      Object.assign(data, {
        worker_name: lease.lessee_name, period_label: p.period_label || null, rent_units: units,
        amount_paise: g.total_paise, taxable_paise: g.taxable_paise, cgst_paise: g.cgst_paise, sgst_paise: g.sgst_paise, igst_paise: g.igst_paise,
        gst_bp: lease.rent_gst_bp, gst_inclusive: lease.rent_gst_inclusive
      });
      break;
    }
    case 'RENT_RECEIPT': {
      if (!lease) throw new AppError('This loom is not rented out', 'VALIDATION_ERROR');
      Object.assign(data, { worker_name: lease.lessee_name, amount_paise: money(), payment_mode: p.payment_mode || 'CASH' });
      break;
    }
    case 'EXPENSE': {
      const amt = money();
      const g = splitGst(amt, Math.max(0, Math.floor(p.gst_bp ?? 0)), p.gst_inclusive ?? true, true);
      Object.assign(data, {
        expense_type: p.expense_type || 'REPAIR', payment_mode: p.payment_mode || 'CASH',
        amount_paise: g.total_paise, taxable_paise: g.taxable_paise, cgst_paise: g.cgst_paise, sgst_paise: g.sgst_paise, igst_paise: g.igst_paise,
        gst_bp: Math.max(0, Math.floor(p.gst_bp ?? 0))
      });
      break;
    }
    default:
      throw new AppError('Unknown loom entry', 'VALIDATION_ERROR');
  }

  batch.set(logRef, data);
  audit(batch, shopId, 'loom_log', logRef.id, 'CREATE', null, { kind: p.kind, loom_no: loom.loom_no, amount_paise: data.amount_paise ?? null, grams: data.grams ?? null, sarees: data.sarees ?? null });
  await batch.commit();
  return logRef.id;
}

/** Mark attendance for several looms' workers in one go (e.g. every morning). */
export async function markLoomAttendance(shopId: string, date: string, marks: Array<{ loom_id: string; worker_name: string; attendance: LoomAttendance }>) {
  requireDate(date, 'date');
  if (date > todayIST()) throw new AppError('Date cannot be in the future', 'VALIDATION_ERROR', { date: 'Future date' });
  const valid = marks.filter(m => m.worker_name?.trim());
  if (!valid.length) throw new AppError('No workers to mark', 'VALIDATION_ERROR');
  const batch = writeBatch(db);
  for (const m of valid) {
    const loom = cache.looms().find(l => l.id === m.loom_id);
    if (!loom) continue;
    // Replace an earlier mark for the same worker and day instead of adding a second one.
    for (const old of cache.loomLogs()) {
      if (old.kind === 'ATTENDANCE' && old.status === 'ACTIVE' && old.loom_id === m.loom_id && old.date === date
        && (old.worker_name ?? '').trim().toLowerCase() === m.worker_name.trim().toLowerCase()) {
        batch.update(ref(shopId, 'loomLogs', old.id), { status: 'VOID', void_reason: 'Re-marked', voided_at: serverTimestamp(), voided_by: auth.currentUser?.uid ?? null });
      }
    }
    batch.set(doc(col(shopId, 'loomLogs')), {
      loom_id: loom.id, loom_no: loom.loom_no, kind: 'ATTENDANCE', date, status: 'ACTIVE',
      worker_name: m.worker_name.trim(), attendance: m.attendance,
      created_by: auth.currentUser?.uid ?? null, created_at: serverTimestamp()
    });
  }
  await batch.commit();
}

export async function voidLoomLog(shopId: string, logId: string, reason: string) {
  if (!reason?.trim()) throw new AppError('Void reason is required', 'VALIDATION_ERROR', { reason: 'Required' });
  const cur = cache.loomLogs().find(l => l.id === logId);
  if (!cur) throw new AppError('Loom entry not found', 'NOT_FOUND', undefined, 404);
  if (cur.status === 'VOID') throw new AppError('This entry is already void', 'ALREADY_VOID', undefined, 409);
  if (cur.kind === 'STATUS') throw new AppError('Status history cannot be voided. Change the status again instead.', 'VALIDATION_ERROR');
  const stamp = { status: 'VOID', voided_by: auth.currentUser?.uid ?? null, voided_at: serverTimestamp(), void_reason: reason.trim() };
  const batch = writeBatch(db);
  batch.update(ref(shopId, 'loomLogs', logId), stamp);
  for (const t of cache.rawMaterialTx()) {
    if (t.source_id === logId && t.status !== 'VOID') batch.update(ref(shopId, 'rawMaterialTx', t.id), stamp);
  }
  for (const sm of cache.rawStockMovements()) {
    if (sm.source_id === logId && sm.status !== 'VOID') batch.update(ref(shopId, 'stockMovements', sm.id), stamp);
  }
  audit(batch, shopId, 'loom_log', logId, 'VOID', cur, { void_reason: reason.trim() });
  await batch.commit();
}
