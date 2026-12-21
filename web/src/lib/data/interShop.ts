import {
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Unsubscribe,
  where,
} from 'firebase/firestore';
import {
  canBuyerActOnExchange,
  canSellerCancelExchange,
  DisputeCategory,
  InterShopEvent,
  InterShopInvoice,
  InterShopInvoiceStatus,
  isFeatureEnabledForShop,
  Shop,
  ShopDirectoryEntry,
  Transaction,
  validateExchangeAcceptance,
  validateGSTIN,
  validateInterShopSend,
} from '@yorbalance/shared';
import { httpsCallable } from 'firebase/functions';
import { auth, db, functions } from '../firebase';
import { cache } from './cache';
import { AppError, todayIST, toIso } from './util';
import { isTransientFirestoreError, reportListenerConnected, reportListenerError } from '../firestoreDiagnostics';

function mapDirectoryDoc(id: string, d: Record<string, any>): ShopDirectoryEntry {
  return {
    shop_id: id,
    name: String(d.name ?? ''),
    gstin: String(d.gstin ?? ''),
    address: String(d.address ?? ''),
    state: String(d.state ?? ''),
    state_code: String(d.state_code ?? ''),
    pin_code: d.pin_code ?? null,
    status: (d.status ?? 'PENDING') as ShopDirectoryEntry['status'],
    updated_at: toIso(d.updated_at),
  };
}

function mapExchangeDoc(id: string, d: Record<string, any>): InterShopInvoice {
  return {
    exchange_id: id,
    seller_shop_id: String(d.seller_shop_id ?? ''),
    buyer_shop_id: String(d.buyer_shop_id ?? ''),
    seller_uid: String(d.seller_uid ?? ''),
    seller_shop_name_snapshot: String(d.seller_shop_name_snapshot ?? ''),
    seller_gstin_snapshot: String(d.seller_gstin_snapshot ?? ''),
    seller_address_snapshot: String(d.seller_address_snapshot ?? ''),
    seller_state_snapshot: String(d.seller_state_snapshot ?? ''),
    seller_state_code_snapshot: String(d.seller_state_code_snapshot ?? ''),
    buyer_shop_name_snapshot: String(d.buyer_shop_name_snapshot ?? ''),
    buyer_gstin_snapshot: String(d.buyer_gstin_snapshot ?? ''),
    buyer_address_snapshot: String(d.buyer_address_snapshot ?? ''),
    buyer_state_snapshot: String(d.buyer_state_snapshot ?? ''),
    buyer_state_code_snapshot: String(d.buyer_state_code_snapshot ?? ''),
    original_invoice_id: String(d.original_invoice_id ?? ''),
    original_invoice_number: String(d.original_invoice_number ?? ''),
    invoice_no_num: Number(d.invoice_no_num ?? 0),
    invoice_prefix: d.invoice_prefix ?? null,
    invoice_date: String(d.invoice_date ?? ''),
    due_date: d.due_date ?? null,
    payment_terms: d.payment_terms ?? null,
    invoice_snapshot: d.invoice_snapshot,
    invoice_total: Number(d.invoice_total ?? 0),
    status: (d.status ?? 'PENDING_ACCEPTANCE') as InterShopInvoiceStatus,
    sent_at: toIso(d.sent_at) ?? new Date().toISOString(),
    delivered_at: toIso(d.delivered_at),
    accepted_at: toIso(d.accepted_at),
    accepted_by: d.accepted_by ?? null,
    rejected_at: toIso(d.rejected_at),
    rejected_by: d.rejected_by ?? null,
    rejection_reason: d.rejection_reason ?? null,
    dispute_details: d.dispute_details ?? null,
    cancelled_at: toIso(d.cancelled_at),
    cancelled_by: d.cancelled_by ?? null,
    cancellation_reason: d.cancellation_reason ?? null,
    purchase_entry_id: d.purchase_entry_id ?? null,
    schema_version: Number(d.schema_version ?? 1),
  };
}

/** Syncs the current shop's minimal verified business directory entry. */
export type AutoDeliveryResult =
  | {
      status: 'DELIVERED';
      exchangeId: string;
      buyerShopId: string;
      buyerShopName: string;
      buyerGstin: string;
      alreadyDelivered?: boolean;
    }
  | {
      status: 'NOT_REGISTERED';
      message: string;
    }
  | {
      status: 'FAILED';
      error: string;
    };

export const NOT_REGISTERED_DELIVERY_MESSAGE =
  'Invoice saved successfully. The buyer is not registered on YorLedger, so automatic delivery was unavailable. The invoice remains in your Sales History.';

function classifyDeliveryError(err: any): string {
  const code = String(err?.code ?? '').toLowerCase();
  const msg = String(err?.message ?? '');
  if (code.includes('unauthenticated')) return 'Please sign in again to deliver this invoice.';
  if (code.includes('permission-denied')) return 'You are not authorized to deliver invoices for this shop.';
  if (code.includes('not-found')) return 'Original sales invoice or shop record was not found.';
  if (code.includes('failed-precondition')) return msg || 'Shop must be approved to deliver invoices.';
  if (code.includes('deadline-exceeded') || msg.toLowerCase().includes('timeout')) {
    return 'Delivery request timed out. Your sales invoice is saved; you can safely retry delivery.';
  }
  if (
    code.includes('unavailable') ||
    code.includes('internal') ||
    msg.toLowerCase().includes('cors') ||
    msg.toLowerCase().includes('failed to fetch') ||
    msg.toLowerCase().includes('network')
  ) {
    return 'Inter-shop delivery service is currently unreachable (Cloud Function unavailable or CORS blocked). Your sales invoice remains safely saved in Sales History.';
  }
  return msg || 'Automatic delivery service unavailable.';
}

const inFlightDeliveries = new Map<string, Promise<AutoDeliveryResult>>();

/**
 * Automatically checks whether the buyer GSTIN belongs to an eligible registered YorLedger shop
 * and delivers the sales invoice to their Received Bills via the authoritative
 * deliverInterShopInvoice Cloud Function. Never performs direct client-side exchange writes
 * and never rolls back the seller's original sales invoice.
 */
export async function autoDeliverSaleInvoice(params: {
  sellerShopId: string;
  billId: string;
  buyerGstin?: string | null;
  sellerShop?: Shop;
  bill?: Transaction;
}): Promise<AutoDeliveryResult> {
  const gstin = String(params.buyerGstin ?? '').trim().toUpperCase();
  if (!gstin || !validateGSTIN(gstin).valid) {
    return { status: 'NOT_REGISTERED', message: NOT_REGISTERED_DELIVERY_MESSAGE };
  }
  const key = `${params.sellerShopId}__${params.billId}__${gstin}`;
  const existing = inFlightDeliveries.get(key);
  if (existing) return existing;

  const task = (async (): Promise<AutoDeliveryResult> => {
    try {
      const call = httpsCallable<
        { sellerShopId: string; billId: string; buyerGstin: string },
        {
          delivered: boolean;
          alreadyDelivered?: boolean;
          exchangeId?: string;
          buyerShopId?: string;
          buyerShopName?: string;
          buyerGstin?: string;
          reason?: string;
        }
      >(functions, 'deliverInterShopInvoice');
      const res = await call({
        sellerShopId: params.sellerShopId,
        billId: params.billId,
        buyerGstin: gstin,
      });
      const data = res.data;
      if (data.delivered && data.exchangeId && data.buyerShopId) {
        return {
          status: 'DELIVERED',
          exchangeId: data.exchangeId,
          buyerShopId: data.buyerShopId,
          buyerShopName: data.buyerShopName ?? '',
          buyerGstin: data.buyerGstin ?? gstin,
          alreadyDelivered: data.alreadyDelivered,
        };
      }
      return { status: 'NOT_REGISTERED', message: NOT_REGISTERED_DELIVERY_MESSAGE };
    } catch (err: any) {
      return {
        status: 'FAILED',
        error: classifyDeliveryError(err),
      };
    } finally {
      inFlightDeliveries.delete(key);
    }
  })();

  inFlightDeliveries.set(key, task);
  return task;
}

export async function ensureShopDirectoryEntry(shop: Shop): Promise<void> {
  if (!auth.currentUser || !shop.id) return;
  try {
    await setDoc(
      doc(db, 'shopDirectory', shop.id),
      {
        shop_id: shop.id,
        name: shop.name,
        gstin: shop.gstin,
        address: shop.address ?? '',
        state: shop.state ?? '',
        state_code: shop.state_code,
        pin_code: shop.pin_code ?? null,
        status: shop.status,
        updated_at: serverTimestamp(),
      },
      { merge: true }
    );
  } catch {
    // Non-blocking directory sync
  }
}

export async function searchRegisteredShops(
  queryText: string,
  excludeShopId: string
): Promise<ShopDirectoryEntry[]> {
  if (!auth.currentUser) return [];
  const snap = await getDocs(
    query(collection(db, 'shopDirectory'), where('status', '==', 'APPROVED'))
  );
  const needle = queryText.trim().toLowerCase();
  const upperNeedle = queryText.trim().toUpperCase();
  return snap.docs
    .map(d => mapDirectoryDoc(d.id, d.data()))
    .filter(s => s.shop_id !== excludeShopId)
    .filter(
      s =>
        !needle ||
        s.name.toLowerCase().includes(needle) ||
        s.gstin.toUpperCase().includes(upperNeedle) ||
        s.state.toLowerCase().includes(needle)
    )
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function findRegisteredShopByGstin(
  rawGstin: string,
  excludeShopId: string
): Promise<ShopDirectoryEntry | null> {
  const g = rawGstin.trim().toUpperCase();
  const v = validateGSTIN(g);
  if (!v.valid) throw new AppError(v.error ?? 'Invalid GSTIN', 'VALIDATION_ERROR');
  const snap = await getDocs(
    query(
      collection(db, 'shopDirectory'),
      where('status', '==', 'APPROVED'),
      where('gstin', '==', g)
    )
  );
  const match = snap.docs.map(d => mapDirectoryDoc(d.id, d.data())).find(s => s.shop_id !== excludeShopId);
  return match ?? null;
}

export function watchReceivedInvoices(
  shopId: string,
  cb: (items: InterShopInvoice[]) => void
): Unsubscribe {
  if (!auth.currentUser || !shopId) return () => undefined;
  return onSnapshot(
    query(
      collection(db, 'interShopInvoices'),
      where('buyer_shop_id', '==', shopId),
      orderBy('sent_at', 'desc')
    ),
    snap => {
      reportListenerConnected();
      cb(snap.docs.map(d => mapExchangeDoc(d.id, d.data())));
    },
    err => {
      reportListenerError(err, 'interShop.received');
      if (!isTransientFirestoreError(err)) cb([]);
    }
  );
}

export function watchSentInvoices(
  shopId: string,
  cb: (items: InterShopInvoice[]) => void
): Unsubscribe {
  if (!auth.currentUser || !shopId) return () => undefined;
  return onSnapshot(
    query(
      collection(db, 'interShopInvoices'),
      where('seller_shop_id', '==', shopId),
      orderBy('sent_at', 'desc')
    ),
    snap => {
      reportListenerConnected();
      cb(snap.docs.map(d => mapExchangeDoc(d.id, d.data())));
    },
    err => {
      reportListenerError(err, 'interShop.sent');
      if (!isTransientFirestoreError(err)) cb([]);
    }
  );
}

export async function getExchangeEvents(exchangeId: string): Promise<InterShopEvent[]> {
  const snap = await getDocs(
    query(collection(db, 'interShopInvoices', exchangeId, 'events'), orderBy('at', 'asc'))
  );
  return snap.docs.map(d => {
    const x = d.data();
    return {
      id: d.id,
      type: x.type,
      actor_uid: String(x.actor_uid ?? ''),
      actor_shop_id: String(x.actor_shop_id ?? ''),
      note: x.note ?? null,
      at: toIso(x.at) ?? '',
    };
  });
}

export async function sendInvoiceToShop(params: {
  sellerShop: Shop;
  buyer: ShopDirectoryEntry;
  bill: Transaction;
  paymentTerms?: string | null;
}): Promise<InterShopInvoice> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new AppError('Authentication required', 'UNAUTHENTICATED');

  const check = validateInterShopSend({
    sellerShopId: params.sellerShop.id,
    sellerStatus: params.sellerShop.status,
    sellerGstin: params.sellerShop.gstin,
    buyer: params.buyer,
    invoiceKind: params.bill.type,
    grandTotal: params.bill.grand_total_paise,
  });
  if (!check.valid) throw new AppError(check.error ?? 'Cannot send invoice', 'VALIDATION_ERROR');

  const res = await autoDeliverSaleInvoice({
    sellerShopId: params.sellerShop.id,
    billId: params.bill.id,
    buyerGstin: params.buyer.gstin,
  });
  if (res.status === 'FAILED') {
    throw new AppError(res.error, 'DELIVERY_FAILED');
  }
  if (res.status === 'NOT_REGISTERED') {
    throw new AppError(res.message, 'NOT_REGISTERED');
  }

  const saved = await getDoc(doc(db, 'interShopInvoices', res.exchangeId));
  if (!saved.exists()) {
    throw new AppError('Delivered exchange record could not be loaded.', 'NOT_FOUND', undefined, 404);
  }
  return mapExchangeDoc(saved.id, saved.data()!);
}

export async function acceptReceivedInvoice(params: {
  exchangeId: string;
  buyerShop: Shop;
  itemMappings?: Record<string, string>;
}): Promise<{ purchaseId: string }> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new AppError('Authentication required', 'UNAUTHENTICATED');
  const actorEmail = auth.currentUser?.email || uid;

  const exRef = doc(db, 'interShopInvoices', params.exchangeId);
  const preSnap = await getDoc(exRef);
  if (!preSnap.exists()) throw new AppError('Received invoice not found.', 'NOT_FOUND', undefined, 404);
  const preData = mapExchangeDoc(preSnap.id, preSnap.data());

  // Match existing supplier in buyer's parties by GSTIN (or create one inside the transaction)
  const supplierMatch = cache
    .parties()
    .find(
      p =>
        (p.gstin ?? '').trim().toUpperCase() === preData.seller_gstin_snapshot.trim().toUpperCase()
    );

  const newBillRef = doc(collection(db, 'shops', params.buyerShop.id, 'bills'));
  const newPartyRef = supplierMatch
    ? doc(db, 'shops', params.buyerShop.id, 'parties', supplierMatch.id)
    : doc(collection(db, 'shops', params.buyerShop.id, 'parties'));
  const stockEnabled = isFeatureEnabledForShop(params.buyerShop, 'stock_management');

  await runTransaction(db, async tx => {
    const exSnap = await tx.get(exRef);
    if (!exSnap.exists()) throw new AppError('Received invoice not found.', 'NOT_FOUND', undefined, 404);
    const ex = mapExchangeDoc(exSnap.id, exSnap.data());

    const valid = validateExchangeAcceptance({
      exchange: ex,
      currentShopId: params.buyerShop.id,
      currentShopStatus: params.buyerShop.status,
    });
    if (!valid.valid) throw new AppError(valid.error ?? 'Cannot accept invoice', 'VALIDATION_ERROR');

    if (!supplierMatch) {
      tx.set(newPartyRef, {
        name: ex.seller_shop_name_snapshot,
        owner_name: ex.seller_shop_name_snapshot,
        type: 'SUPPLIER',
        phone: '0000000000',
        gstin: ex.seller_gstin_snapshot,
        address: ex.seller_address_snapshot || '',
        state: ex.seller_state_snapshot || '',
        state_code: ex.seller_state_code_snapshot,
        joined_on: todayIST(),
        created_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      });
    }

    const snap = ex.invoice_snapshot;
    const taxMode: 'INTRA' | 'INTER' =
      ex.seller_state_code_snapshot && params.buyerShop.state_code
        ? ex.seller_state_code_snapshot === params.buyerShop.state_code
          ? 'INTRA'
          : 'INTER'
        : snap.tax_mode;

    const billItems = snap.items.map(it => ({
      name: it.name,
      qty: it.qty,
      rate: it.rate,
      line_total: it.line_total,
      hsn_code: it.hsn_code ?? null,
    }));

    tx.set(newBillRef, {
      kind: 'PURCHASE',
      party_id: newPartyRef.id,
      party_name: ex.seller_shop_name_snapshot,
      party_phone: null,
      party_type: 'SUPPLIER',
      invoice_no: Math.max(1, ex.invoice_no_num || 1),
      invoice_prefix: ex.invoice_prefix ?? null,
      bill_date: ex.invoice_date,
      gst_bp: snap.gst_bp,
      tax_mode: taxMode,
      items: billItems,
      hsn_code: null,
      subtotal: snap.subtotal,
      cgst: taxMode === 'INTRA' ? snap.cgst : 0,
      sgst: taxMode === 'INTRA' ? snap.sgst : 0,
      igst: taxMode === 'INTER' ? (snap.igst || snap.cgst + snap.sgst) : 0,
      grand_total: snap.grand_total,
      paid_total: 0,
      returned_total: 0,
      returned_qty: {},
      amount_due: snap.grand_total,
      status: 'PENDING',
      remind_on: ex.due_date ?? null,
      remind_lead_days: ex.due_date ? 3 : null,
      notes: snap.notes ?? `Accepted from ${ex.seller_shop_name_snapshot} (#${ex.original_invoice_number})`,
      source: 'INTER_SHOP',
      exchange_id: ex.exchange_id,
      seller_shop_id: ex.seller_shop_id,
      seller_gstin: ex.seller_gstin_snapshot,
      original_invoice_id: ex.original_invoice_id,
      original_invoice_number: ex.original_invoice_number,
      accepted_at: serverTimestamp(),
      created_at: serverTimestamp(),
      updated_at: serverTimestamp(),
    });

    if (stockEnabled) {
      for (const it of billItems) {
        const targetItemName = params.itemMappings?.[it.name]?.trim() || it.name;
        tx.set(doc(collection(db, 'shops', params.buyerShop.id, 'stockMovements')), {
          item_name: targetItemName,
          hsn_code: it.hsn_code ?? null,
          date: ex.invoice_date,
          kind: 'PURCHASE',
          movement_type: 'PURCHASE',
          qty: it.qty,
          rate_paise: it.rate,
          bill_id: newBillRef.id,
          party_id: newPartyRef.id,
          party_name: ex.seller_shop_name_snapshot,
          ref_no: ex.original_invoice_number,
          status: 'ACTIVE',
          created_at: serverTimestamp(),
        });
      }
    }

    const nowIso = new Date().toISOString();
    tx.update(exRef, {
      status: 'ACCEPTED',
      purchase_entry_id: newBillRef.id,
      accepted_at: nowIso,
      accepted_by: actorEmail,
    });

    const evRef = doc(collection(db, 'interShopInvoices', ex.exchange_id, 'events'));
    tx.set(evRef, {
      id: evRef.id,
      type: 'ACCEPTED',
      actor_uid: uid,
      actor_shop_id: params.buyerShop.id,
      note: `Accepted invoice #${ex.original_invoice_number}; created purchase ${newBillRef.id}`,
      at: nowIso,
    });

    tx.set(doc(collection(db, 'shops', params.buyerShop.id, 'audit')), {
      actor_uid: uid,
      entity: 'bill',
      entity_id: newBillRef.id,
      action: 'INTER_SHOP_ACCEPT',
      before: null,
      after: {
        exchange_id: ex.exchange_id,
        seller_shop_id: ex.seller_shop_id,
        invoice_no: ex.original_invoice_number,
        grand_total: snap.grand_total,
      },
      at: serverTimestamp(),
    });
  });

  return { purchaseId: newBillRef.id };
}

export async function rejectReceivedInvoice(params: {
  exchangeId: string;
  buyerShopId: string;
  reason: string;
}): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new AppError('Authentication required', 'UNAUTHENTICATED');
  const cleanReason = params.reason.trim();
  if (!cleanReason) throw new AppError('Rejection reason is required.', 'VALIDATION_ERROR');
  const actorEmail = auth.currentUser?.email || uid;
  const exRef = doc(db, 'interShopInvoices', params.exchangeId);

  await runTransaction(db, async tx => {
    const snap = await tx.get(exRef);
    if (!snap.exists()) throw new AppError('Invoice not found.', 'NOT_FOUND', undefined, 404);
    const ex = mapExchangeDoc(snap.id, snap.data());
    if (ex.buyer_shop_id !== params.buyerShopId) {
      throw new AppError('Not authorized for this invoice.', 'FORBIDDEN');
    }
    if (!canBuyerActOnExchange(ex.status)) {
      throw new AppError(`Cannot reject invoice in ${ex.status} status.`, 'VALIDATION_ERROR');
    }

    const nowIso = new Date().toISOString();
    tx.update(exRef, {
      status: 'REJECTED',
      rejection_reason: cleanReason,
      rejected_by: actorEmail,
      rejected_at: nowIso,
    });
    const evRef = doc(collection(db, 'interShopInvoices', ex.exchange_id, 'events'));
    tx.set(evRef, {
      id: evRef.id,
      type: 'REJECTED',
      actor_uid: uid,
      actor_shop_id: params.buyerShopId,
      note: cleanReason,
      at: nowIso,
    });
  });
}

export async function disputeReceivedInvoice(params: {
  exchangeId: string;
  buyerShopId: string;
  category: DisputeCategory;
  explanation: string;
}): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new AppError('Authentication required', 'UNAUTHENTICATED');
  const cleanExp = params.explanation.trim();
  if (!cleanExp) throw new AppError('Dispute explanation is required.', 'VALIDATION_ERROR');
  const actorEmail = auth.currentUser?.email || uid;
  const exRef = doc(db, 'interShopInvoices', params.exchangeId);

  await runTransaction(db, async tx => {
    const snap = await tx.get(exRef);
    if (!snap.exists()) throw new AppError('Invoice not found.', 'NOT_FOUND', undefined, 404);
    const ex = mapExchangeDoc(snap.id, snap.data());
    if (ex.buyer_shop_id !== params.buyerShopId) {
      throw new AppError('Not authorized for this invoice.', 'FORBIDDEN');
    }
    if (!canBuyerActOnExchange(ex.status)) {
      throw new AppError(`Cannot dispute invoice in ${ex.status} status.`, 'VALIDATION_ERROR');
    }

    const nowIso = new Date().toISOString();
    tx.update(exRef, {
      status: 'DISPUTED',
      dispute_details: {
        category: params.category,
        explanation: cleanExp,
        raised_by: actorEmail,
        raised_at: nowIso,
      },
    });
    const evRef = doc(collection(db, 'interShopInvoices', ex.exchange_id, 'events'));
    tx.set(evRef, {
      id: evRef.id,
      type: 'DISPUTED',
      actor_uid: uid,
      actor_shop_id: params.buyerShopId,
      note: `[${params.category}] ${cleanExp}`,
      at: nowIso,
    });
  });
}

export async function cancelSentInvoice(params: {
  exchangeId: string;
  sellerShopId: string;
  reason: string;
}): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new AppError('Authentication required', 'UNAUTHENTICATED');
  const cleanReason = params.reason.trim() || 'Cancelled by seller';
  const actorEmail = auth.currentUser?.email || uid;
  const exRef = doc(db, 'interShopInvoices', params.exchangeId);

  await runTransaction(db, async tx => {
    const snap = await tx.get(exRef);
    if (!snap.exists()) throw new AppError('Sent invoice not found.', 'NOT_FOUND', undefined, 404);
    const ex = mapExchangeDoc(snap.id, snap.data());
    if (ex.seller_shop_id !== params.sellerShopId) {
      throw new AppError('Not authorized for this invoice.', 'FORBIDDEN');
    }
    if (!canSellerCancelExchange(ex.status)) {
      throw new AppError('Accepted or finalized invoices cannot be cancelled.', 'VALIDATION_ERROR');
    }

    const nowIso = new Date().toISOString();
    tx.update(exRef, {
      status: 'CANCELLED',
      cancellation_reason: cleanReason,
      cancelled_by: actorEmail,
      cancelled_at: nowIso,
    });
    const evRef = doc(collection(db, 'interShopInvoices', ex.exchange_id, 'events'));
    tx.set(evRef, {
      id: evRef.id,
      type: 'CANCELLED',
      actor_uid: uid,
      actor_shop_id: params.sellerShopId,
      note: cleanReason,
      at: nowIso,
    });
  });
}
