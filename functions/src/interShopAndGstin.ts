import { FieldValue } from 'firebase-admin/firestore';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { db, requireAdminRoleAsync, validateGSTINServer, writeAdminAudit } from './auth';

const ALLOWED_CORS_ORIGINS = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'https://yorledger-fbb71.web.app',
  'https://yorledger-fbb71.firebaseapp.com',
];

const FUNCTION_OPTS = {
  region: 'us-central1' as const,
  cors: ALLOWED_CORS_ORIGINS,
};

const DUPLICATE_GSTIN_MSG =
  'This GSTIN is already registered with another YorLedger shop. Please verify the GSTIN or contact support.';

function normalizeGstin(raw: unknown): string {
  return String(raw ?? '').trim().toUpperCase();
}

/**
 * Checks whether a GSTIN is available for registration or owned by the caller's shop.
 * Does NOT expose any other shop's private information.
 */
export const checkGstinAvailability = onCall(FUNCTION_OPTS, async request => {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'Authentication required.');
  }
  const gstin = normalizeGstin(request.data?.gstin);
  const currentShopId = typeof request.data?.currentShopId === 'string' ? request.data.currentShopId.trim() : '';

  const gv = validateGSTINServer(gstin);
  if (!gv.valid) {
    throw new HttpsError('invalid-argument', gv.error || 'Invalid GSTIN');
  }

  const regSnap = await db.collection('gstinRegistry').doc(gstin).get();
  if (regSnap.exists) {
    const regShopId = String(regSnap.data()?.shop_id ?? '');
    if (currentShopId && regShopId === currentShopId) {
      return { available: true, ownedByCurrentShop: true, gstin };
    }
    return { available: false, ownedByCurrentShop: false, gstin, message: DUPLICATE_GSTIN_MSG };
  }

  // Fallback check against legacy shops not yet backfilled into gstinRegistry
  const legacySnap = await db.collection('shops').where('gstin', '==', gstin).limit(2).get();
  const conflict = legacySnap.docs.find(d => d.id !== currentShopId);
  if (conflict) {
    return { available: false, ownedByCurrentShop: false, gstin, message: DUPLICATE_GSTIN_MSG };
  }

  return { available: true, ownedByCurrentShop: false, gstin };
});

/**
 * Atomically reserves a GSTIN in gstinRegistry/{normalizedGSTIN} for a shop inside a Firestore transaction.
 * Releases the previous GSTIN mapping only after the new reservation succeeds.
 * Used during shop registration, resubmission/GSTIN update, and admin edits.
 */
export const reserveShopGstin = onCall(FUNCTION_OPTS, async request => {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'Authentication required.');
  }
  const uid = request.auth.uid;
  const shopId = typeof request.data?.shopId === 'string' ? request.data.shopId.trim() : '';
  const newGstin = normalizeGstin(request.data?.gstin);
  const previousGstin = normalizeGstin(request.data?.previousGstin);
  const registrationStatus = typeof request.data?.registrationStatus === 'string'
    ? request.data.registrationStatus.trim().toUpperCase()
    : 'PENDING';

  if (!shopId || shopId.includes('/')) {
    throw new HttpsError('invalid-argument', 'Valid shopId is required.');
  }
  const gv = validateGSTINServer(newGstin);
  if (!gv.valid) {
    throw new HttpsError('invalid-argument', gv.error || 'Invalid GSTIN');
  }

  const isAdmin = request.auth.token.admin === true;
  const shopRef = db.collection('shops').doc(shopId);

  await db.runTransaction(async tx => {
    const shopSnap = await tx.get(shopRef);
    if (shopSnap.exists) {
      const ownerUid = String(shopSnap.data()?.owner_uid ?? '');
      if (ownerUid !== uid && !isAdmin) {
        throw new HttpsError('permission-denied', 'You do not own this shop.');
      }
    }

    const regRef = db.collection('gstinRegistry').doc(newGstin);
    const regSnap = await tx.get(regRef);
    if (regSnap.exists) {
      const existingShopId = String(regSnap.data()?.shop_id ?? '');
      if (existingShopId && existingShopId !== shopId) {
        throw new HttpsError('already-exists', DUPLICATE_GSTIN_MSG);
      }
    }

    // Also check legacy shops if registry doc did not exist
    if (!regSnap.exists) {
      const legacySnap = await tx.get(db.collection('shops').where('gstin', '==', newGstin).limit(2));
      const conflict = legacySnap.docs.find(d => d.id !== shopId);
      if (conflict) {
        throw new HttpsError('already-exists', DUPLICATE_GSTIN_MSG);
      }
    }

    tx.set(
      regRef,
      {
        gstin: newGstin,
        shop_id: shopId,
        registration_status: registrationStatus,
        created_at: regSnap.exists ? (regSnap.data()?.created_at ?? FieldValue.serverTimestamp()) : FieldValue.serverTimestamp(),
        updated_at: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    if (previousGstin && previousGstin !== newGstin) {
      const prevRef = db.collection('gstinRegistry').doc(previousGstin);
      const prevSnap = await tx.get(prevRef);
      if (prevSnap.exists && String(prevSnap.data()?.shop_id ?? '') === shopId) {
        tx.delete(prevRef);
      }
    }
  });

  return { ok: true, gstin: newGstin, shopId };
});

/**
 * Admin-only scan & safe migration for gstinRegistry:
 * - Scans all shops for duplicate GSTINs without merging or deleting any shop.
 * - Backfills unique GSTINs into gstinRegistry/{normalizedGSTIN}.
 * - Returns an admin-only duplicate report.
 */
export const adminScanDuplicateGstins = onCall(FUNCTION_OPTS, async request => {
  const actor = await requireAdminRoleAsync(request, ['super_admin', 'support']);
  const shopsSnap = await db.collection('shops').get();

  const byGstin = new Map<string, Array<{ shop_id: string; name: string; status: string; owner_uid: string }>>();
  for (const docSnap of shopsSnap.docs) {
    const d = docSnap.data();
    const g = normalizeGstin(d.gstin);
    if (!g) continue;
    const list = byGstin.get(g) ?? [];
    list.push({
      shop_id: docSnap.id,
      name: String(d.name ?? ''),
      status: String(d.status ?? 'PENDING'),
      owner_uid: String(d.owner_uid ?? ''),
    });
    byGstin.set(g, list);
  }

  const duplicates: Array<{ gstin: string; shops: Array<{ shop_id: string; name: string; status: string }> }> = [];
  let migratedCount = 0;
  let batch = db.batch();
  let ops = 0;

  for (const [gstin, shops] of byGstin.entries()) {
    if (shops.length > 1) {
      duplicates.push({
        gstin,
        shops: shops.map(({ shop_id, name, status }) => ({ shop_id, name, status })),
      });
      continue;
    }
    const only = shops[0];
    const regRef = db.collection('gstinRegistry').doc(gstin);
    batch.set(
      regRef,
      {
        gstin,
        shop_id: only.shop_id,
        registration_status: only.status,
        created_at: FieldValue.serverTimestamp(),
        updated_at: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
    ops++;
    migratedCount++;
    if (ops >= 400) {
      await batch.commit();
      batch = db.batch();
      ops = 0;
    }
  }
  if (ops > 0) {
    await batch.commit();
  }

  await writeAdminAudit({
    actor,
    action: 'GSTIN_REGISTRY_SCAN',
    targetShopId: 'gstinRegistry',
    reason: `Scanned shops for duplicate GSTINs and backfilled ${migratedCount} unique entries (${duplicates.length} duplicate GSTINs found)`,
  });

  return {
    total_shops: shopsSnap.size,
    unique_migrated: migratedCount,
    duplicate_count: duplicates.length,
    duplicates,
  };
});

/**
 * Automatic idempotent inter-shop invoice delivery after a SALE bill is saved.
 * - Verifies caller owns sellerShopId and that sellerShopId is APPROVED.
 * - Reads original SALE bill from shops/{sellerShopId}/bills/{billId}.
 * - Looks up buyer GSTIN in gstinRegistry (with shopDirectory/shops fallback).
 * - If no eligible active non-self buyer shop exists, returns { delivered: false, reason: 'NOT_REGISTERED' }.
 * - Otherwise atomically creates interShopInvoices/{sellerShopId__billId} (idempotent),
 *   appends SENT event, and writes a real-time notification to the buyer shop owner.
 */
export const deliverInterShopInvoice = onCall(FUNCTION_OPTS, async request => {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'Authentication required.');
  }
  const uid = request.auth.uid;
  const sellerShopId = typeof request.data?.sellerShopId === 'string' ? request.data.sellerShopId.trim() : '';
  const billId = typeof request.data?.billId === 'string' ? request.data.billId.trim() : '';
  const buyerGstinFallback = normalizeGstin(request.data?.buyerGstin);

  if (!sellerShopId || !billId || sellerShopId.includes('/') || billId.includes('/')) {
    throw new HttpsError('invalid-argument', 'Valid sellerShopId and billId are required.');
  }

  // Verify seller shop ownership & approval
  const sellerRef = db.collection('shops').doc(sellerShopId);
  const sellerSnap = await sellerRef.get();
  if (!sellerSnap.exists) {
    throw new HttpsError('not-found', 'Seller shop not found.');
  }
  const sellerData = sellerSnap.data()!;
  if (String(sellerData.owner_uid ?? '') !== uid) {
    const userDoc = await db.collection('users').doc(uid).get();
    const sameShop = userDoc.exists && String(userDoc.data()?.shop_id ?? '') === sellerShopId;
    if (!sameShop) {
      throw new HttpsError('permission-denied', 'You are not authorized for this seller shop.');
    }
  }
  if (String(sellerData.status ?? '') !== 'APPROVED') {
    throw new HttpsError('failed-precondition', 'Seller shop must be approved to deliver invoices.');
  }

  // Verify original SALE bill exists and is active
  const billRef = sellerRef.collection('bills').doc(billId);
  const billSnap = await billRef.get();
  if (!billSnap.exists) {
    throw new HttpsError('not-found', 'Original sales invoice not found.');
  }
  const bill = billSnap.data()!;
  if (String(bill.kind ?? '') !== 'SALE' || bill.deleted_at) {
    return { delivered: false, reason: 'NOT_A_SALE' };
  }

  // Read buyer GSTIN from trusted server-side party record first
  let buyerGstin = '';
  if (typeof bill.party_id === 'string' && bill.party_id) {
    const partySnap = await sellerRef.collection('parties').doc(bill.party_id).get();
    if (partySnap.exists) {
      buyerGstin = normalizeGstin(partySnap.data()?.gstin);
    }
  }
  if (!buyerGstin) {
    buyerGstin = buyerGstinFallback;
  }

  if (!buyerGstin) {
    return { delivered: false, reason: 'NOT_REGISTERED' };
  }
  const buyerGv = validateGSTINServer(buyerGstin);
  if (!buyerGv.valid) {
    return { delivered: false, reason: 'INVALID_GSTIN' };
  }

  // Resolve buyer shop via canonical gstinRegistry first, then shopDirectory/shops fallback
  let buyerShopId = '';
  const regSnap = await db.collection('gstinRegistry').doc(buyerGstin).get();
  if (regSnap.exists) {
    buyerShopId = String(regSnap.data()?.shop_id ?? '');
  } else {
    const dirSnap = await db.collection('shopDirectory').where('gstin', '==', buyerGstin).limit(2).get();
    const activeDir = dirSnap.docs.find(d => d.id !== sellerShopId && d.data()?.status === 'APPROVED');
    if (activeDir) {
      buyerShopId = activeDir.id;
    } else {
      const shopMatch = await db.collection('shops').where('gstin', '==', buyerGstin).where('status', '==', 'APPROVED').limit(2).get();
      const activeShop = shopMatch.docs.find(d => d.id !== sellerShopId);
      if (activeShop) buyerShopId = activeShop.id;
    }
  }

  if (!buyerShopId || buyerShopId === sellerShopId) {
    return { delivered: false, reason: 'NOT_REGISTERED' };
  }

  const buyerSnap = await db.collection('shops').doc(buyerShopId).get();
  if (!buyerSnap.exists) {
    return { delivered: false, reason: 'NOT_REGISTERED' };
  }
  const buyerData = buyerSnap.data()!;
  if (String(buyerData.status ?? '') !== 'APPROVED') {
    return { delivered: false, reason: 'BUYER_NOT_ACTIVE' };
  }
  if (normalizeGstin(buyerData.gstin) !== buyerGstin) {
    return { delivered: false, reason: 'GSTIN_MISMATCH' };
  }

  const exchangeId = `${sellerShopId}__${billId}__${buyerShopId}`;
  const exRef = db.collection('interShopInvoices').doc(exchangeId);

  const txResult = await db.runTransaction(async tx => {
    const [txBillSnap, existingEx] = await Promise.all([tx.get(billRef), tx.get(exRef)]);
    if (!txBillSnap.exists || txBillSnap.data()?.deleted_at) {
      throw new HttpsError('not-found', 'Original sales invoice not found.');
    }
    const txBill = txBillSnap.data()!;
    if (existingEx.exists) {
      const existingStatus = String(existingEx.data()?.status ?? 'PENDING_ACCEPTANCE');
      if (existingStatus !== 'CANCELLED') {
        return {
          delivered: true,
          alreadyDelivered: true,
          exchangeId,
          buyerShopId,
          buyerShopName: String(buyerData.name ?? ''),
          buyerGstin,
          status: existingStatus,
        };
      }
    }

    const items = Array.isArray(txBill.items) ? txBill.items : [];
    const invoiceNoNum = Number(txBill.invoice_no ?? 0);
    const invoicePrefix = typeof txBill.invoice_prefix === 'string' && txBill.invoice_prefix ? txBill.invoice_prefix : null;
    const formattedNo = invoicePrefix ? `${invoicePrefix}${invoiceNoNum}` : String(invoiceNoNum);
    const subtotal = Number(txBill.subtotal ?? 0);
    const cgst = Number(txBill.cgst ?? 0);
    const sgst = Number(txBill.sgst ?? 0);
    const igst = Number(txBill.igst ?? 0);
    const grandTotal = Number(txBill.grand_total ?? subtotal + cgst + sgst + igst);
    const nowIso = new Date().toISOString();

    const exchangeDoc = {
      exchange_id: exchangeId,
      seller_shop_id: sellerShopId,
      buyer_shop_id: buyerShopId,
      seller_uid: uid,
      seller_shop_name_snapshot: String(sellerData.name ?? ''),
      seller_gstin_snapshot: normalizeGstin(sellerData.gstin),
      seller_address_snapshot: String(sellerData.address ?? ''),
      seller_state_snapshot: String(sellerData.state ?? ''),
      seller_state_code_snapshot: String(sellerData.state_code ?? ''),
      buyer_shop_name_snapshot: String(buyerData.name ?? ''),
      buyer_gstin_snapshot: buyerGstin,
      buyer_address_snapshot: String(buyerData.address ?? ''),
      buyer_state_snapshot: String(buyerData.state ?? ''),
      buyer_state_code_snapshot: String(buyerData.state_code ?? ''),
      original_invoice_id: billId,
      original_invoice_number: formattedNo,
      invoice_no_num: invoiceNoNum,
      invoice_prefix: invoicePrefix,
      invoice_date: String(txBill.bill_date ?? nowIso.slice(0, 10)),
      due_date: txBill.remind_on ?? null,
      payment_terms: null,
      invoice_snapshot: {
        items: items.map((it: any) => ({
          name: String(it.name ?? ''),
          description: null,
          hsn_code: it.hsn_code ?? null,
          qty: Number(it.qty ?? 0),
          unit: 'PCS',
          rate: Number(it.rate ?? 0),
          discount_paise: 0,
          taxable_paise: Number(it.line_total ?? 0),
          gst_bp: Number(txBill.gst_bp ?? 0),
          tax_paise: 0,
          line_total: Number(it.line_total ?? 0),
        })),
        gst_bp: Number(txBill.gst_bp ?? 0),
        tax_mode: txBill.tax_mode === 'INTER' ? 'INTER' : 'INTRA',
        subtotal,
        discount_total: 0,
        taxable_amount: subtotal,
        cgst,
        sgst,
        igst,
        other_charges: 0,
        round_off: 0,
        grand_total: grandTotal,
        notes: txBill.notes ?? null,
      },
      invoice_total: grandTotal,
      status: 'PENDING_ACCEPTANCE',
      sent_at: FieldValue.serverTimestamp(),
      delivered_at: FieldValue.serverTimestamp(),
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
    };

    tx.set(exRef, exchangeDoc);
    const evRef = exRef.collection('events').doc();
    tx.set(evRef, {
      id: evRef.id,
      type: 'SENT',
      actor_uid: uid,
      actor_shop_id: sellerShopId,
      note: `Automatically delivered to ${String(buyerData.name ?? '')} (${buyerGstin})`,
      at: FieldValue.serverTimestamp(),
    });

    const buyerOwnerUid = String(buyerData.owner_uid ?? '');
    if (buyerOwnerUid) {
      const notifId = `intershop_rx_${exchangeId}`;
      tx.set(db.collection('users').doc(buyerOwnerUid).collection('notifications').doc(notifId), {
        kind: 'INTER_SHOP_INVOICE_RECEIVED',
        event_key: notifId,
        payload: {
          exchange_id: exchangeId,
          seller_shop_id: sellerShopId,
          seller_shop_name: String(sellerData.name ?? ''),
          seller_gstin: normalizeGstin(sellerData.gstin),
          invoice_number: formattedNo,
          grand_total: grandTotal,
        },
        read_at: null,
        dismissed_at: null,
        created_at: FieldValue.serverTimestamp(),
      });
    }

    return {
      delivered: true,
      alreadyDelivered: false,
      exchangeId,
      buyerShopId,
      buyerShopName: String(buyerData.name ?? ''),
      buyerGstin,
      status: 'PENDING_ACCEPTANCE',
    };
  });

  return txResult;
});
