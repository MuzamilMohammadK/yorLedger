import { httpsCallable } from 'firebase/functions';
import {
  addDoc,
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  limit,
  where,
  writeBatch,
  runTransaction,
  Unsubscribe
} from 'firebase/firestore';
import {
  AdminAnnouncementConfig,
  AdminAuditRecord,
  AdminBackupStatus,
  AdminDataQualityReport,
  AdminFeedbackItem,
  FeedbackStatus,
  AdminHealthSnapshot,
  ServiceStatusLevel,
  AdminOverviewData,
  AdminRole,
  AdminSettingsConfig,
  AdminShopDetail,
  AdminShopSummary,
  AdminUsageSnapshot,
  AdminUserSummary,
  BillingPeriod,
  FeatureEntitlementState,
  FeatureId,
  FEATURE_IDS,
  PlanId,
  ShopSubscription,
  SubscriptionStatus,
  UsageLimits,
  buildDefaultSubscription,
  computeFeatureEntitlements,
  entitlementsToFlags,
  maskGstin,
  maskPhone,
  normalizePlanId,
  validateGSTIN
} from '@yorbalance/shared';
import { auth, db, functions } from './firebase';
import { addFeedbackReply, mapFeedbackDoc } from './feedback';
import { todayIST, toIso } from './data/util';
import { resolveAdminRole } from './adminAccess';
import { isTransientFirestoreError, reportListenerConnected, reportListenerError } from './firestoreDiagnostics';

const USE_CLOUD_FUNCTIONS = import.meta.env.VITE_ENABLE_FUNCTIONS === 'true';

function fn<Req = unknown, Res = unknown>(name: string) {
  const callable = httpsCallable<Req, Res>(functions, name);
  return async (data?: Req): Promise<Res> => {
    const res = await callable(data as Req);
    return res.data;
  };
}

async function getAdminActor(): Promise<{ uid: string; email: string; role: AdminRole }> {
  const user = auth.currentUser;
  if (!user) throw new Error('Authentication required');
  const role = await resolveAdminRole();
  if (!role) throw new Error('Administrator privileges required');
  return { uid: user.uid, email: user.email ?? '', role };
}

async function logAudit(params: {
  action: string;
  targetShopId?: string | null;
  targetShopName?: string | null;
  reason?: string | null;
  meta?: Record<string, unknown> | null;
}) {
  const actor = await getAdminActor();
  await addDoc(collection(db, 'adminAudit'), {
    admin_uid: actor.uid,
    admin_email: actor.email,
    admin_role: actor.role,
    action: params.action,
    target_shop_id: params.targetShopId ?? null,
    target_shop_name: params.targetShopName ?? null,
    reason: params.reason ?? null,
    meta: params.meta ?? null,
    created_at: serverTimestamp()
  });
}

function addDaysIso(isoDate: string, delta: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

export interface AdminAlertNotification {
  id: string;
  kind: string;
  shop_id?: string | null;
  shop_name: string;
  read: boolean;
  created_at: string;
}

export const adminApi = {
  // ---------------- Phase 1 ----------------
  getOverview: async (): Promise<AdminOverviewData> => {
    if (USE_CLOUD_FUNCTIONS) return fn<void, AdminOverviewData>('adminGetOverview')();
    await getAdminActor();

    const today = todayIST();
    const d7 = addDaysIso(today, -6);
    const d30 = addDaysIso(today, -29);
    const d60 = addDaysIso(today, -59);

    const [shopsSnap, statsSnap] = await Promise.all([
      getDocs(collection(db, 'shops')),
      getDoc(doc(db, 'adminStats', 'latest'))
    ]);
    const nonTest = shopsSnap.docs.filter(d => d.data().is_test_shop !== true);

    let pending = 0;
    let approved = 0;
    let rejected = 0;
    let suspended = 0;
    let signupsToday = 0;
    let signups7d = 0;
    let signups30d = 0;
    let prevSignups30d = 0;
    let activeDaily = 0;
    let activeWeekly = 0;
    let activeMonthly = 0;
    let inactive30d = 0;

    const signupBuckets = new Map<string, number>();
    const billBuckets = new Map<string, number>();
    for (let i = 13; i >= 0; i--) {
      const day = addDaysIso(today, -i);
      signupBuckets.set(day, 0);
      billBuckets.set(day, 0);
    }

    for (const docSnap of nonTest) {
      const s = docSnap.data();
      if (s.status === 'PENDING') pending++;
      else if (s.status === 'APPROVED') approved++;
      else if (s.status === 'REJECTED') rejected++;
      else if (s.status === 'SUSPENDED') suspended++;

      const createdDay = (toIso(s.created_at) ?? '').slice(0, 10);
      if (createdDay === today) signupsToday++;
      if (createdDay >= d7 && createdDay <= today) signups7d++;
      if (createdDay >= d30 && createdDay <= today) signups30d++;
      else if (createdDay >= d60 && createdDay < d30) prevSignups30d++;
      if (signupBuckets.has(createdDay)) {
        signupBuckets.set(createdDay, (signupBuckets.get(createdDay) ?? 0) + 1);
      }

      if (s.status === 'APPROVED') {
        const activeDay = (toIso(s.last_active_at) ?? toIso(s.updated_at) ?? '').slice(0, 10);
        if (!activeDay || activeDay < d30) {
          inactive30d++;
        } else {
          activeMonthly++;
          if (activeDay >= d7) activeWeekly++;
          if (activeDay === today) activeDaily++;
        }
      }
    }

    const statsData = statsSnap.exists() ? statsSnap.data() : null;
    const billsCol = (statsData?.collections as Array<{ name: string; count: number }> | undefined)?.find(
      c => c.name === 'bills'
    );

    return {
      total_shops: nonTest.length,
      pending_verification: pending,
      approved_shops: approved,
      rejected_shops: rejected,
      suspended_shops: suspended,
      signups_today: signupsToday,
      signups_7d: signups7d,
      signups_30d: signups30d,
      active_daily: activeDaily,
      active_weekly: activeWeekly,
      active_monthly: activeMonthly,
      bills_today: 0,
      bills_month: billsCol?.count ?? 0,
      inactive_30d: inactive30d,
      prev_signups_30d: prevSignups30d,
      prev_bills_month: 0,
      signups_series: Array.from(signupBuckets.entries()).map(([date, count]) => ({ date, count })),
      bills_series: Array.from(billBuckets.entries()).map(([date, count]) => ({ date, count })),
      funnel: {
        submitted: nonTest.length,
        approved,
        first_bill: approved
      }
    };
  },

  listShops: async (): Promise<{ shops: AdminShopSummary[] }> => {
    if (USE_CLOUD_FUNCTIONS) return fn<void, { shops: AdminShopSummary[] }>('adminListShops')();
    await getAdminActor();

    const snap = await getDocs(query(collection(db, 'shops'), orderBy('created_at', 'desc')));
    const gstinCounts = new Map<string, number>();
    for (const d of snap.docs) {
      const g = String(d.data().gstin ?? '').trim().toUpperCase();
      if (g) gstinCounts.set(g, (gstinCounts.get(g) ?? 0) + 1);
    }

    const shops: AdminShopSummary[] = snap.docs.map(d => {
      const x = d.data();
      const gstin = String(x.gstin ?? '').trim().toUpperCase();
      const gv = validateGSTIN(gstin);
      return {
        id: d.id,
        name: String(x.name ?? ''),
        owner_name: String(x.owner_name ?? ''),
        masked_phone: maskPhone(x.phone),
        masked_gstin: maskGstin(gstin),
        email: String(x.email ?? ''),
        state_code: String(x.state_code ?? ''),
        state: x.state ?? '',
        status: (x.status ?? 'PENDING') as AdminShopSummary['status'],
        is_test_shop: Boolean(x.is_test_shop),
        gstin_valid: gv.valid,
        gstin_error: gv.error ?? null,
        duplicate_gstin: (gstinCounts.get(gstin) ?? 0) > 1,
        plan: String(x.plan ?? 'FREE'),
        created_at: toIso(x.created_at) ?? new Date().toISOString(),
        updated_at: toIso(x.updated_at) ?? new Date().toISOString(),
        last_active_at: toIso(x.last_active_at),
        verified_at: toIso(x.verified_at),
        verified_by: x.verified_by ?? null
      };
    });

    return { shops };
  },

  getShopDetail: async (payload: { shopId: string }): Promise<AdminShopDetail> => {
    if (USE_CLOUD_FUNCTIONS) return fn<{ shopId: string }, AdminShopDetail>('adminGetShopDetail')(payload);
    await getAdminActor();

    const sSnap = await getDoc(doc(db, 'shops', payload.shopId));
    if (!sSnap.exists()) throw new Error('Shop not found');
    const x = sSnap.data();
    const gstin = String(x.gstin ?? '').trim().toUpperCase();
    const gv = validateGSTIN(gstin);

    const [dupSnap, docsSnap, verifSnap, metaSnap, billsSnap, partiesSnap, stockSnap] = await Promise.all([
      gstin ? getDocs(query(collection(db, 'shops'), where('gstin', '==', gstin))) : Promise.resolve(null),
      getDocs(collection(db, 'shops', payload.shopId, 'documents')),
      getDocs(query(collection(db, 'shops', payload.shopId, 'verifications'), orderBy('decided_at', 'desc'))),
      getDoc(doc(db, 'adminShopMeta', payload.shopId)).catch(() => null),
      getDocs(collection(db, 'shops', payload.shopId, 'bills')).catch(() => null),
      getDocs(collection(db, 'shops', payload.shopId, 'parties')).catch(() => null),
      getDocs(collection(db, 'shops', payload.shopId, 'stockMovements')).catch(() => null)
    ]);

    const planId = normalizePlanId(x.subscription?.plan_id ?? x.plan);
    const subscription = buildDefaultSubscription(planId, {
      ...(x.subscription ?? {}),
      plan_id: planId,
      updated_at: toIso(x.subscription?.updated_at) ?? toIso(x.updated_at),
      updated_by: x.subscription?.updated_by ?? x.updated_by ?? null
    });
    const isTestShop = Boolean(x.is_test_shop);
    const rawOverrides = (x.feature_overrides ?? {}) as Partial<Record<FeatureId, boolean | null>>;
    const feature_entitlements = computeFeatureEntitlements(
      planId,
      rawOverrides,
      x.feature_entitlements as Partial<Record<FeatureId, FeatureEntitlementState>> | undefined,
      undefined,
      undefined,
      isTestShop
    );
    const feature_flags = entitlementsToFlags(feature_entitlements);
    const adminNotes = metaSnap && metaSnap.exists()
      ? (metaSnap.data()?.admin_notes ?? null)
      : (x.admin_notes ?? null);

    return {
      id: sSnap.id,
      name: String(x.name ?? ''),
      owner_name: String(x.owner_name ?? ''),
      masked_phone: maskPhone(x.phone),
      masked_gstin: maskGstin(gstin),
      email: String(x.email ?? ''),
      address: String(x.address ?? ''),
      state_code: String(x.state_code ?? ''),
      state: x.state ?? '',
      pin_code: x.pin_code ?? null,
      default_gst_bp: Number(x.default_gst_bp ?? 500),
      status: (x.status ?? 'PENDING') as AdminShopDetail['status'],
      is_test_shop: Boolean(x.is_test_shop),
      gstin_valid: gv.valid,
      gstin_error: gv.error ?? null,
      duplicate_gstin: (dupSnap?.size ?? 0) > 1,
      plan: planId,
      subscription,
      rejection_reason: x.rejection_reason ?? null,
      suspension_reason: x.suspension_reason ?? null,
      rejected_by: x.rejected_by ?? null,
      rejected_at: toIso(x.rejected_at),
      suspended_by: x.suspended_by ?? null,
      suspended_at: toIso(x.suspended_at),
      suspension_effective_date: x.suspension_effective_date ?? null,
      suspension_expiry_date: x.suspension_expiry_date ?? null,
      approved_by: x.approved_by ?? null,
      approved_at: toIso(x.approved_at),
      admin_notes: adminNotes,
      feature_entitlements,
      feature_overrides: (x.feature_overrides as Partial<Record<FeatureId, boolean>>) ?? {},
      feature_flags,
      created_at: toIso(x.created_at) ?? new Date().toISOString(),
      updated_at: toIso(x.updated_at) ?? new Date().toISOString(),
      last_active_at: toIso(x.last_active_at),
      verified_at: toIso(x.verified_at),
      verified_by: x.verified_by ?? null,
      counts: {
        bills: billsSnap ? billsSnap.docs.filter(d => !d.data().deleted_at).length : 0,
        parties: partiesSnap ? partiesSnap.docs.filter(d => !d.data().deleted_at).length : 0,
        items: stockSnap ? stockSnap.docs.filter(d => d.data().status !== 'VOID').length : 0
      },
      documents: docsSnap.docs.map(d => {
        const xd = d.data();
        return {
          type: d.id,
          data_url: String(xd.data_url ?? ''),
          file_name: String(xd.file_name ?? `${d.id}.jpg`),
          uploaded_at: toIso(xd.uploaded_at) ?? '',
          verification_status: (xd.verification_status ?? 'PENDING') as 'PENDING' | 'APPROVED' | 'REJECTED',
          admin_comment: xd.admin_comment ?? null
        };
      }),
      history: verifSnap.docs.map(d => {
        const xd = d.data();
        return {
          id: d.id,
          decision: String(xd.decision ?? ''),
          reason: xd.reason ?? null,
          decided_by: String(xd.decided_by ?? ''),
          decided_at: toIso(xd.decided_at) ?? ''
        };
      })
    };
  },

  revealSensitive: async (payload: { shopId: string }): Promise<{ phone: string; gstin: string }> => {
    if (USE_CLOUD_FUNCTIONS) return fn<{ shopId: string }, { phone: string; gstin: string }>('adminRevealSensitive')(payload);
    const actor = await getAdminActor();
    if (actor.role === 'viewer') throw new Error('Viewer role cannot reveal sensitive data');
    const sSnap = await getDoc(doc(db, 'shops', payload.shopId));
    if (!sSnap.exists()) throw new Error('Shop not found');
    const d = sSnap.data();
    await logAudit({
      action: 'SENSITIVE_DATA_REVEALED',
      targetShopId: payload.shopId,
      targetShopName: String(d.name ?? ''),
      reason: 'Admin revealed masked phone and GSTIN',
      meta: { fields: ['phone', 'gstin'] }
    });
    return { phone: String(d.phone ?? ''), gstin: String(d.gstin ?? '') };
  },

  reviewDocument: async (payload: { shopId: string; type: string; status: 'APPROVED' | 'REJECTED'; comment?: string | null }) => {
    if (USE_CLOUD_FUNCTIONS) return fn<typeof payload, { ok: boolean }>('adminReviewDocument')(payload);
    const actor = await getAdminActor();
    if (actor.role === 'viewer') throw new Error('Viewer role cannot review documents');
    if (payload.status === 'REJECTED' && !payload.comment?.trim()) {
      throw new Error('Comment is required to reject a document');
    }
    const sSnap = await getDoc(doc(db, 'shops', payload.shopId));
    await updateDoc(doc(db, 'shops', payload.shopId, 'documents', payload.type), {
      verification_status: payload.status,
      admin_comment: payload.comment?.trim() || null
    });
    await logAudit({
      action: `DOCUMENT_${payload.status}`,
      targetShopId: payload.shopId,
      targetShopName: String(sSnap.data()?.name ?? ''),
      reason: payload.comment?.trim() || null,
      meta: { document_type: payload.type }
    });
    return { ok: true };
  },

  decideShop: async (payload: {
    shopId: string;
    decision: 'APPROVED' | 'REJECTED' | 'SUSPENDED' | 'REACTIVATED';
    reason?: string;
    notes?: string | null;
    effective_date?: string | null;
    expiry_date?: string | null;
  }) => {
    if (USE_CLOUD_FUNCTIONS) return fn<typeof payload, { ok: boolean; status: string }>('adminDecideShop')(payload);
    const actor = await getAdminActor();
    if (actor.role === 'viewer') throw new Error('Viewer role cannot decide shop status');
    const cleanReason = payload.reason?.trim() || '';
    if ((payload.decision === 'REJECTED' || payload.decision === 'SUSPENDED') && !cleanReason) {
      throw new Error('A reason is required for this action');
    }

    const sRef = doc(db, 'shops', payload.shopId);
    const sSnap = await getDoc(sRef);
    if (!sSnap.exists()) throw new Error('Shop not found');
    const d = sSnap.data();
    const prevStatus = String(d.status ?? 'PENDING');
    const nextStatus = payload.decision === 'REACTIVATED' ? 'APPROVED' : payload.decision;

    if (payload.decision === 'APPROVED' && prevStatus === 'APPROVED') {
      throw new Error('This shop is already approved');
    }
    if (payload.decision === 'REJECTED' && prevStatus === 'REJECTED') {
      throw new Error('This shop is already rejected');
    }
    if (payload.decision === 'SUSPENDED' && prevStatus === 'SUSPENDED') {
      throw new Error('This shop is already suspended');
    }

    const actorId = actor.email || actor.uid;
    const shopPatch: Record<string, unknown> = {
      status: nextStatus,
      verified_at: nextStatus === 'APPROVED' ? serverTimestamp() : d.verified_at ?? null,
      verified_by: actorId,
      updated_at: serverTimestamp(),
      updated_by: actorId
    };

    if (payload.decision === 'APPROVED' || payload.decision === 'REACTIVATED') {
      shopPatch.approved_by = actorId;
      shopPatch.approved_at = serverTimestamp();
      shopPatch.rejection_reason = null;
      shopPatch.suspension_reason = null;
      shopPatch.suspension_expiry_date = null;
    } else if (payload.decision === 'REJECTED') {
      shopPatch.rejection_reason = cleanReason;
      shopPatch.rejected_by = actorId;
      shopPatch.rejected_at = serverTimestamp();
      shopPatch.suspension_reason = null;
    } else if (payload.decision === 'SUSPENDED') {
      shopPatch.suspension_reason = cleanReason;
      shopPatch.suspended_by = actorId;
      shopPatch.suspended_at = serverTimestamp();
      shopPatch.suspension_effective_date = payload.effective_date || todayIST();
      shopPatch.suspension_expiry_date = payload.expiry_date || null;
      shopPatch.rejection_reason = null;
    }

    const batch = writeBatch(db);
    batch.update(sRef, shopPatch);
    batch.set(
      doc(db, 'shopDirectory', payload.shopId),
      {
        shop_id: payload.shopId,
        name: String(d.name ?? ''),
        gstin: String(d.gstin ?? ''),
        address: String(d.address ?? ''),
        state: String(d.state ?? ''),
        state_code: String(d.state_code ?? ''),
        pin_code: d.pin_code ?? null,
        status: nextStatus,
        updated_at: serverTimestamp()
      },
      { merge: true }
    );
    batch.set(doc(collection(db, 'shops', payload.shopId, 'verifications')), {
      submitted_details: { name: d.name, gstin: maskGstin(d.gstin), owner_name: d.owner_name },
      decision: payload.decision,
      reason: cleanReason || null,
      decided_by: actorId,
      decided_at: serverTimestamp()
    });
    if (payload.notes?.trim()) {
      batch.set(
        doc(db, 'adminShopMeta', payload.shopId),
        { admin_notes: payload.notes.trim(), updated_at: serverTimestamp(), updated_by: actorId },
        { merge: true }
      );
    }
    if (d.owner_uid) {
      const notifId = `shop_${payload.shopId}_${payload.decision}_${Date.now()}`;
      batch.set(doc(db, 'users', d.owner_uid, 'notifications', notifId), {
        kind: `SHOP_${payload.decision}`,
        event_key: notifId,
        payload: { shop_id: payload.shopId, shop_name: d.name, reason: cleanReason || null },
        read_at: null,
        dismissed_at: null,
        created_at: serverTimestamp()
      });
    }
    await batch.commit();

    await logAudit({
      action: `SHOP_${payload.decision}`,
      targetShopId: payload.shopId,
      targetShopName: String(d.name ?? ''),
      reason: cleanReason || null,
      meta: {
        previous_values: { status: prevStatus },
        new_values: {
          status: nextStatus,
          ...(payload.effective_date ? { effective_date: payload.effective_date } : {}),
          ...(payload.expiry_date ? { expiry_date: payload.expiry_date } : {})
        }
      }
    });
    return { ok: true, status: nextStatus };
  },

  setFeatureEntitlement: async (payload: {
    shopId: string;
    featureId: FeatureId;
    override: boolean | null;
    reason?: string | null;
  }): Promise<{
    ok: boolean;
    feature_id: FeatureId;
    feature_overrides: Partial<Record<FeatureId, boolean>>;
    feature_entitlements: Record<FeatureId, FeatureEntitlementState>;
    feature_flags: Record<FeatureId, boolean>;
  }> => {
    if (USE_CLOUD_FUNCTIONS) {
      return fn<typeof payload, any>('updateShopFeatureEntitlement')(payload);
    }
    const actor = await getAdminActor();
    if (actor.role === 'viewer') throw new Error('Viewer role cannot edit feature entitlements');
    if (!FEATURE_IDS.includes(payload.featureId)) {
      throw new Error(`Invalid feature identifier: ${payload.featureId}`);
    }
    if (payload.override !== null && typeof payload.override !== 'boolean') {
      throw new Error('Feature override must be true, false, or null');
    }

    const actorId = actor.email || actor.uid;
    const nowIso = new Date().toISOString();
    const sRef = doc(db, 'shops', payload.shopId);

    const txRes = await runTransaction(db, async tx => {
      const sSnap = await tx.get(sRef);
      if (!sSnap.exists()) throw new Error('Shop not found');
      const cur = sSnap.data();
      const isTestShop = Boolean(cur.is_test_shop);
      const planId = normalizePlanId(cur.subscription?.plan_id ?? cur.plan);

      const prevOverrides = (cur.feature_overrides ?? {}) as Partial<Record<FeatureId, boolean>>;
      const nextOverridesInput: Partial<Record<FeatureId, boolean | null>> = {
        ...prevOverrides,
        [payload.featureId]: payload.override
      };
      const storedOverrides: Partial<Record<FeatureId, boolean>> = {};
      for (const fid of FEATURE_IDS) {
        if (typeof nextOverridesInput[fid] === 'boolean') {
          storedOverrides[fid] = nextOverridesInput[fid] as boolean;
        }
      }

      const prevEntitlements = computeFeatureEntitlements(
        planId,
        prevOverrides,
        cur.feature_entitlements as Partial<Record<FeatureId, FeatureEntitlementState>> | undefined,
        undefined,
        undefined,
        isTestShop
      );
      const nextEntitlements = computeFeatureEntitlements(
        planId,
        nextOverridesInput,
        prevEntitlements,
        actorId,
        nowIso,
        isTestShop
      );
      const nextFlags = entitlementsToFlags(nextEntitlements);

      tx.update(sRef, {
        feature_overrides: storedOverrides,
        feature_entitlements: nextEntitlements,
        feature_flags: nextFlags,
        updated_at: serverTimestamp(),
        updated_by: actorId
      });

      return {
        shopName: String(cur.name ?? ''),
        prevState: prevEntitlements[payload.featureId],
        nextState: nextEntitlements[payload.featureId],
        storedOverrides,
        nextEntitlements,
        nextFlags
      };
    });

    const action =
      payload.override === null
        ? 'FEATURE_OVERRIDE_CHANGED'
        : txRes.nextState.effective_enabled
        ? 'FEATURE_ENABLED'
        : 'FEATURE_DISABLED';

    await logAudit({
      action,
      targetShopId: payload.shopId,
      targetShopName: txRes.shopName,
      reason:
        payload.reason?.trim() ||
        (payload.override === null
          ? `Reset ${payload.featureId} to plan default`
          : `${payload.override ? 'Enabled' : 'Disabled'} ${payload.featureId}`),
      meta: {
        feature_id: payload.featureId,
        previous_values: {
          admin_override: txRes.prevState.admin_override,
          effective_enabled: txRes.prevState.effective_enabled
        },
        new_values: {
          admin_override: txRes.nextState.admin_override,
          effective_enabled: txRes.nextState.effective_enabled
        }
      }
    });

    return {
      ok: true,
      feature_id: payload.featureId,
      feature_overrides: txRes.storedOverrides,
      feature_entitlements: txRes.nextEntitlements,
      feature_flags: txRes.nextFlags
    };
  },

  updateShopSettings: async (payload: {
    shopId: string;
    is_test_shop?: boolean;
    admin_notes?: string | null;
    plan?: PlanId | string;
    subscription?: Partial<ShopSubscription> & {
      plan_id?: PlanId;
      billing_period?: BillingPeriod;
      subscription_status?: SubscriptionStatus;
      usage_limits?: UsageLimits;
    };
    feature_overrides?: Partial<Record<FeatureId, boolean | null>>;
    reason?: string | null;
  }) => {
    if (USE_CLOUD_FUNCTIONS) {
      return fn<{
        shopId: string;
        subscription?: typeof payload.subscription;
        featureOverrides?: typeof payload.feature_overrides;
        isTestShop?: boolean;
        adminNotes?: string | null;
        reason?: string | null;
      }, { ok: boolean }>('updateShopConfiguration')({
        shopId: payload.shopId,
        subscription: payload.subscription,
        featureOverrides: payload.feature_overrides,
        isTestShop: payload.is_test_shop,
        adminNotes: payload.admin_notes,
        reason: payload.reason
      });
    }
    const actor = await getAdminActor();
    if (actor.role === 'viewer') throw new Error('Viewer role cannot edit shop settings');
    const actorId = actor.email || actor.uid;
    const nowIso = new Date().toISOString();

    const sRef = doc(db, 'shops', payload.shopId);
    const metaRef = doc(db, 'adminShopMeta', payload.shopId);

    const txResult = await runTransaction(db, async tx => {
      const sSnap = await tx.get(sRef);
      if (!sSnap.exists()) throw new Error('Shop not found');
      const cur = sSnap.data();

      const prevTestShop = Boolean(cur.is_test_shop);
      const nextTestShop = typeof payload.is_test_shop === 'boolean' ? payload.is_test_shop : prevTestShop;
      const prevPlan = normalizePlanId(cur.subscription?.plan_id ?? cur.plan);
      const nextPlan = normalizePlanId(payload.subscription?.plan_id ?? payload.plan ?? prevPlan);

      const prevEntitlements = computeFeatureEntitlements(
        prevPlan,
        (cur.feature_overrides ?? {}) as Partial<Record<FeatureId, boolean | null>>,
        cur.feature_entitlements as Partial<Record<FeatureId, FeatureEntitlementState>> | undefined,
        undefined,
        undefined,
        prevTestShop
      );

      const nextOverridesInput: Partial<Record<FeatureId, boolean | null>> =
        payload.feature_overrides !== undefined
          ? payload.feature_overrides
          : ((cur.feature_overrides ?? {}) as Partial<Record<FeatureId, boolean | null>>);

      const storedOverrides: Partial<Record<FeatureId, boolean>> = {};
      for (const fid of FEATURE_IDS) {
        const val = nextOverridesInput[fid];
        if (typeof val === 'boolean') storedOverrides[fid] = val;
      }

      const nextEntitlements = computeFeatureEntitlements(
        nextPlan,
        nextOverridesInput,
        prevEntitlements,
        actorId,
        nowIso,
        nextTestShop
      );
      const nextFlags = entitlementsToFlags(nextEntitlements);

      const prevSubscription = buildDefaultSubscription(prevPlan, cur.subscription ?? undefined);
      const nextSubscription = buildDefaultSubscription(nextPlan, {
        ...(cur.subscription ?? {}),
        ...(payload.subscription ?? {}),
        plan_id: nextPlan,
        manually_assigned: true,
        updated_at: nowIso,
        updated_by: actorId
      });

      const shopPatch: Record<string, unknown> = {
        plan: nextPlan,
        subscription: nextSubscription,
        feature_overrides: storedOverrides,
        feature_entitlements: nextEntitlements,
        feature_flags: nextFlags,
        updated_at: serverTimestamp(),
        updated_by: actorId
      };
      if (typeof payload.is_test_shop === 'boolean') {
        shopPatch.is_test_shop = payload.is_test_shop;
      }

      tx.update(sRef, shopPatch);
      if (payload.admin_notes !== undefined) {
        tx.set(
          metaRef,
          {
            admin_notes: payload.admin_notes?.trim() || null,
            updated_at: serverTimestamp(),
            updated_by: actorId
          },
          { merge: true }
        );
      }

      return {
        shopName: String(cur.name ?? ''),
        prevPlan,
        nextPlan,
        prevTestShop,
        nextTestShop,
        prevSubscription,
        nextSubscription,
        prevOverrides: (cur.feature_overrides ?? {}) as Partial<Record<FeatureId, boolean>>,
        storedOverrides,
        prevEntitlements,
        nextEntitlements
      };
    });

    const changedFeatureOverrides: Record<string, { from: boolean | null; to: boolean | null }> = {};
    for (const fid of FEATURE_IDS) {
      const fromVal = typeof txResult.prevOverrides[fid] === 'boolean' ? txResult.prevOverrides[fid]! : null;
      const toVal = typeof txResult.storedOverrides[fid] === 'boolean' ? txResult.storedOverrides[fid]! : null;
      if (fromVal !== toVal) {
        changedFeatureOverrides[fid] = { from: fromVal, to: toVal };
      }
    }

    const auditTasks: Promise<void>[] = [];
    if (txResult.prevPlan !== txResult.nextPlan) {
      auditTasks.push(
        logAudit({
          action: 'PLAN_CHANGED',
          targetShopId: payload.shopId,
          targetShopName: txResult.shopName,
          reason: payload.reason?.trim() || `Plan changed from ${txResult.prevPlan} to ${txResult.nextPlan}`,
          meta: {
            previous_values: { plan: txResult.prevPlan },
            new_values: { plan: txResult.nextPlan }
          }
        })
      );
    }

    for (const fid of FEATURE_IDS) {
      const prevF = txResult.prevEntitlements[fid];
      const nextF = txResult.nextEntitlements[fid];
      if (prevF.effective_enabled !== nextF.effective_enabled) {
        auditTasks.push(
          logAudit({
            action: nextF.effective_enabled ? 'FEATURE_ENABLED' : 'FEATURE_DISABLED',
            targetShopId: payload.shopId,
            targetShopName: txResult.shopName,
            reason: payload.reason?.trim() || `Feature ${fid} ${nextF.effective_enabled ? 'enabled' : 'disabled'}`,
            meta: {
              feature_id: fid,
              previous_values: { effective_enabled: prevF.effective_enabled, admin_override: prevF.admin_override },
              new_values: { effective_enabled: nextF.effective_enabled, admin_override: nextF.admin_override }
            }
          })
        );
      } else if (prevF.admin_override !== nextF.admin_override) {
        auditTasks.push(
          logAudit({
            action: 'FEATURE_OVERRIDE_CHANGED',
            targetShopId: payload.shopId,
            targetShopName: txResult.shopName,
            reason: payload.reason?.trim() || `Override updated for ${fid}`,
            meta: {
              feature_id: fid,
              previous_values: { admin_override: prevF.admin_override },
              new_values: { admin_override: nextF.admin_override }
            }
          })
        );
      }
    }

    auditTasks.push(
      logAudit({
        action: 'SHOP_SETTINGS_UPDATED',
        targetShopId: payload.shopId,
        targetShopName: txResult.shopName,
        reason: payload.reason?.trim() || 'Updated shop settings, subscription, or feature entitlements',
        meta: {
          plan: txResult.nextPlan,
          previous_test_shop: txResult.prevTestShop,
          new_test_shop: txResult.nextTestShop,
          previous_subscription: txResult.prevSubscription,
          new_subscription: txResult.nextSubscription,
          changed_feature_overrides: changedFeatureOverrides
        }
      })
    );
    await Promise.all(auditTasks);

    return { ok: true };
  },

  updateShopMeta: async (payload: { shopId: string; is_test_shop?: boolean; admin_notes?: string | null; feature_flags?: Record<string, boolean>; plan?: string }) => {
    const overrides: Partial<Record<FeatureId, boolean | null>> | undefined = payload.feature_flags
      ? Object.fromEntries(
          Object.entries(payload.feature_flags).filter(([k]) => FEATURE_IDS.includes(k as FeatureId))
        )
      : undefined;
    return adminApi.updateShopSettings({
      shopId: payload.shopId,
      is_test_shop: payload.is_test_shop,
      admin_notes: payload.admin_notes,
      plan: payload.plan,
      feature_overrides: overrides
    });
  },

  listAudit: async (payload?: { action?: string; search?: string; from?: string; to?: string; limitCount?: number }): Promise<{ records: AdminAuditRecord[] }> => {
    if (USE_CLOUD_FUNCTIONS) return fn<typeof payload, { records: AdminAuditRecord[] }>('adminListAudit')(payload);
    await getAdminActor();
    const cap = Math.min(Math.max(payload?.limitCount ?? 200, 10), 500);
    const snap = await getDocs(query(collection(db, 'adminAudit'), orderBy('created_at', 'desc'), limit(cap)));
    const q = (payload?.search ?? '').trim().toLowerCase();

    const records: AdminAuditRecord[] = snap.docs
      .map(d => {
        const x = d.data();
        return {
          id: d.id,
          admin_uid: String(x.admin_uid ?? ''),
          admin_email: String(x.admin_email ?? ''),
          admin_role: (x.admin_role ?? 'viewer') as AdminRole,
          action: String(x.action ?? ''),
          target_shop_id: x.target_shop_id ?? null,
          target_shop_name: x.target_shop_name ?? null,
          reason: x.reason ?? null,
          meta: x.meta ?? null,
          created_at: toIso(x.created_at) ?? ''
        };
      })
      .filter(r => {
        if (payload?.action && payload.action !== 'ALL' && r.action !== payload.action) return false;
        const day = r.created_at.slice(0, 10);
        if (payload?.from && day < payload.from) return false;
        if (payload?.to && day > payload.to) return false;
        if (q) {
          const hay = `${r.admin_email} ${r.action} ${r.target_shop_name ?? ''} ${r.reason ?? ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
    return { records };
  },

  // ---------------- Phase 2 ----------------
  runHealthCheck: async (): Promise<AdminHealthSnapshot> => {
    if (USE_CLOUD_FUNCTIONS) return fn<void, AdminHealthSnapshot>('adminRunHealthCheck')();
    await getAdminActor();
    const nowIso = new Date().toISOString();

    // 1. Website / Hosting probe (real fetch of version.json on http/https)
    let webStatus: AdminHealthSnapshot['services'][number]['status'] = 'UNKNOWN';
    let webLatency: number | null = null;
    let webMsg = 'Not applicable (local/native shell)';
    if (typeof window !== 'undefined' && (window.location.protocol === 'http:' || window.location.protocol === 'https:')) {
      const wt0 = Date.now();
      try {
        const res = await fetch(`./version.json?_hc=${Date.now()}`, { cache: 'no-store' });
        webLatency = Date.now() - wt0;
        webStatus = res.ok ? (webLatency > 1500 ? 'DEGRADED' : 'OK') : 'DEGRADED';
        webMsg = res.ok ? 'Reachable' : `HTTP ${res.status}`;
      } catch {
        webStatus = 'DOWN';
        webMsg = 'Unreachable';
      }
    }

    // 2. Firebase Auth probe (real getIdToken latency)
    let authStatus: AdminHealthSnapshot['services'][number]['status'] = 'UNKNOWN';
    let authLatency: number | null = null;
    let authMsg = 'No active user';
    if (auth.currentUser) {
      const at0 = Date.now();
      try {
        await auth.currentUser.getIdToken(false);
        authLatency = Date.now() - at0;
        authStatus = authLatency > 1500 ? 'DEGRADED' : 'OK';
        authMsg = 'Token verified';
      } catch {
        authStatus = 'DOWN';
        authMsg = 'Token refresh failed';
      }
    }

    // 3. Firestore probe (real read latency)
    let dbStatus: AdminHealthSnapshot['services'][number]['status'] = 'OK';
    let dbLatency: number | null = null;
    let dbMsg: string | null = null;
    const t0 = Date.now();
    try {
      await getDoc(doc(db, 'systemConfig', 'announcements'));
      dbLatency = Date.now() - t0;
      dbStatus = dbLatency > 1500 ? 'DEGRADED' : 'OK';
    } catch (e: any) {
      dbStatus = 'DOWN';
      dbMsg = e?.message ?? 'Firestore read failed';
    }

    const services: AdminHealthSnapshot['services'] = [
      { key: 'website', label: 'Website (Hosting)', status: webStatus, latency_ms: webLatency, message: webMsg, last_checked: nowIso },
      { key: 'login', label: 'Login (Firebase Auth)', status: authStatus, latency_ms: authLatency, message: authMsg, last_checked: nowIso },
      { key: 'database', label: 'Database (Firestore)', status: dbStatus, latency_ms: dbLatency, message: dbMsg, last_checked: nowIso },
      { key: 'functions', label: 'Cloud Functions', status: 'UNKNOWN', latency_ms: null, message: 'Not configured (Spark client-mode)', last_checked: nowIso },
      { key: 'storage', label: 'Storage', status: 'UNKNOWN', latency_ms: null, message: 'Not probed in client-mode', last_checked: nowIso },
      { key: 'backup', label: 'Backup & Cache', status: 'UNKNOWN', latency_ms: null, message: 'Client-side snapshot exports', last_checked: nowIso }
    ];

    // Real 24h error / failed-login counts from Firestore
    const cutoffIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    let errorCount24h = 0;
    let failedLogins24h = 0;
    const recentErrors: AdminHealthSnapshot['recent_errors'] = [];
    try {
      const errSnap = await getDocs(query(collection(db, 'systemErrors'), limit(50)));
      for (const d of errSnap.docs) {
        const data = d.data();
        const at = toIso(data.created_at) ?? String(data.at ?? '');
        if (!at || at >= cutoffIso) {
          errorCount24h++;
          if (recentErrors.length < 10) {
            const ts = at || nowIso;
            recentErrors.push({
              id: d.id,
              message: String(data.message ?? 'Error'),
              count: Number(data.count ?? 1),
              first_seen: ts,
              last_seen: ts,
              shops_affected: Number(data.shops_affected ?? 1)
            });
          }
        }
      }
    } catch { /* collection may not exist */ }
    try {
      const riskSnap = await getDocs(query(collection(db, 'riskEvents'), limit(50)));
      for (const d of riskSnap.docs) {
        const data = d.data();
        const at = toIso(data.created_at) ?? '';
        if (String(data.kind ?? '').includes('LOGIN') && (!at || at >= cutoffIso)) {
          failedLogins24h++;
        }
      }
    } catch { /* collection may not exist */ }

    const overall: ServiceStatusLevel =
      dbStatus === 'DOWN' || authStatus === 'DOWN' || webStatus === 'DOWN'
        ? 'DOWN'
        : dbStatus === 'DEGRADED' || authStatus === 'DEGRADED' || webStatus === 'DEGRADED'
          ? 'DEGRADED'
          : 'OK';

    const prev = await adminApi.getHealth();
    const today = todayIST();
    const snapshot: AdminHealthSnapshot = {
      overall,
      last_checked: nowIso,
      services,
      error_rate_24h: errorCount24h,
      failed_logins_24h: failedLogins24h,
      recent_errors: recentErrors,
      history_24h: [...(prev?.history_24h ?? []).slice(-95), { timestamp: nowIso, overall, latency_ms: dbLatency ?? 0 }],
      history_7d: prev?.history_7d?.length ? prev.history_7d : [{ date: today, uptime_pct: overall === 'DOWN' ? 99 : 100, incidents: overall === 'OK' ? 0 : 1 }]
    };

    try {
      await setDoc(doc(db, 'adminHealth', 'current'), snapshot);
      await logAudit({ action: 'HEALTH_CHECK_RUN', reason: `Overall: ${snapshot.overall}` });
    } catch { /* viewer may not write */ }
    return snapshot;
  },

  getHealth: async (): Promise<AdminHealthSnapshot | null> => {
    const s = await getDoc(doc(db, 'adminHealth', 'current'));
    return s.exists() ? (s.data() as AdminHealthSnapshot) : null;
  },

  refreshStats: async (): Promise<AdminUsageSnapshot> => {
    if (USE_CLOUD_FUNCTIONS) return fn<void, AdminUsageSnapshot>('adminRefreshStats')();
    await getAdminActor();
    const [shopsSnap, usersSnap, auditSnap, limitsSnap] = await Promise.all([
      getDocs(collection(db, 'shops')),
      getDocs(collection(db, 'users')),
      getDocs(collection(db, 'adminAudit')),
      getDoc(doc(db, 'adminSettings', 'limits'))
    ]);
    const l = limitsSnap.exists() ? limitsSnap.data() : {};
    const limits = {
      daily_reads_limit: Number(l.daily_reads_limit ?? 50000),
      daily_writes_limit: Number(l.daily_writes_limit ?? 20000),
      storage_limit_mb: Number(l.storage_limit_mb ?? 5120),
      db_limit_mb: Number(l.db_limit_mb ?? 1024),
      warning_threshold_pct: Number(l.warning_threshold_pct ?? 80)
    };
    const collections = [
      { name: 'shops', count: shopsSnap.size, estimated_kb: Math.round(shopsSnap.size * 1.5) },
      { name: 'users', count: usersSnap.size, estimated_kb: Math.round(usersSnap.size * 0.5) },
      { name: 'adminAudit', count: auditSnap.size, estimated_kb: Math.round(auditSnap.size * 0.5) }
    ];
    const totalDocs = collections.reduce((s, c) => s + c.count, 0);
    const snapshot: AdminUsageSnapshot = {
      snapshot_date: todayIST(),
      collections,
      total_documents: totalDocs,
      estimated_db_mb: Number((collections.reduce((s, c) => s + c.estimated_kb, 0) / 1024).toFixed(2)),
      weekly_growth_pct: 0,
      reads_today: shopsSnap.size + usersSnap.size,
      writes_today: auditSnap.size,
      storage_used_mb: 0,
      limits,
      forecast_days_to_limit: null,
      top_shops: []
    };
    await setDoc(doc(db, 'adminStats', 'latest'), snapshot);
    await logAudit({ action: 'STATS_REFRESH', reason: `Snapshot ${snapshot.snapshot_date}` });
    return snapshot;
  },

  getUsageStats: async (): Promise<AdminUsageSnapshot | null> => {
    const s = await getDoc(doc(db, 'adminStats', 'latest'));
    return s.exists() ? (s.data() as AdminUsageSnapshot) : null;
  },

  runDataQuality: async (): Promise<AdminDataQualityReport> => {
    if (USE_CLOUD_FUNCTIONS) return fn<void, AdminDataQualityReport>('adminRunDataQuality')();
    await getAdminActor();
    const shopsSnap = await getDocs(collection(db, 'shops'));
    const issues: AdminDataQualityReport['issues'] = [];
    const gstinMap = new Map<string, string[]>();
    for (const d of shopsSnap.docs) {
      const g = String(d.data().gstin ?? '').trim().toUpperCase();
      if (g) {
        if (!gstinMap.has(g)) gstinMap.set(g, []);
        gstinMap.get(g)!.push(String(d.data().name ?? d.id));
      }
    }
    for (const [g, names] of gstinMap.entries()) {
      if (names.length > 1) {
        issues.push({
          kind: 'DUPLICATE_PARTY',
          shop_id: '',
          shop_name: names.join(', '),
          detail: `Duplicate GSTIN ${maskGstin(g)} across ${names.length} shops`
        });
      }
    }
    const report: AdminDataQualityReport = {
      checked_at: new Date().toISOString(),
      duplicate_items_count: 0,
      duplicate_parties_count: issues.length,
      negative_stock_count: 0,
      mismatched_bills_count: 0,
      tally_mismatch_count: 0,
      issues
    };
    await setDoc(doc(db, 'adminDataQuality', 'latest'), report);
    await logAudit({ action: 'DATA_QUALITY_RUN', reason: `Found ${issues.length} issue(s)` });
    return report;
  },

  getDataQuality: async (): Promise<AdminDataQualityReport | null> => {
    const s = await getDoc(doc(db, 'adminDataQuality', 'latest'));
    return s.exists() ? (s.data() as AdminDataQualityReport) : null;
  },

  // ---------------- Phase 3 ----------------
  listUsers: async (): Promise<{ users: AdminUserSummary[] }> => {
    if (USE_CLOUD_FUNCTIONS) return fn<void, { users: AdminUserSummary[] }>('adminListUsers')();
    await getAdminActor();
    const [usersSnap, shopsSnap] = await Promise.all([
      getDocs(collection(db, 'users')),
      getDocs(collection(db, 'shops'))
    ]);
    const shopNames = new Map<string, string>();
    for (const s of shopsSnap.docs) shopNames.set(s.id, String(s.data().name ?? ''));
    const users: AdminUserSummary[] = usersSnap.docs.map(u => {
      const d = u.data();
      return {
        uid: u.id,
        email: String(d.email ?? ''),
        shop_id: d.shop_id ?? null,
        shop_name: d.shop_id ? (shopNames.get(d.shop_id) ?? null) : null,
        role: String(d.role ?? 'OWNER'),
        admin_role: null,
        last_login_at: null,
        disabled: false
      };
    });
    return { users };
  },

  forceLogout: async (payload: { uid: string; reason?: string }) => {
    if (USE_CLOUD_FUNCTIONS) return fn<typeof payload, { ok: boolean }>('adminForceLogout')(payload);
    throw new Error('Force logout requires Cloud Functions (Firebase Blaze plan). Deploy functions and set VITE_ENABLE_FUNCTIONS=true.');
  },

  manageRoles: async (payload: { email: string; role: AdminRole | 'NONE' }) => {
    if (USE_CLOUD_FUNCTIONS) return fn<typeof payload, { ok: boolean; uid: string; email: string; role: string }>('adminManageRoles')(payload);
    throw new Error('Role management from the UI requires Cloud Functions (Blaze plan). On Spark, use: node scripts/set-admin.mjs <email> --role=' + payload.role);
  },

  getAnnouncement: async (): Promise<AdminAnnouncementConfig | null> => {
    const s = await getDoc(doc(db, 'systemConfig', 'announcements'));
    return s.exists() ? (s.data() as AdminAnnouncementConfig) : null;
  },

  saveAnnouncement: async (payload: AdminAnnouncementConfig) => {
    if (USE_CLOUD_FUNCTIONS) return fn<AdminAnnouncementConfig, { ok: boolean }>('adminSaveAnnouncement')(payload);
    const actor = await getAdminActor();
    if (actor.role === 'viewer') throw new Error('Viewer role cannot save announcements');
    await setDoc(doc(db, 'systemConfig', 'announcements'), {
      ...payload,
      updated_by: actor.email,
      updated_at: serverTimestamp()
    });
    await logAudit({
      action: 'ANNOUNCEMENT_UPDATED',
      reason: payload.maintenance_mode ? 'Maintenance mode enabled' : 'Updated announcement banner'
    });
    return { ok: true };
  },

  listFeedback: async (): Promise<AdminFeedbackItem[]> => {
    const snap = await getDocs(query(collection(db, 'feedback'), orderBy('created_at', 'desc'), limit(200)));
    return snap.docs.map(d => mapFeedbackDoc(d.id, d.data()));
  },

  updateFeedbackStatus: async (payload: {
    id: string;
    status: FeedbackStatus;
    assigned_admin?: string | null;
    admin_response?: string | null;
    owner_uid?: string | null;
    shop_id?: string | null;
    shop_name?: string | null;
  }) => {
    if (USE_CLOUD_FUNCTIONS) return fn<typeof payload, { ok: boolean }>('adminUpdateFeedbackStatus')(payload);
    const actor = await getAdminActor();
    if (actor.role === 'viewer') throw new Error('Viewer role cannot update feedback');

    const patch: Record<string, unknown> = {
      status: payload.status,
      updated_by: actor.email || actor.uid,
      updated_at: serverTimestamp()
    };
    if (payload.assigned_admin !== undefined) patch.assigned_admin = payload.assigned_admin;
    if (payload.admin_response !== undefined) patch.admin_response = payload.admin_response;
    if (payload.status === 'RESOLVED' || payload.status === 'CLOSED') {
      patch.resolved_at = serverTimestamp();
    } else if (payload.status === 'SUBMITTED' || payload.status === 'UNDER_REVIEW' || payload.status === 'IN_PROGRESS') {
      patch.resolved_at = null;
    }

    const batch = writeBatch(db);
    batch.update(doc(db, 'feedback', payload.id), patch);

    if (payload.owner_uid) {
      const notifId = `fb_${payload.id}_${payload.status}`;
      batch.set(doc(db, 'users', payload.owner_uid, 'notifications', notifId), {
        kind: 'FEEDBACK_UPDATED',
        event_key: notifId,
        payload: {
          feedback_id: payload.id,
          status: payload.status,
          shop_id: payload.shop_id ?? null,
          shop_name: payload.shop_name ?? null,
          reason: payload.admin_response?.trim() || `Feedback status updated to ${payload.status.replace(/_/g, ' ')}`
        },
        read_at: null,
        dismissed_at: null,
        created_at: serverTimestamp()
      });
    }
    await batch.commit();

    if (payload.admin_response && payload.admin_response.trim()) {
      await addFeedbackReply(payload.id, payload.admin_response.trim(), 'ADMIN');
    }

    await logAudit({
      action: 'FEEDBACK_UPDATED',
      targetShopId: payload.shop_id ?? null,
      targetShopName: payload.shop_name ?? null,
      reason: `Feedback ${payload.id} -> ${payload.status}`,
      meta: { feedback_id: payload.id, assigned_admin: payload.assigned_admin ?? null }
    });
    return { ok: true };
  },

  getSettings: async (): Promise<AdminSettingsConfig> => {
    if (USE_CLOUD_FUNCTIONS) return fn<void, AdminSettingsConfig>('adminGetSettings')();
    await getAdminActor();
    const [limitsSnap, alertsSnap, secSnap] = await Promise.all([
      getDoc(doc(db, 'adminSettings', 'limits')),
      getDoc(doc(db, 'adminSettings', 'alerts')),
      getDoc(doc(db, 'adminSettings', 'security'))
    ]);
    const l = limitsSnap.exists() ? limitsSnap.data() : {};
    const a = alertsSnap.exists() ? alertsSnap.data() : {};
    const s = secSnap.exists() ? secSnap.data() : {};
    return {
      limits: {
        daily_reads_limit: Number(l.daily_reads_limit ?? 50000),
        daily_writes_limit: Number(l.daily_writes_limit ?? 20000),
        storage_limit_mb: Number(l.storage_limit_mb ?? 5120),
        db_limit_mb: Number(l.db_limit_mb ?? 1024),
        warning_threshold_pct: Number(l.warning_threshold_pct ?? 80)
      },
      alerts: {
        super_admin_email: String(a.super_admin_email ?? ''),
        whatsapp_number: String(a.whatsapp_number ?? ''),
        whatsapp_webhook_url: String(a.whatsapp_webhook_url ?? ''),
        pending_hours_threshold: Number(a.pending_hours_threshold ?? 24),
        quota_warning_pct: Number(a.quota_warning_pct ?? 80),
        notify_on_service_down: a.notify_on_service_down !== false,
        notify_on_backup_fail: a.notify_on_backup_fail !== false
      },
      security: {
        require_2step_for_admins: Boolean(s.require_2step_for_admins)
      }
    };
  },

  saveSettings: async (payload: Partial<AdminSettingsConfig>) => {
    if (USE_CLOUD_FUNCTIONS) return fn<Partial<AdminSettingsConfig>, { ok: boolean }>('adminSaveSettings')(payload);
    const actor = await getAdminActor();
    if (actor.role !== 'super_admin') throw new Error('Only Super Admin can update settings');
    const batch = writeBatch(db);
    if (payload.limits) batch.set(doc(db, 'adminSettings', 'limits'), { ...payload.limits, updated_at: serverTimestamp() }, { merge: true });
    if (payload.alerts) batch.set(doc(db, 'adminSettings', 'alerts'), { ...payload.alerts, updated_at: serverTimestamp() }, { merge: true });
    if (payload.security) batch.set(doc(db, 'adminSettings', 'security'), { ...payload.security, updated_at: serverTimestamp() }, { merge: true });
    await batch.commit();
    await logAudit({ action: 'ADMIN_SETTINGS_UPDATED', reason: 'Updated plan limits / alert thresholds / security settings' });
    return { ok: true };
  },

  getBackupStatus: async (): Promise<AdminBackupStatus> => {
    if (USE_CLOUD_FUNCTIONS) return fn<void, AdminBackupStatus>('adminGetBackupStatus')();
    await getAdminActor();
    const [statusSnap, reqSnap] = await Promise.all([
      getDoc(doc(db, 'adminSettings', 'backupStatus')),
      getDocs(query(collection(db, 'adminBackupRequests'), orderBy('created_at', 'desc'), limit(50)))
    ]);
    return {
      last_backup_at: statusSnap.exists() ? toIso(statusSnap.data()?.last_backup_at) : null,
      last_backup_status: statusSnap.exists() ? ((statusSnap.data()?.last_backup_status ?? 'OK') as 'OK' | 'DEGRADED' | 'DOWN') : 'OK',
      requests: reqSnap.docs.map(d => {
        const x = d.data();
        return {
          id: d.id,
          shop_id: String(x.shop_id ?? ''),
          shop_name: String(x.shop_name ?? ''),
          action: (x.action ?? 'EXPORT') as 'EXPORT' | 'DELETE',
          status: (x.status ?? 'PENDING') as 'PENDING' | 'COMPLETED' | 'REJECTED',
          requested_by: String(x.requested_by ?? ''),
          reason: String(x.reason ?? ''),
          created_at: toIso(x.created_at) ?? ''
        };
      })
    };
  },

  requestBackupAction: async (payload: { shopId: string; action: 'EXPORT' | 'DELETE'; reason: string }) => {
    if (USE_CLOUD_FUNCTIONS) return fn<typeof payload, { ok: boolean; id: string }>('adminRequestBackupAction')(payload);
    const actor = await getAdminActor();
    if (actor.role !== 'super_admin') throw new Error('Only Super Admin can request shop data export or deletion');
    const sSnap = await getDoc(doc(db, 'shops', payload.shopId));
    if (!sSnap.exists()) throw new Error('Shop not found');
    const shopName = String(sSnap.data()?.name ?? '');
    const ref = await addDoc(collection(db, 'adminBackupRequests'), {
      shop_id: payload.shopId,
      shop_name: shopName,
      action: payload.action,
      status: 'PENDING',
      requested_by: actor.email || actor.uid,
      reason: payload.reason.trim(),
      created_at: serverTimestamp()
    });
    await logAudit({
      action: `BACKUP_${payload.action}_REQUESTED`,
      targetShopId: payload.shopId,
      targetShopName: shopName,
      reason: payload.reason.trim(),
      meta: { request_id: ref.id }
    });
    return { ok: true, id: ref.id };
  },

  // Notifications
  watchNotifications: (cb: (items: AdminAlertNotification[]) => void): Unsubscribe => {
    if (!auth.currentUser) return () => undefined;
    return onSnapshot(
      query(collection(db, 'adminNotifications'), orderBy('created_at', 'desc'), limit(50)),
      snap => {
        reportListenerConnected();
        cb(snap.docs.map(d => ({
          id: d.id,
          kind: String(d.data().kind ?? ''),
          shop_id: d.data().shop_id ?? null,
          shop_name: String(d.data().shop_name ?? ''),
          read: !!d.data().read_at,
          created_at: toIso(d.data().created_at) ?? ''
        })));
      },
      err => {
        reportListenerError(err, 'adminNotifications');
        if (!isTransientFirestoreError(err)) {
          cb([]);
        }
      }
    );
  },
  markNotificationRead: async (id: string) => {
    await updateDoc(doc(db, 'adminNotifications', id), { read_at: serverTimestamp() });
  }
};
