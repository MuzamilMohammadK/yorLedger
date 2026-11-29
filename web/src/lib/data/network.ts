// GST network: one GSTIN = one shop, and a sale bill to a GSTIN reaches that business.
//
// gstinRegistry/{GSTIN}                 which shop owns a GSTIN (registration is refused if taken)
// gstinInbox/{GSTIN}/bills/{shop_bill}  a copy of every SALE bill made out to that GSTIN
//
// When a business joins (or already uses YorLedger), it sees the sale bills its suppliers made to
// its GSTIN and can add each one as a purchase in one tap. A bill that is already in its books
// (same supplier GSTIN + same bill number) is recognised, so nothing is entered twice.
import {
  collection, doc, getDoc, getDocs, serverTimestamp, setDoc, updateDoc, writeBatch
} from 'firebase/firestore';
import { Shop, validateGSTIN } from '@yorbalance/shared';
import { auth, db } from '../firebase';
import { cache } from './cache';
import { AppError, toIso } from './util';

export const registryRef = (gstin: string) => doc(db, 'gstinRegistry', gstin.trim().toUpperCase());
const inboxCol = (gstin: string) => collection(db, 'gstinInbox', gstin.trim().toUpperCase(), 'bills');
export const inboxRef = (gstin: string, sellerShopId: string, billId: string) =>
  doc(db, 'gstinInbox', gstin.trim().toUpperCase(), 'bills', `${sellerShopId}_${billId}`);

const refNo = (b: { invoice_prefix?: string | null; invoice_no: number | string }) => `${b.invoice_prefix ?? ''}${b.invoice_no}`;
const normRef = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^([A-Z]*)0+(\d)/, '$1$2');

/** Is this GSTIN free to register? Returns the holder's shop name when it is taken. */
export async function gstinAvailability(gstin: string): Promise<{ free: boolean; shop_name?: string }> {
  const g = gstin.trim().toUpperCase();
  if (!validateGSTIN(g).valid) return { free: true };
  try {
    const s = await getDoc(registryRef(g));
    return s.exists() ? { free: false, shop_name: s.data().shop_name ?? undefined } : { free: true };
  } catch {
    return { free: true }; // registry unreadable (not signed in yet): the rules still enforce it on save
  }
}

/** Existing shops (registered before the registry): claim their GSTIN once. */
export async function ensureGstinRegistered(shop: Shop) {
  if (!shop?.gstin || shop.status !== 'APPROVED') return;
  const r = registryRef(shop.gstin);
  try {
    const s = await getDoc(r);
    if (s.exists()) return; // ours, or a conflict the admin Risk view shows
    await setDoc(r, {
      shop_id: shop.id, owner_uid: auth.currentUser!.uid, shop_name: shop.name, created_at: serverTimestamp(), source: 'BACKFILL'
    });
  } catch (e) {
    console.warn('GSTIN registry check skipped', e);
  }
}

/** The copy of a sale bill that the buyer's GSTIN receives. Null when the buyer has no valid GSTIN. */
export function buildInboxCopy(shop: Shop, billId: string, bill: Record<string, any>, buyerGstin: string | null | undefined) {
  const g = (buyerGstin ?? '').trim().toUpperCase();
  if (bill.kind !== 'SALE' || !g || !validateGSTIN(g).valid || g === shop.gstin.toUpperCase()) return null;
  return {
    gstin: g,
    data: {
      bill_id: billId,
      buyer_gstin: g,
      seller_shop_id: shop.id,
      seller_owner_uid: auth.currentUser!.uid,
      seller_name: shop.name,
      seller_gstin: shop.gstin.toUpperCase(),
      seller_state_code: shop.state_code,
      seller_phone: shop.phone ?? '',
      seller_address: shop.address ?? '',
      invoice_no: bill.invoice_no,
      invoice_prefix: bill.invoice_prefix ?? null,
      bill_date: bill.bill_date,
      gst_bp: bill.gst_bp,
      tax_mode: bill.tax_mode ?? null,
      items: (bill.items ?? []).map((it: any) => ({ name: it.name, qty: it.qty, rate: it.rate, line_total: it.line_total, hsn_code: it.hsn_code ?? null })),
      subtotal: bill.subtotal, cgst: bill.cgst, sgst: bill.sgst, igst: bill.igst, grand_total: bill.grand_total,
      cancelled: false,
      imported_bill_id: null,
      imported_shop_id: null,
      created_at: serverTimestamp()
    }
  };
}

/** Bill deleted by the seller: the buyer sees it as cancelled. */
export async function cancelInboxCopy(shop: Shop, billId: string, buyerGstin: string | null | undefined) {
  const g = (buyerGstin ?? '').trim().toUpperCase();
  if (!g) return;
  try {
    await updateDoc(inboxRef(g, shop.id, billId), { cancelled: true, cancelled_at: serverTimestamp() });
  } catch { /* never shared */ }
}

/** One-time share of sale bills made before the network existed. */
export async function backfillInbox(shop: Shop) {
  if (shop.status !== 'APPROVED') return;
  const flag = doc(db, 'shops', shop.id, 'settings', 'network');
  try {
    if ((await getDoc(flag)).data()?.backfill_v1) return;
    let batch = writeBatch(db);
    let n = 0;
    for (const b of cache.rawBills()) {
      if (b.kind !== 'SALE') continue;
      const party = cache.rawParty(b.party_id);
      const copy = buildInboxCopy(shop, b.id, b, party?.gstin);
      if (!copy) continue;
      const r = inboxRef(copy.gstin, shop.id, b.id);
      if ((await getDoc(r)).exists()) continue;
      batch.set(r, copy.data);
      if (++n % 400 === 0) { await batch.commit(); batch = writeBatch(db); }
    }
    batch.set(flag, { backfill_v1: true, shared: n, at: serverTimestamp() }, { merge: true });
    await batch.commit();
  } catch (e) {
    console.warn('Network backfill skipped', e);
  }
}

export interface ReceivedBill {
  id: string;
  seller_shop_id: string;
  seller_name: string;
  seller_gstin: string;
  seller_state_code: string;
  seller_phone: string;
  seller_address: string;
  invoice_ref: string;
  invoice_no: number | string;
  invoice_prefix: string | null;
  bill_date: string;
  gst_bp: number;
  tax_mode: 'INTRA' | 'INTER' | null;
  items: Array<{ name: string; qty: number; rate: number; line_total: number; hsn_code: string | null }>;
  subtotal: number;
  tax: number;
  grand_total: number;
  cancelled: boolean;
  dismissed: boolean;
  imported_bill_id: string | null;
  /** Purchase already in your books for this supplier and bill number (entered by hand or imported). */
  matched_bill_id: string | null;
  created_at: string | null;
}

export async function listReceivedBills(shop: Shop): Promise<ReceivedBill[]> {
  if (!shop?.gstin || shop.status !== 'APPROVED') return [];
  const snap = await getDocs(inboxCol(shop.gstin));
  const purchases = cache.rawBills().filter(b => b.kind === 'PURCHASE');
  return snap.docs.map(d => {
    const x = d.data();
    const r = refNo(x as any);
    const match = purchases.find(p => {
      const pg = (cache.rawParty(p.party_id)?.gstin ?? '').toUpperCase();
      return (p.network_source_id === d.id) || (pg === x.seller_gstin && normRef(refNo(p as any)) === normRef(r));
    });
    return {
      id: d.id,
      seller_shop_id: x.seller_shop_id, seller_name: x.seller_name, seller_gstin: x.seller_gstin,
      seller_state_code: x.seller_state_code, seller_phone: x.seller_phone ?? '', seller_address: x.seller_address ?? '',
      invoice_ref: r, invoice_no: x.invoice_no, invoice_prefix: x.invoice_prefix ?? null,
      bill_date: x.bill_date, gst_bp: x.gst_bp, tax_mode: x.tax_mode ?? null,
      items: x.items ?? [], subtotal: x.subtotal, tax: (x.cgst ?? 0) + (x.sgst ?? 0) + (x.igst ?? 0), grand_total: x.grand_total,
      cancelled: Boolean(x.cancelled), dismissed: Boolean(x.dismissed),
      imported_bill_id: x.imported_bill_id ?? null,
      matched_bill_id: x.imported_bill_id ?? match?.id ?? null,
      created_at: toIso(x.created_at)
    };
  }).sort((a, b) => b.bill_date.localeCompare(a.bill_date));
}

export async function setReceivedDismissed(shop: Shop, id: string, dismissed: boolean) {
  await updateDoc(doc(inboxCol(shop.gstin), id), { dismissed });
}

export async function markReceivedImported(shop: Shop, id: string, billId: string) {
  await updateDoc(doc(inboxCol(shop.gstin), id), { imported_bill_id: billId, imported_shop_id: shop.id, imported_at: serverTimestamp() });
}

export function assertImportable(r: ReceivedBill) {
  if (r.cancelled) throw new AppError('The supplier cancelled this bill', 'CANCELLED', undefined, 409);
  if (r.matched_bill_id) throw new AppError('This bill is already in your purchases', 'DUPLICATE_PURCHASE', undefined, 409);
}
