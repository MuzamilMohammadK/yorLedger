// YorLedger data API used by every screen.
//
// Backed directly by Firestore (Spark plan, no server). Access control lives in
// firestore.rules; the active shop always comes from the signed-in session,
// never from the URL, a request body or localStorage.
import {
  RegisterShopPayload, ResubmitShopPayload, AdminDecisionPayload, Shop, PartyType,
  CreatePartyPayload, UpdatePartyPayload, HistoryFilterOptions, DuesFilterOptions,
  ReportFilterOptions, InvoiceSettings, NotificationSettings, AppPreferences,
  UpdateShopProfilePayload, UpdateGSTSettingsPayload, DateRangeOption, LedgerFilterOptions,
  CreateBillPayload, PaymentPayload, ReturnPayload, ShopPartnerRole, ShopSettingsData, ShopDocumentType,
  computePartnerReport, resolveReportPeriod,
  DashboardPeriod, DashBill, dashboardFigures, dashboardSeries, toIstDateKey,
  computeBusinessDashboard, BusinessBillInput, BusinessPaymentInput, BusinessReturnInput,
  ReportBill, purchaseLedger, salesLedger, jobWorkLedger, gstDashboard,
  TallyFilter, TallyMovementKind, buildTally, computeHsnBalances, summarizePolishing,
  allocatePolishPayments, FEATURE_DISABLED_MESSAGE, isFeatureEnabledForShop
} from '@yorbalance/shared';
import { collection, getDocs, limit as firestoreLimit, orderBy, query } from 'firebase/firestore';
import { auth, db } from './firebase';
import { cache } from './data/cache';
import { compute } from './data/compute';
import * as session from './data/session';
import * as ledger from './data/ledger';
import { runEntryChecks, EntryIssue, CheckBill } from '@yorbalance/shared';
import { AppError, todayIST, toIso } from './data/util';

/** Kept as the public error type for screens (code, message, fields, status). */
export { AppError as ApiError };

let activeShop: Shop | null = null;
let settingsCache: ShopSettingsData | null = null;

/** Called by AuthContext whenever the session's shop changes. */
export function setActiveShop(shop: Shop | null) {
  if (shop?.id !== activeShop?.id) settingsCache = null;
  activeShop = shop;
  if (shop && shop.status === 'APPROVED') {
    cache.start(shop.id);
  } else {
    cache.stop();
  }
}

function checkBills(): CheckBill[] {
  return cache.rawAllBills().map(b => {
    const p = cache.rawParty(b.party_id);
    return {
      id: b.id, kind: b.kind, invoice_no: b.invoice_no, invoice_prefix: b.invoice_prefix ?? null,
      bill_date: String(b.bill_date ?? ''), created_at: toIso(b.created_at), party_id: b.party_id,
      party_name: p?.name ?? b.party_name ?? null, party_gstin: p?.gstin ?? null, party_state_code: p?.state_code ?? null,
      tax_mode: b.tax_mode ?? null, gst_bp: Number(b.gst_bp ?? 0), items: b.items ?? [],
      subtotal: Number(b.subtotal ?? 0), cgst: Number(b.cgst ?? 0), sgst: Number(b.sgst ?? 0), igst: Number(b.igst ?? 0),
      grand_total: Number(b.grand_total ?? 0), paid_total: Number(b.paid_total ?? 0), returned_total: Number(b.returned_total ?? 0),
      amount_due: Number(b.amount_due ?? 0), deleted: Boolean(b.deleted_at)
    };
  });
}

async function shopReady(): Promise<Shop> {
  if (!activeShop) throw new AppError('No shop is linked to this account', 'NO_SHOP', undefined, 403);
  if (activeShop.status !== 'APPROVED') {
    throw new AppError('Your shop is waiting for approval', 'SHOP_NOT_APPROVED', undefined, 403);
  }
  await cache.ready(activeShop.id);
  return activeShop;
}

const GST_DISCLAIMER =
  'These are accounting summaries, not a filed GST return. Figures use bills after returns (credit notes). ' +
  'Eligible ITC counts GST on purchase bills from suppliers with a GSTIN, after returns; job-work GST is shown separately. ' +
  'Please have your accountant check the figures before filing GSTR-1 / GSTR-3B.';

/** Bills in the shape the §11 report functions need (effective values after returns). */
function reportBills(): ReportBill[] {
  const rets = new Map<string, ReportBill['returns']>();
  for (const r of cache.returns()) {
    const list = rets.get(r.transaction_id) ?? [];
    list.push({
      id: r.id,
      return_date: r.return_date,
      reason: r.reason ?? null,
      taxable: r.taxable_paise ?? 0,
      cgst: r.cgst_paise ?? 0,
      sgst: r.sgst_paise ?? 0,
      igst: r.igst_paise ?? 0,
      total: r.amount_paise ?? 0
    });
    rets.set(r.transaction_id, list);
  }
  return cache.rawBills().map(b => {
    const p = cache.rawParty(b.party_id);
    const billDate = toIso(b.bill_date)?.slice(0, 10) ?? (typeof b.bill_date === 'string' ? b.bill_date.slice(0, 10) : '');
    return {
      id: b.id,
      kind: b.kind,
      invoice_no: b.invoice_prefix ? `${b.invoice_prefix}${b.invoice_no}` : String(b.invoice_no ?? ''),
      bill_date: billDate,
      due_date: b.remind_on ?? null,
      party_id: b.party_id ?? '',
      party_name: p?.name ?? b.party_name ?? b.customer_name ?? 'Party',
      party_gstin: p?.gstin ?? null,
      tax_mode: b.tax_mode === 'INTER' ? 'INTER' : 'INTRA',
      items: Array.isArray(b.items) ? b.items.map((i: any) => ({ name: String(i?.name ?? ''), qty: Number(i?.qty ?? 0) })) : [],
      subtotal: Number(b.subtotal ?? 0),
      cgst: Number(b.cgst ?? 0),
      sgst: Number(b.sgst ?? 0),
      igst: Number(b.igst ?? 0),
      grand_total: Number(b.grand_total ?? 0),
      paid_total: Number(b.paid_total ?? 0),
      returns: rets.get(b.id) ?? []
    };
  });
}

async function report<T>(fn: (bills: ReportBill[], f: ReportFilterOptions, today: string) => T, options?: ReportFilterOptions) {
  const shop = await shopReady();
  return { shop_id: shop.id, shop_name: shop.name, gstin: shop.gstin, report: fn(reportBills(), options ?? {}, todayIST()) };
}

export function getPublicAppOrigin(): string {
  const configured = (import.meta.env.VITE_PUBLIC_APP_ORIGIN as string | undefined)?.trim();
  if (configured) return configured.replace(/\/+$/, '');
  if (typeof window !== 'undefined') {
    const { hostname, origin } = window.location;
    if (hostname !== 'localhost' && hostname !== '127.0.0.1' && origin.startsWith('https://')) {
      return origin;
    }
  }
  return 'https://yorledger-fbb71.web.app';
}

export const api = {
  // ---------- Auth, registration, admin ----------
  getMe: () => session.getMe(),
  registerShop: async (payload: RegisterShopPayload) => {
    const r = await session.registerShop(payload);
    return { message: 'Shop registered', ...r };
  },
  resubmitShop: async (payload: ResubmitShopPayload) => {
    if (!activeShop) throw new AppError('No shop is linked to this account', 'NO_SHOP');
    return { message: 'Resubmitted for review', shop: await session.resubmitShop(activeShop.id, payload) };
  },
  getMyShopDocuments: async () => {
    if (!activeShop) throw new AppError('No shop is linked to this account', 'NO_SHOP');
    return session.listShopDocuments(activeShop.id);
  },
  adminReviewDocument: (shopId: string, type: ShopDocumentType, status: 'APPROVED' | 'REJECTED', comment: string | null) =>
    session.adminReviewDocument(shopId, type, status, comment),
  watchAdminNotifications: session.watchAdminNotifications,
  markAdminNotificationRead: session.markAdminNotificationRead,
  getAdminShops: async (status?: string) => ({ shops: await session.adminListShops(status) }),
  getAdminShopDetails: (id: string) => session.adminShopDetails(id),
  recordAdminDecision: async (id: string, payload: AdminDecisionPayload) => {
    const r = await session.adminDecide(id, payload);
    return { message: `Shop ${payload.decision.toLowerCase()}`, shop: r.shop, verification: r.latest_verification! };
  },

  // ---------- Dashboard ----------
  getDashboardSummary: async (period?: string) => {
    const s = await shopReady();
    return { summary: compute.getDashboardSummary(s.id, period as DateRangeOption) };
  },
  getDashboardCharts: async (period?: string) => {
    const s = await shopReady();
    return { charts: compute.getDashboardCharts(s.id, period as DateRangeOption) };
  },
  getRecentTransactions: async (limit = 5, search?: string) => {
    const s = await shopReady();
    if (!search?.trim()) {
      try {
        const snap = await getDocs(
          query(
            collection(db, 'shops', s.id, 'bills'),
            orderBy('bill_date', 'desc'),
            orderBy('created_at', 'desc'),
            firestoreLimit(limit)
          )
        );
        const transactions = snap.docs
          .map(d => ({ id: d.id, ...d.data({ serverTimestamps: 'estimate' }) } as Record<string, any> & { id: string }))
          .filter(b => !b.deleted_at)
          .map(b => cache.mapRawBill(b));
        return { transactions, count: transactions.length };
      } catch {
        // Fallback when composite index is still building
      }
    }
    const transactions = compute.getRecentTransactions(s.id, limit, search);
    return { transactions, count: transactions.length };
  },

  // ---------- Ledger / bills ----------
  getLedgerTransactions: async (options?: { party_id?: string; type?: string; search?: string; limit?: number }) => {
    const s = await shopReady();
    const opts: LedgerFilterOptions = { partyId: options?.party_id, type: options?.type as any, search: options?.search, limit: options?.limit };
    const { transactions, summary } = compute.getLedgerTransactions(s.id, opts);
    const party = options?.party_id ? compute.getPartyById(s.id, options.party_id) : null;
    return { transactions, summary, party, count: transactions.length };
  },
  getTransactionDetails: async (id: string) => {
    const s = await shopReady();
    const transaction = compute.getTransactionHistoryDetails(s.id, id);
    if (!transaction) throw new AppError('Bill not found', 'NOT_FOUND', undefined, 404);
    return { transaction };
  },
  createBill: async (payload: CreateBillPayload) => {
    const s = await shopReady();
    const bill = await ledger.createBill(s, payload);
    await cache.waitForBill(bill.id);
    return { message: 'Bill saved', transaction: compute.getTransactionHistoryDetails(s.id, bill.id)! };
  },
  /** Next free SALE number: one above the highest used, or the "suggested next number" setting if higher (§12.5). */
  nextSaleInvoiceNo: async () => {
    await shopReady();
    const suggested = (await api.getShopSettings()).invoice_settings.suggested_next_number || 1;
    return Math.max(ledger.nextSaleInvoiceNo(), suggested);
  },
  isSaleInvoiceFree: async (raw: string) => {
    const s = await shopReady();
    return ledger.isSaleInvoiceFree(s.id, raw);
  },
  updateBillReminder: async (billId: string, remindOn: string | null, leadDays: number | null, notes?: string | null) => {
    const s = await shopReady();
    await ledger.updateBillReminder(s.id, billId, remindOn, leadDays, notes);
  },
  updateSaleBillHsn: async (billId: string, nextHsnCodes: Array<string | null | undefined>) => {
    const s = await shopReady();
    await ledger.updateSaleBillHsn(s.id, billId, nextHsnCodes);
  },
  deleteBill: async (billId: string) => {
    const s = await shopReady();
    await ledger.deleteBill(s.id, billId, s);
  },

  // ---------- Parties ----------
  getParties: async (type?: PartyType, search?: string) => {
    const s = await shopReady();
    const parties = compute.getParties(s.id, type, search);
    return { parties, count: parties.length };
  },
  getPartyDetails: async (id: string) => {
    const s = await shopReady();
    const party = compute.getPartyById(s.id, id);
    if (!party) throw new AppError('Party not found', 'NOT_FOUND', undefined, 404);
    return { party };
  },
  checkDuplicateParty: async (payload: { phone: string; gstin?: string; excludePartyId?: string }) => {
    const s = await shopReady();
    return compute.checkDuplicateParty(s.id, payload.phone, payload.gstin, payload.excludePartyId);
  },
  createParty: async (payload: CreatePartyPayload) => {
    const s = await shopReady();
    return { message: 'Party added', party: await ledger.createParty(s.id, payload) };
  },
  updateParty: async (id: string, payload: UpdatePartyPayload) => {
    const s = await shopReady();
    return { message: 'Party updated', party: await ledger.updateParty(s.id, id, payload) };
  },
  deleteParty: async (id: string) => {
    const s = await shopReady();
    await ledger.deleteParty(s.id, id);
  },

  // ---------- History, dues, payments, returns ----------
  getHistory: async (options?: HistoryFilterOptions) => {
    const s = await shopReady();
    const r = compute.getHistory(s.id, options);
    return { summary: r.summary, total: r.total, count: r.transactions.length, transactions: r.transactions };
  },
  getHistoryDetails: async (transactionId: string) => {
    const s = await shopReady();
    const transaction = compute.getTransactionHistoryDetails(s.id, transactionId);
    if (!transaction) throw new AppError('Bill not found', 'NOT_FOUND', undefined, 404);
    return { transaction };
  },
  getDuesSummary: async () => {
    const s = await shopReady();
    return { summary: compute.getDuesSummary(s.id) };
  },
  getDues: async (options?: DuesFilterOptions) => {
    const s = await shopReady();
    const r = compute.getDues(s.id, options);
    return { summary: r.summary, total: r.total, count: r.dues.length, dues: r.dues };
  },
  getDueDetails: async (transactionId: string) => {
    const s = await shopReady();
    const due = compute.getDueById(s.id, transactionId);
    if (!due) throw new AppError('Due not found', 'NOT_FOUND', undefined, 404);
    return { due };
  },
  recordPayment: async (payload: PaymentPayload) => {
    const s = await shopReady();
    const before = cache.rawBill(payload.bill_id)?.paid_total ?? 0;
    const id = await ledger.recordPayment(s.id, payload);
    await cache.waitForBill(payload.bill_id, b => b.paid_total >= before + payload.amount);
    return { message: 'Payment saved', paymentId: id, transaction: compute.getTransactionHistoryDetails(s.id, payload.bill_id) };
  },
  updateChequeStatus: async (paymentId: string, patch: Parameters<typeof ledger.updateChequeStatus>[2]) => {
    const s = await shopReady();
    await ledger.updateChequeStatus(s.id, paymentId, patch);
  },
  deletePayment: async (billId: string, paymentId: string, reason?: string) => {
    const s = await shopReady();
    await ledger.deletePayment(s.id, billId, paymentId, reason);
  },
  recordReturn: async (payload: ReturnPayload) => {
    const s = await shopReady();
    const before = cache.rawBill(payload.bill_id)?.returned_total ?? 0;
    const id = await ledger.recordReturn(s.id, payload);
    await cache.waitForBill(payload.bill_id, b => b.returned_total > before);
    return { message: 'Return saved', returnId: id, transaction: compute.getTransactionHistoryDetails(s.id, payload.bill_id)! };
  },

  // ---------- Reports & GST ----------
  getPurchaseLedger: (options?: ReportFilterOptions) => report(purchaseLedger, options),
  getSalesLedger: (options?: ReportFilterOptions) => report(salesLedger, options),
  getJobWorkLedger: (options?: ReportFilterOptions) => report(jobWorkLedger, options),
  getGSTDashboard: async (options?: ReportFilterOptions) => {
    const s = await shopReady();
    return { shop_id: s.id, shop_name: s.name, gstin: s.gstin, gst_data: gstDashboard(reportBills(), options ?? {}, todayIST()), disclaimer: GST_DISCLAIMER };
  },

  // ---------- Settings ----------
  getShopSettings: async (forceRefresh = false): Promise<ShopSettingsData> => {
    const s = await shopReady();
    if (forceRefresh || !settingsCache) settingsCache = await ledger.getShopSettings(s.id);
    return { ...settingsCache, shop: activeShop ?? settingsCache.shop };
  },
  getShopProfileStats: async () => {
    const s = await shopReady();
    return ledger.getShopProfileStats(s.id);
  },
  updateShopProfile: async (payload: UpdateShopProfilePayload) => {
    const s = await shopReady();
    const shop = await ledger.updateShopProfile(s.id, payload);
    activeShop = shop;
    if (settingsCache) settingsCache = { ...settingsCache, shop };
    return { message: 'Profile saved', shop };
  },
  updateGSTSettings: async (payload: UpdateGSTSettingsPayload) => {
    const s = await shopReady();
    const shop = await ledger.updateGSTSettings(s.id, payload);
    activeShop = shop;
    return { message: 'GST settings saved', shop };
  },
  updateInvoiceSettings: async (payload: Partial<InvoiceSettings>) => {
    const s = await shopReady();
    settingsCache = await ledger.saveSettings(s.id, 'invoice', payload);
    return { message: 'Saved', invoice_settings: settingsCache.invoice_settings };
  },
  uploadWatermark: async (file: File) => {
    const s = await shopReady();
    const allowed = ['image/png', 'image/jpeg', 'image/jpg', 'image/svg+xml'];
    if (!allowed.includes(file.type.toLowerCase())) {
      throw new AppError('Only PNG, JPG, or SVG logos are allowed', 'VALIDATION_ERROR');
    }
    if (file.size > 2 * 1024 * 1024) {
      throw new AppError('Logo must be 2 MB or smaller', 'VALIDATION_ERROR');
    }

    // Downscale to max 600px PNG data URL (preserving aspect ratio) so PDFs stay small & work offline
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Failed to read image'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('Invalid image file'));
        img.onload = () => {
          const maxDim = 600;
          const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
          const w = Math.max(1, Math.round((img.width || maxDim) * scale));
          const h = Math.max(1, Math.round((img.height || maxDim) * scale));
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          if (!ctx) return resolve(String(reader.result));
          ctx.drawImage(img, 0, 0, w, h);
          resolve(canvas.toDataURL('image/png'));
        };
        img.src = String(reader.result);
      };
      reader.readAsDataURL(file);
    });

    let watermarkUrl: string | null = null;
    const isLocalDev = (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') && import.meta.env.VITE_USE_EMULATORS !== 'true';
    try {
      const token = await auth.currentUser?.getIdToken();
      const projectId = import.meta.env.VITE_FIREBASE_PROJECT_ID;
      const fnUrl = import.meta.env.VITE_USE_EMULATORS === 'true'
        ? `http://127.0.0.1:5001/${projectId}/us-central1/settingsWatermark`
        : `https://us-central1-${projectId}.cloudfunctions.net/settingsWatermark`;
      if (!isLocalDev && token && projectId) {
        const res = await fetch(fnUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`
          },
          body: JSON.stringify({
            data_url: dataUrl,
            content_type: 'image/png',
            file_name: file.name
          })
        });
        if (res.ok) {
          const json = await res.json();
          watermarkUrl = json.watermark_url ?? dataUrl;
        } else {
          watermarkUrl = dataUrl;
        }
      } else {
        watermarkUrl = dataUrl;
      }
    } catch {
      // Cloud Function / Storage bucket may be unavailable on Spark; downscaled data URL still works safely
      watermarkUrl = dataUrl;
    }

    const cur = settingsCache?.invoice_settings?.watermark_version ?? 0;
    settingsCache = await ledger.saveSettings(s.id, 'invoice', {
      watermark_url: watermarkUrl,
      watermark_data_url: dataUrl,
      watermark_version: cur + 1
    });
    return { invoice_settings: settingsCache.invoice_settings };
  },
  removeWatermark: async () => {
    const s = await shopReady();
    settingsCache = await ledger.saveSettings(s.id, 'invoice', {
      watermark_enabled: false,
      watermark_url: null,
      watermark_data_url: null
    });
    return { invoice_settings: settingsCache.invoice_settings };
  },
  uploadSignature: async (file: File | Blob, fileName = 'signature.png') => {
    const s = await shopReady();
    const maxBytes = 1 * 1024 * 1024;
    if (file.size > maxBytes) {
      throw new AppError('Signature image must be 1 MB or smaller', 'VALIDATION_ERROR');
    }
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Failed to read signature'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('Invalid image file'));
        img.onload = () => {
          const maxDim = 600;
          const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
          const w = Math.max(1, Math.round((img.width || maxDim) * scale));
          const h = Math.max(1, Math.round((img.height || maxDim) * scale));
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          if (!ctx) return resolve(String(reader.result));
          ctx.drawImage(img, 0, 0, w, h);
          resolve(canvas.toDataURL('image/png'));
        };
        img.src = String(reader.result);
      };
      reader.readAsDataURL(file);
    });

    let sigUrl: string | null = null;
    const isLocalDev = (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') && import.meta.env.VITE_USE_EMULATORS !== 'true';
    try {
      const token = await auth.currentUser?.getIdToken();
      const projectId = import.meta.env.VITE_FIREBASE_PROJECT_ID;
      const fnUrl = import.meta.env.VITE_USE_EMULATORS === 'true'
        ? `http://127.0.0.1:5001/${projectId}/us-central1/settingsSignature`
        : `https://us-central1-${projectId}.cloudfunctions.net/settingsSignature`;
      if (!isLocalDev && token && projectId) {
        const res = await fetch(fnUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ data_url: dataUrl, content_type: 'image/png', file_name: fileName })
        });
        if (res.ok) {
          const json = await res.json();
          sigUrl = json.signature_url ?? dataUrl;
        }
      }
    } catch { /* fallback to dataUrl */ }

    settingsCache = await ledger.saveSettings(s.id, 'invoice', {
      signature_enabled: true,
      signature_url: sigUrl ?? dataUrl,
      signature_data_url: dataUrl
    });
    return { invoice_settings: settingsCache.invoice_settings };
  },
  removeSignature: async () => {
    const s = await shopReady();
    try {
      const token = await auth.currentUser?.getIdToken();
      const projectId = import.meta.env.VITE_FIREBASE_PROJECT_ID;
      const fnUrl = import.meta.env.VITE_USE_EMULATORS === 'true'
        ? `http://127.0.0.1:5001/${projectId}/us-central1/settingsSignature`
        : `https://us-central1-${projectId}.cloudfunctions.net/settingsSignature`;
      if (token && projectId) {
        await fetch(fnUrl, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } });
      }
    } catch { /* ignore */ }
    settingsCache = await ledger.saveSettings(s.id, 'invoice', {
      signature_enabled: false,
      signature_url: null,
      signature_data_url: null
    });
    return { invoice_settings: settingsCache.invoice_settings };
  },
  ensureInvoiceLink: async (billId: string): Promise<string> => {
    const cachedKey = `yb_inv_link_${billId}`;
    const existing = sessionStorage.getItem(cachedKey);
    if (existing) return existing;
    const isLocalDev = (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') && import.meta.env.VITE_USE_EMULATORS !== 'true';
    const token = await auth.currentUser?.getIdToken();
    const projectId = import.meta.env.VITE_FIREBASE_PROJECT_ID;
    const fnUrl = import.meta.env.VITE_USE_EMULATORS === 'true'
      ? `http://127.0.0.1:5001/${projectId}/us-central1/billLinkManage`
      : `https://us-central1-${projectId}.cloudfunctions.net/billLinkManage`;
    if (isLocalDev || !token || !projectId) {
      return `${getPublicAppOrigin()}/i/${encodeURIComponent(billId)}`;
    }
    const res = await fetch(fnUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ action: 'ensure', bill_id: billId })
    });
    if (!res.ok) throw new AppError('Could not generate invoice link', 'LINK_ERROR');
    const json = await res.json();
    const url = `${getPublicAppOrigin()}/i/${json.token}`;
    sessionStorage.setItem(cachedKey, url);
    return url;
  },
  regenerateInvoiceLink: async (billId: string): Promise<string> => {
    const token = await auth.currentUser?.getIdToken();
    const projectId = import.meta.env.VITE_FIREBASE_PROJECT_ID;
    const fnUrl = import.meta.env.VITE_USE_EMULATORS === 'true'
      ? `http://127.0.0.1:5001/${projectId}/us-central1/billLinkManage`
      : `https://us-central1-${projectId}.cloudfunctions.net/billLinkManage`;
    if (!token || !projectId) throw new AppError('Authentication required', 'UNAUTHENTICATED', undefined, 401);
    const res = await fetch(fnUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ action: 'regenerate', bill_id: billId })
    });
    if (!res.ok) throw new AppError('Failed to regenerate link', 'LINK_ERROR');
    const json = await res.json();
    const url = `${getPublicAppOrigin()}/i/${json.token}`;
    sessionStorage.setItem(`yb_inv_link_${billId}`, url);
    return url;
  },
  disableInvoiceLink: async (billId: string): Promise<void> => {
    const token = await auth.currentUser?.getIdToken();
    const projectId = import.meta.env.VITE_FIREBASE_PROJECT_ID;
    const fnUrl = import.meta.env.VITE_USE_EMULATORS === 'true'
      ? `http://127.0.0.1:5001/${projectId}/us-central1/billLinkManage`
      : `https://us-central1-${projectId}.cloudfunctions.net/billLinkManage`;
    if (!token || !projectId) throw new AppError('Authentication required', 'UNAUTHENTICATED', undefined, 401);
    const res = await fetch(fnUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ action: 'disable', bill_id: billId })
    });
    if (!res.ok) throw new AppError('Failed to disable link', 'LINK_ERROR');
    sessionStorage.removeItem(`yb_inv_link_${billId}`);
  },
  fetchPublicInvoice: async (rawToken: string) => {
    const projectId = import.meta.env.VITE_FIREBASE_PROJECT_ID;
    const fnUrl = import.meta.env.VITE_USE_EMULATORS === 'true'
      ? `http://127.0.0.1:5001/${projectId}/us-central1/publicInvoiceView`
      : `https://us-central1-${projectId}.cloudfunctions.net/publicInvoiceView`;
    const res = await fetch(`${fnUrl}?token=${encodeURIComponent(rawToken)}`);
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw Object.assign(new Error(json.error || 'Invoice link unavailable'), { status: res.status, linkStatus: json.status });
    }
    return json;
  },
  backfillReturnNumbers: async () => {
    const token = await auth.currentUser?.getIdToken();
    const projectId = import.meta.env.VITE_FIREBASE_PROJECT_ID;
    const fnUrl = import.meta.env.VITE_USE_EMULATORS === 'true'
      ? `http://127.0.0.1:5001/${projectId}/us-central1/backfillShopReturns`
      : `https://us-central1-${projectId}.cloudfunctions.net/backfillShopReturns`;
    if (!token || !projectId) return { updated: 0 };
    const res = await fetch(fnUrl, { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
    return res.ok ? await res.json() : { updated: 0 };
  },
  updateNotificationSettings: async (payload: Partial<NotificationSettings>) => {
    const s = await shopReady();
    settingsCache = await ledger.saveSettings(s.id, 'notifications', payload);
    return { message: 'Saved', notification_settings: settingsCache.notification_settings };
  },
  updateAppPreferences: async (payload: Partial<AppPreferences>) => {
    const s = await shopReady();
    settingsCache = await ledger.saveSettings(s.id, 'preferences', payload);
    return { message: 'Saved', app_preferences: settingsCache.app_preferences };
  },
  exportShopData: async (type: 'transactions' | 'parties' | 'reports') => {
    const s = await shopReady();
    return compute.exportShopData(s.id, type).data;
  },

  /** §6 dashboard: figures + chart series for a period, exact paise. */
  getDashboard: async (period: DashboardPeriod) => {
    await shopReady();
    const today = todayIST();
    const bills: DashBill[] = cache.rawBills().map(b => ({
      id: b.id,
      kind: b.kind,
      bill_date: toIstDateKey(b.bill_date) ?? toIstDateKey(b.created_at) ?? '',
      grand_total: Number(b.grand_total ?? 0),
      returned_total: Number(b.returned_total ?? 0),
      paid_total: Number(b.paid_total ?? 0),
      amount_due: Number(b.amount_due ?? 0)
    }));
    const pays = cache.payments().map(p => ({ date: toIstDateKey(p.payment_date) ?? '' }));
    const rets = cache.returns().map(r => ({ date: toIstDateKey(r.return_date) ?? '' }));
    const figures = dashboardFigures(period, today, bills, pays, rets);
    const series = dashboardSeries(period, today, bills, pays, rets);
    return {
      figures,
      series,
      debug: { rawBillsCount: bills.length, totalPaymentsCount: pays.length, totalReturnsCount: rets.length }
    };
  },

  /** Complete ERP Business Dashboard computed from live Firestore cache (zero extra queries). */
  getBusinessDashboard: async (period: DashboardPeriod, customFrom?: string, customTo?: string) => {
    const s = await shopReady();
    const today = todayIST();
    const rawBills = cache.rawBills();
    const billById = new Map(rawBills.map(b => [b.id, b]));
    const bills: BusinessBillInput[] = rawBills.map(b => ({
      id: b.id,
      kind: b.kind,
      bill_date: toIstDateKey(b.bill_date) ?? toIstDateKey(b.created_at) ?? '',
      grand_total: Number(b.grand_total ?? 0),
      returned_total: Number(b.returned_total ?? 0),
      paid_total: Number(b.paid_total ?? 0),
      amount_due: Number(b.amount_due ?? 0),
      invoice_no: b.invoice_prefix ? `${b.invoice_prefix}${b.invoice_no}` : String(b.invoice_no ?? ''),
      party_id: b.party_id ?? '',
      party_name: cache.rawParty(b.party_id)?.name ?? b.party_name ?? b.customer_name ?? 'Party',
      remind_on: b.remind_on ?? null,
      items: Array.isArray(b.items) ? b.items : [],
      created_at: toIso(b.created_at) ?? ''
    }));
    const payments: BusinessPaymentInput[] = cache.payments().map(p => {
      const parent = p.transaction_id ? billById.get(p.transaction_id) : undefined;
      return {
        id: p.id,
        bill_id: p.transaction_id ?? null,
        bill_kind: parent?.kind,
        party_id: p.party_id ?? '',
        party_name: p.party_name ?? 'Party',
        amount: p.amount_paise,
        mode: p.payment_mode,
        date: toIstDateKey(p.payment_date) ?? '',
        created_at: p.created_at
      };
    });
    const returns: BusinessReturnInput[] = cache.returns().map(r => {
      const parent = r.transaction_id ? billById.get(r.transaction_id) : undefined;
      return {
        id: r.id,
        bill_id: r.transaction_id ?? null,
        bill_kind: parent?.kind,
        party_id: r.party_id ?? '',
        party_name: cache.rawParty(r.party_id)?.name ?? parent?.party_name ?? 'Party',
        amount: r.amount_paise,
        date: toIstDateKey(r.return_date) ?? '',
        created_at: r.created_at
      };
    });
    const stock = compute.getStockTally(s.id);
    const dashboard = computeBusinessDashboard({
      period,
      today,
      customFrom,
      customTo,
      bills,
      payments,
      returns,
      stock
    });
    return {
      ...dashboard,
      debug: { rawBillsCount: bills.length, totalPaymentsCount: payments.length, totalReturnsCount: returns.length }
    };
  },

  /** Every live bill (exact paise), newest first. */
  getAllBills: async () => {
    const s = await shopReady();
    return compute.getRecentTransactions(s.id, Number.MAX_SAFE_INTEGER);
  },

  /** Home screen numbers, exact in paise. SALE = money to collect; PURCHASE / JOB_WORK = money to pay. */
  getHomeSummary: async () => {
    await shopReady();
    const today = todayIST();
    const month = today.slice(0, 7);
    let to_collect = 0, to_pay = 0, late_collect = 0, late_pay = 0, credit = 0;
    let today_sales = 0, month_sales = 0, month_purchases = 0;
    for (const b of cache.rawBills()) {
      const billDate = toIstDateKey(b.bill_date) ?? toIstDateKey(b.created_at) ?? '';
      const remindOn = toIstDateKey(b.remind_on);
      const due: number = b.amount_due;
      const isSale = b.kind === 'SALE';
      const late = !!remindOn && remindOn < today && due > 0;
      if (due > 0) {
        if (isSale) { to_collect += due; if (late) late_collect += due; }
        else { to_pay += due; if (late) late_pay += due; }
      } else if (due < 0) credit += -due;
      const net = b.grand_total - b.returned_total;
      if (isSale && billDate === today) today_sales += net;
      if (billDate.startsWith(month)) {
        if (isSale) month_sales += net; else if (b.kind === 'PURCHASE') month_purchases += net;
      }
    }
    return { to_collect, to_pay, late_collect, late_pay, credit, today_sales, month_sales, month_purchases,
             bill_count: cache.rawBills().length };
  },

  /** Bills whose reminder date (minus lead days) has arrived and still have money due. */
  getRemindersDue: async () => {
    const s = await shopReady();
    const { dueReminders } = await import('./useLiveData');
    return dueReminders(compute.getRecentTransactions(s.id, 100000), id => cache.rawBill(id)?.remind_lead_days ?? 0);
  },

  // ---------- Stock & Production ----------
  getStockTally: async (search?: string) => {
    const s = await shopReady();
    return compute.getStockTally(s.id, search);
  },
  getItemLedger: async (itemName: string, includeVoided = false) => {
    const s = await shopReady();
    return compute.getItemLedger(s.id, itemName, includeVoided);
  },
  voidStockMovement: async (id: string, reason: string, overrideNegative = false) => {
    const s = await shopReady();
    return ledger.voidStockMovement(s.id, id, reason, overrideNegative);
  },
  editStockMovement: async (id: string, patch: { date?: string; qty?: number; notes?: string | null; rate_paise?: number }) => {
    const s = await shopReady();
    return ledger.editStockMovement(s.id, id, patch);
  },
  recordPolishPayment: async (payload: Parameters<typeof ledger.recordPolishPayment>[1]) => {
    const s = await shopReady();
    return ledger.recordPolishPayment(s.id, payload);
  },
  voidPolishingEntry: async (id: string, reason: string) => {
    const s = await shopReady();
    return ledger.voidPolishingEntry(s.id, id, reason);
  },
  getPolishingAccounts: async (includeVoided = false) => {
    const s = await shopReady();
    const all = cache.rawPolishing().filter(p => includeVoided || p.record_status !== 'VOID');
    const batches = all
      .filter(p => p.entry_kind !== 'PAYMENT')
      .map(p => ({
        id: p.id,
        shop_id: s.id,
        person_name: String(p.person_name ?? ''),
        party_id: p.party_id ?? null,
        item_name: String(p.item_name ?? 'Silk Saree'),
        hsn_code: p.hsn_code ?? null,
        sent_date: String(p.sent_date ?? ''),
        received_date: p.received_date ?? null,
        sarees_sent: Number(p.sarees_sent ?? 0),
        sarees_received: Number(p.sarees_received ?? 0),
        unit_price_paise: Number(p.unit_price_paise ?? 0),
        notes: p.notes ?? null,
        status: (p.record_status === 'VOID' ? 'VOID' : 'ACTIVE') as 'ACTIVE' | 'VOID'
      }));
    const payments = all
      .filter(p => p.entry_kind === 'PAYMENT')
      .map(p => ({
        id: p.id,
        shop_id: s.id,
        person_name: String(p.person_name ?? ''),
        party_id: p.party_id ?? null,
        date: String(p.sent_date ?? ''),
        amount_paise: Number(p.amount_paise ?? 0),
        mode: String(p.payment_mode ?? 'CASH'),
        is_advance: Boolean(p.is_advance),
        notes: p.notes ?? null,
        status: (p.record_status === 'VOID' ? 'VOID' : 'ACTIVE') as 'ACTIVE' | 'VOID'
      }));
    const allocated = allocatePolishPayments({ shopId: s.id, batches, payments });
    return {
      ...allocated,
      payments: payments.sort((a, b) => b.date.localeCompare(a.date))
    };
  },
  recordStockMovement: async (payload: { item_name: string; movement_type: any; qty: number; rate_paise?: number; date?: string; notes?: string | null }) => {
    const s = await shopReady();
    return ledger.recordStockMovement(s.id, payload);
  },
  mergeStockItems: async (sourceItemName: string, targetItemName: string) => {
    const s = await shopReady();
    return ledger.mergeStockItems(s.id, sourceItemName, targetItemName);
  },
  getPolishing: async (filter?: { from?: string; to?: string }) => {
    const s = await shopReady();
    return compute.getPolishingSummary(s.id, filter);
  },
  createPolishingBatch: async (payload: { person_name: string; item_name: string; sarees_sent: number; unit_price_paise: number; sent_date?: string; notes?: string | null }) => {
    const s = await shopReady();
    return ledger.createPolishingBatch(s.id, payload);
  },
  updatePolishingBatch: async (id: string, payload: { sarees_received: number; received_date?: string; notes?: string | null }) => {
    const s = await shopReady();
    return ledger.updatePolishingBatch(s.id, id, payload);
  },
  getStockProductionAnalysis: async (dateRange?: { from?: string; to?: string }) => {
    const s = await shopReady();
    return compute.getStockProductionAnalysis(s.id, dateRange);
  },

  // ---------- Tally & HSN Balance ----------
  getTally: async (filter?: TallyFilter) => {
    const s = await shopReady();
    if (!isFeatureEnabledForShop(s, 'stock_tally')) {
      throw new AppError('FEATURE_DISABLED', FEATURE_DISABLED_MESSAGE);
    }
    const bills = cache.rawBills().map(b => {
      const p = cache.rawParty(b.party_id);
      const legacyHsn = b.kind !== 'JOB_WORK' ? (b.hsn_code ?? null) : null;
      return {
        id: b.id,
        shop_id: s.id,
        kind: b.kind,
        invoice_no: b.invoice_prefix ? `${b.invoice_prefix}${b.invoice_no}` : String(b.invoice_no ?? ''),
        bill_date: toIso(b.bill_date)?.slice(0, 10) ?? String(b.bill_date ?? ''),
        party_id: b.party_id ?? '',
        party_name: p?.name ?? b.party_name ?? b.customer_name ?? 'Party',
        subtotal: Number(b.subtotal ?? 0),
        cgst: Number(b.cgst ?? 0),
        sgst: Number(b.sgst ?? 0),
        igst: Number(b.igst ?? 0),
        items: (b.items ?? []).map((i: any) => ({
          name: String(i.name ?? ''),
          qty: Number(i.qty ?? 0),
          rate: Number(i.rate ?? 0),
          line_total: Number(i.line_total ?? 0),
          hsn_code: b.kind === 'JOB_WORK' ? null : (i.hsn_code ?? legacyHsn)
        }))
      };
    });
    const returns = cache.returns().map(r => {
      const bill = cache.rawBill(r.transaction_id);
      return {
        id: r.id,
        shop_id: s.id,
        bill_id: r.transaction_id,
        kind: (bill?.kind ?? 'SALE') as 'SALE' | 'PURCHASE' | 'JOB_WORK',
        returned_on: r.return_date,
        party_id: r.party_id,
        items: (r.items ?? []).map((it: any) => ({
          name: it.name,
          qty: it.qty,
          hsn_code: bill?.items?.[it.index]?.hsn_code ?? bill?.hsn_code ?? null
        }))
      };
    });
    const allMovements = cache.rawStockMovements().filter(m => m.status !== 'VOID');
    const movements = allMovements
      .filter(m => m.kind !== 'COUNT_SNAPSHOT')
      .map(m => ({
        id: m.id,
        shop_id: s.id,
        item_name: String(m.item_name ?? ''),
        hsn_code: m.hsn_code ?? null,
        date: String(m.date ?? ''),
        kind: (m.kind ?? (m.movement_type === 'OPENING' ? 'OPENING' : m.movement_type === 'PRODUCTION' ? 'PRODUCTION' : m.movement_type === 'ADJUSTMENT' ? 'COUNT_ADJUST' : m.movement_type === 'PURCHASE' ? 'PURCHASE' : m.movement_type === 'SALE' ? 'SALE' : 'COUNT_ADJUST')) as TallyMovementKind,
        qty: Number(m.qty ?? 0),
        bill_id: m.bill_id ?? null,
        party_id: m.party_id ?? null
      }));
    const polishEntries = cache.rawPolishing()
      .filter(p => p.record_status !== 'VOID' && p.entry_kind !== 'PAYMENT')
      .map(p => ({
      id: p.id,
      shop_id: s.id,
      date: String(p.sent_date ?? ''),
      party_id: p.party_id ?? null,
      person_name: String(p.person_name ?? ''),
      item_name: String(p.item_name ?? ''),
      hsn_code: p.hsn_code ?? null,
      qty: Number(p.sarees_sent ?? 0),
      unit_price_paise: Number(p.unit_price_paise ?? 0),
      total_paise: Number(p.total_amount_paise ?? 0),
      received_qty: Number(p.sarees_received ?? 0),
      bill_id: p.bill_id ?? null
    }));
    const counts = allMovements
      .filter(m => m.kind === 'COUNT_SNAPSHOT')
      .map(c => ({
        shop_id: s.id,
        hsn_code: String(c.hsn_code ?? ''),
        counted_qty: Number(c.counted_qty ?? 0),
        counted_on: String(c.date ?? '')
      }));
    const result = buildTally({ shopId: s.id, bills, returns, movements, polishEntries, counts, filter });
    const polishSummary = summarizePolishing(s.id, polishEntries, filter);
    return {
      ...result,
      polish_summary: polishSummary,
      polish_entries: polishEntries.filter(e =>
        (!filter?.from || e.date >= filter.from) &&
        (!filter?.to || e.date <= filter.to) &&
        (!filter?.partyId || e.party_id === filter.partyId || e.person_name === filter.partyId) &&
        (!filter?.hsn?.trim() || (e.hsn_code ?? '').startsWith(filter.hsn.trim()))
      )
    };
  },
  getTallyBalance: async (hsnPrefix?: string) => {
    const t = await api.getTally({ hsn: hsnPrefix });
    return t.hsn_balances;
  },
  postStockCount: async (payload: { hsn_code: string; item_name?: string; counted_qty: number; book_balance: number; date?: string; notes?: string | null }) => {
    const s = await shopReady();
    if (!isFeatureEnabledForShop(s, 'stock_tally')) {
      throw new AppError('FEATURE_DISABLED', FEATURE_DISABLED_MESSAGE);
    }
    return ledger.postStockCount(s.id, payload);
  },
  postStockAdjust: async (payload: { item_name: string; hsn_code?: string | null; kind: TallyMovementKind; qty: number; date?: string; notes?: string | null }) => {
    const s = await shopReady();
    return ledger.postStockAdjust(s.id, payload);
  },
  getPolishSummary: async (filter?: { from?: string; to?: string; partyId?: string; hsn?: string }) => {
    const s = await shopReady();
    const entries = cache.rawPolishing()
      .filter(p => p.record_status !== 'VOID' && p.entry_kind !== 'PAYMENT')
      .map(p => ({
      id: p.id,
      shop_id: s.id,
      date: String(p.sent_date ?? ''),
      party_id: p.party_id ?? null,
      person_name: String(p.person_name ?? ''),
      item_name: String(p.item_name ?? ''),
      hsn_code: p.hsn_code ?? null,
      qty: Number(p.sarees_sent ?? 0),
      unit_price_paise: Number(p.unit_price_paise ?? 0),
      total_paise: Number(p.total_amount_paise ?? 0),
      received_qty: Number(p.sarees_received ?? 0),
      bill_id: p.bill_id ?? null
    }));
    return {
      summary: summarizePolishing(s.id, entries, filter),
      entries
    };
  },
  givePolish: async (payload: Parameters<typeof ledger.givePolish>[1]) => {
    const s = await shopReady();
    return ledger.givePolish(s, payload);
  },
  receivePolish: async (batchId: string, payload: Parameters<typeof ledger.receivePolish>[2]) => {
    const s = await shopReady();
    return ledger.receivePolish(s.id, batchId, payload);
  },

  // ---------- Smart entry checks ----------
  getEntryIssues: async (): Promise<EntryIssue[]> => {
    const s = await shopReady();
    return runEntryChecks({
      shop: { gstin: s.gstin, state_code: s.state_code },
      today: todayIST(),
      bills: checkBills(),
      payments: cache.payments().map(p => ({
        id: p.id, bill_id: p.transaction_id ?? "", party_id: p.party_id, mode: p.payment_mode, amount: p.amount_paise,
        date: p.payment_date, clearing_status: p.clearing_status ?? null, cheque_date: p.cheque_date ?? null
      })),
      parties: cache.parties().map(p => ({ id: p.id, name: p.name, type: p.type, gstin: p.gstin, state_code: p.state_code, phone: p.phone }))
    });
  },

  // ---------- Shop Partners (Collectors / Payers) ----------
  getShopPartners: async (includeInactive = false) => {
    await shopReady();
    return cache.shopPartners(includeInactive);
  },
  ensureDefaultShopPartners: async () => {
    const s = await shopReady();
    await ledger.ensureDefaultShopPartners(s.id);
    return cache.shopPartners(true);
  },
  createShopPartner: async (payload: { name: string; phone?: string | null; role: ShopPartnerRole }) => {
    const s = await shopReady();
    return ledger.createShopPartner(s.id, payload);
  },
  updateShopPartner: async (partnerId: string, payload: { name: string; phone?: string | null; role: ShopPartnerRole }) => {
    const s = await shopReady();
    return ledger.updateShopPartner(s.id, partnerId, payload);
  },
  setShopPartnerActive: async (partnerId: string, active: boolean) => {
    const s = await shopReady();
    return ledger.setShopPartnerActive(s.id, partnerId, active);
  },
  getPartnerReport: async (filters: Parameters<typeof resolveReportPeriod>[0]) => {
    await shopReady();
    const period = resolveReportPeriod(filters, todayIST());
    const from = filters.allTime ? undefined : period.from;
    const to = filters.allTime ? undefined : period.to;
    return computePartnerReport({
      partners: cache.shopPartners(true),
      payments: cache.payments(),
      bills: cache.transactions().map(b => ({
        id: b.id,
        type: b.type as 'SALE' | 'PURCHASE' | 'JOB_WORK',
        invoice_number: b.invoice_number,
        party_name: b.party_name
      })),
      from,
      to
    });
  },

  /** Re-render hook: fires on any live data change for the active shop. */
  onDataChange: (fn: () => void) => cache.subscribe(fn)
};
