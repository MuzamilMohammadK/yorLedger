import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Eye,
  Loader2,
  PauseCircle,
  PlayCircle,
  ShieldAlert,
  Sparkles,
  X,
  XCircle,
} from 'lucide-react';
import {
  AdminShopDetail,
  BillingPeriod,
  FEATURE_CATALOG,
  FEATURE_IDS,
  FeatureId,
  PlanId,
  SUBSCRIPTION_PLANS,
  SubscriptionStatus,
  UsageLimits,
  buildDefaultSubscription,
  computeFeatureEntitlements,
  getPlanConfig,
  getStateByCode,
  normalizePlanId,
} from '@yorbalance/shared';
import { adminApi } from '../../lib/adminApi';
import { useBackHandler } from '../../context/BackNavigationContext';

const DOC_LABEL: Record<string, string> = {
  GST_CERTIFICATE: 'GST Certificate',
  ADDRESS_PROOF: 'Shop Address Proof',
  OWNERSHIP_PROOF: 'Owner ID / Proof',
  SHOP_FRONT_PHOTO: 'Shop Front Photo',
};

const REJECTION_REASONS = [
  'Invalid GSTIN',
  'Incorrect business information',
  'Incomplete documentation',
  'Duplicate shop registration',
  'Invalid contact information',
  'Other',
] as const;

const fmtIst = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) : '—';

const STATUS_BADGE: Record<string, string> = {
  PENDING: 'bg-amber-100 text-amber-900 border-amber-200',
  APPROVED: 'bg-emerald-100 text-emerald-900 border-emerald-200',
  REJECTED: 'bg-rose-100 text-rose-900 border-rose-200',
  SUSPENDED: 'bg-slate-200 text-slate-900 border-slate-300',
};

export const ShopDetailModal: React.FC<{
  shopId: string;
  canAct: boolean;
  onClose: () => void;
  onChanged: () => void;
}> = ({ shopId, canAct, onClose, onChanged }) => {
  const [detail, setDetail] = useState<AdminShopDetail | null>(null);
  const [revealed, setRevealed] = useState<{ phone: string; gstin: string } | null>(null);

  // Settings / Subscription / Feature state
  const [planId, setPlanId] = useState<PlanId>('FREE');
  const [billingPeriod, setBillingPeriod] = useState<BillingPeriod>('MONTHLY');
  const [subStatus, setSubStatus] = useState<SubscriptionStatus>('ACTIVE');
  const [startDate, setStartDate] = useState<string>(new Date().toISOString().slice(0, 10));
  const [expiryDate, setExpiryDate] = useState<string>('');
  const [trialDays, setTrialDays] = useState<number>(0);
  const [usageLimits, setUsageLimits] = useState<UsageLimits>({
    max_bills_per_month: 150,
    max_parties: 100,
    max_stock_items: 50,
  });
  const [overrides, setOverrides] = useState<Partial<Record<FeatureId, boolean | null>>>({});
  const [isTest, setIsTest] = useState(false);
  const [notes, setNotes] = useState('');
  const [settingsReason, setSettingsReason] = useState('');

  // Plan change & test-shop confirmation modals
  const [pendingPlanConfirm, setPendingPlanConfirm] = useState<PlanId | null>(null);
  const [pendingTestConfirm, setPendingTestConfirm] = useState<boolean | null>(null);

  // Reject & Suspend workflow modals
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectReasonChoice, setRejectReasonChoice] = useState<string>(REJECTION_REASONS[0]);
  const [rejectOtherText, setRejectOtherText] = useState('');
  const [rejectNotes, setRejectNotes] = useState('');

  const [suspendOpen, setSuspendOpen] = useState(false);
  const [suspendReason, setSuspendReason] = useState('');
  const [suspendNotes, setSuspendNotes] = useState('');
  const [suspendEffective, setSuspendEffective] = useState(new Date().toISOString().slice(0, 10));
  const [suspendExpiry, setSuspendExpiry] = useState('');

  const [docComments, setDocComments] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [savingFeatures, setSavingFeatures] = useState<Partial<Record<FeatureId, boolean>>>({});
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [zoom, setZoom] = useState<string | null>(null);

  useBackHandler(true, onClose, 'modal');
  useBackHandler(!!zoom, () => setZoom(null), 'modal');
  useBackHandler(!!pendingPlanConfirm, () => setPendingPlanConfirm(null), 'modal');
  useBackHandler(pendingTestConfirm !== null, () => setPendingTestConfirm(null), 'modal');
  useBackHandler(rejectOpen, () => setRejectOpen(false), 'modal');
  useBackHandler(suspendOpen, () => setSuspendOpen(false), 'modal');

  const hydrateFromDetail = (d: AdminShopDetail) => {
    setDetail(d);
    const p = normalizePlanId(d.subscription?.plan_id ?? d.plan);
    const sub = buildDefaultSubscription(p, d.subscription ?? undefined);
    setPlanId(p);
    setBillingPeriod(sub.billing_period);
    setSubStatus(sub.subscription_status);
    setStartDate(sub.start_date || new Date().toISOString().slice(0, 10));
    setExpiryDate(sub.expiry_date ?? '');
    setTrialDays(sub.trial_days);
    setUsageLimits({ ...sub.usage_limits });
    setNotes(d.admin_notes ?? '');
    setIsTest(Boolean(d.is_test_shop));

    const ov: Partial<Record<FeatureId, boolean | null>> = {};
    for (const fid of FEATURE_IDS) {
      const ent = d.feature_entitlements?.[fid];
      if (ent && typeof ent.admin_override === 'boolean') {
        ov[fid] = ent.admin_override;
      } else if (typeof d.feature_overrides?.[fid] === 'boolean') {
        ov[fid] = d.feature_overrides[fid] ?? null;
      } else if (!d.feature_entitlements?.[fid] && typeof d.feature_flags?.[fid] === 'boolean') {
        const planDefault = getPlanConfig(p).entitlements[fid];
        ov[fid] = d.feature_flags[fid] !== planDefault ? d.feature_flags[fid] : null;
      } else {
        ov[fid] = null;
      }
    }
    setOverrides(ov);
    setDocComments(Object.fromEntries(d.documents.map(x => [x.type, x.admin_comment ?? ''])));
  };

  const load = useCallback(async () => {
    setError(null);
    try {
      const d = await adminApi.getShopDetail({ shopId });
      hydrateFromDetail(d);
    } catch (e: any) {
      setError(e?.message ?? 'Failed to load shop detail');
    }
  }, [shopId]);

  useEffect(() => {
    load();
  }, [load]);

  const effectiveEntitlements = useMemo(
    () => computeFeatureEntitlements(planId, overrides, detail?.feature_entitlements ?? undefined, undefined, undefined, isTest),
    [planId, overrides, detail?.feature_entitlements, isTest]
  );

  const runAction = async (key: string, okMsg: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    setError(null);
    setSuccess(null);
    try {
      await fn();
      await load();
      onChanged();
      setSuccess(okMsg);
    } catch (e: any) {
      setError(e?.message ?? 'Operation failed');
    } finally {
      setBusy(null);
    }
  };

  const handleSelectPlan = (next: PlanId) => {
    if (next === planId) return;
    setPendingPlanConfirm(next);
  };

  const confirmPlanSelection = () => {
    if (!pendingPlanConfirm) return;
    const cfg = getPlanConfig(pendingPlanConfirm);
    setPlanId(pendingPlanConfirm);
    setTrialDays(cfg.trial_days);
    setUsageLimits({ ...cfg.usage_limits });
    setPendingPlanConfirm(null);
  };

  const handleFeatureOverrideChange = async (featureId: FeatureId, nextOverride: boolean | null) => {
    if (!canAct || isTest || savingFeatures[featureId]) return;
    const prevOverrides = { ...overrides };
    const nextOverrides = { ...overrides, [featureId]: nextOverride };

    setSavingFeatures(prev => ({ ...prev, [featureId]: true }));
    setOverrides(nextOverrides);
    setError(null);
    setSuccess(null);

    try {
      const res = await adminApi.setFeatureEntitlement({
        shopId,
        featureId,
        override: nextOverride,
      });
      setDetail(prev =>
        prev
          ? {
              ...prev,
              feature_overrides: res.feature_overrides,
              feature_entitlements: res.feature_entitlements,
              feature_flags: res.feature_flags,
            }
          : prev
      );
      onChanged();
      const featName = FEATURE_CATALOG.find(f => f.id === featureId)?.name ?? featureId;
      setSuccess(
        nextOverride === null
          ? `${featName} reset to plan default.`
          : `${featName} ${nextOverride ? 'enabled' : 'disabled'}.`
      );
    } catch (e: any) {
      setOverrides(prevOverrides);
      setError(e?.message ?? `Failed to update ${featureId}`);
    } finally {
      setSavingFeatures(prev => ({ ...prev, [featureId]: false }));
    }
  };

  const handleSaveSettings = async () => {
    await runAction('meta', 'Shop settings, subscription, and feature entitlements saved.', () =>
      adminApi.updateShopSettings({
        shopId,
        is_test_shop: isTest,
        admin_notes: notes,
        plan: planId,
        subscription: {
          plan_id: planId,
          plan_name: SUBSCRIPTION_PLANS[planId].name,
          billing_period: billingPeriod,
          subscription_status: subStatus,
          start_date: startDate,
          expiry_date: expiryDate || null,
          trial_days: Number(trialDays) || 0,
          usage_limits: usageLimits,
          manually_assigned: true,
        },
        feature_overrides: overrides,
        reason: settingsReason.trim() || null,
      })
    );
    setSettingsReason('');
  };

  const handleConfirmReject = async () => {
    const finalReason =
      rejectReasonChoice === 'Other' ? rejectOtherText.trim() : rejectReasonChoice;
    if (!finalReason) {
      setError('Please provide a detailed rejection reason.');
      return;
    }
    const combinedReason = rejectNotes.trim()
      ? `${finalReason} — ${rejectNotes.trim()}`
      : finalReason;

    await runAction('reject', 'Shop application rejected and owner notified.', async () => {
      await adminApi.decideShop({
        shopId,
        decision: 'REJECTED',
        reason: combinedReason,
        notes: rejectNotes.trim() || null,
      });
      setRejectOpen(false);
      setRejectOtherText('');
      setRejectNotes('');
    });
  };

  const handleConfirmSuspend = async () => {
    if (!suspendReason.trim()) {
      setError('Suspension reason is required.');
      return;
    }
    await runAction('suspend', 'Shop suspended and access restricted immediately.', async () => {
      await adminApi.decideShop({
        shopId,
        decision: 'SUSPENDED',
        reason: suspendReason.trim(),
        notes: suspendNotes.trim() || null,
        effective_date: suspendEffective || null,
        expiry_date: suspendExpiry || null,
      });
      setSuspendOpen(false);
      setSuspendReason('');
      setSuspendNotes('');
    });
  };

  const currentPlanCfg = getPlanConfig(planId);
  const pendingPlanCfg = pendingPlanConfirm ? getPlanConfig(pendingPlanConfirm) : null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-end sm:items-center justify-center sm:p-4">
      <div
        role="dialog"
        aria-modal="true"
        data-testid="shop-review-panel"
        className="w-full sm:max-w-4xl max-h-[100dvh] sm:max-h-[92vh] bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Sticky Header */}
        <div className="shrink-0 bg-white border-b border-slate-200 px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div className="min-w-0 flex items-center gap-2.5">
            <h2 className="text-base sm:text-lg font-bold text-slate-900 truncate">
              {detail?.name ?? 'Shop details'}
            </h2>
            {detail && (
              <span
                data-testid="shop-detail-status"
                className={`px-2.5 py-0.5 rounded-full border text-[11px] font-bold shrink-0 ${
                  STATUS_BADGE[detail.status] ?? 'bg-slate-100 text-slate-700 border-slate-200'
                }`}
              >
                {detail.status}
              </span>
            )}
            {isTest && (
              <span
                data-testid="shop-test-badge"
                className="px-2.5 py-0.5 rounded-full bg-purple-100 text-purple-900 border border-purple-200 text-[11px] font-extrabold shrink-0"
              >
                TEST SHOP
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-10 h-10 rounded-full hover:bg-slate-100 flex items-center justify-center shrink-0"
            aria-label="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6">
          {error && (
            <div
              role="alert"
              data-testid="shop-detail-error"
              className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-start gap-2"
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}
          {success && (
            <div
              role="status"
              data-testid="shop-detail-success"
              className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-semibold flex items-start gap-2"
            >
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{success}</span>
            </div>
          )}

          {!detail ? (
            <div className="py-16 flex flex-col items-center justify-center gap-2 text-slate-500">
              <Loader2 className="w-6 h-6 animate-spin" />
              <span className="text-xs font-semibold">Loading shop configuration…</span>
            </div>
          ) : (
            <>
              {/* Section 1: Shop Overview */}
              <section className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 sm:p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-slate-900">1. Shop Overview</h3>
                  <div className="flex flex-wrap gap-1.5">
                    <span
                      className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                        detail.gstin_valid ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'
                      }`}
                    >
                      {detail.gstin_valid ? 'GSTIN valid' : detail.gstin_error ?? 'Invalid GSTIN'}
                    </span>
                    {detail.duplicate_gstin && (
                      <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[11px] font-bold inline-flex items-center gap-1">
                        <AlertTriangle className="w-3 h-3" /> Duplicate GSTIN
                      </span>
                    )}
                    {detail.is_test_shop && (
                      <span className="px-2 py-0.5 rounded-full bg-purple-100 text-purple-800 text-[11px] font-bold">
                        Test Shop
                      </span>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                  <div className="bg-white rounded-xl border border-slate-200 p-3">
                    <span className="text-slate-500 block">Owner Name</span>
                    <span className="font-semibold text-slate-900">{detail.owner_name}</span>
                  </div>
                  <div className="bg-white rounded-xl border border-slate-200 p-3">
                    <span className="text-slate-500 block">Registered Phone</span>
                    <span className="font-mono font-semibold text-slate-900" data-testid="shop-phone-value">
                      {revealed ? revealed.phone : detail.masked_phone}
                    </span>
                  </div>
                  <div className="bg-white rounded-xl border border-slate-200 p-3">
                    <span className="text-slate-500 block">GSTIN</span>
                    <span className="font-mono font-semibold text-slate-900" data-testid="shop-gstin-value">
                      {revealed ? revealed.gstin : detail.masked_gstin}
                    </span>
                  </div>
                  <div className="bg-white rounded-xl border border-slate-200 p-3">
                    <span className="text-slate-500 block">State</span>
                    <span className="font-semibold text-slate-900">
                      {getStateByCode(detail.state_code)?.name ?? detail.state ?? '—'} ({detail.state_code})
                    </span>
                  </div>
                  <div className="bg-white rounded-xl border border-slate-200 p-3">
                    <span className="text-slate-500 block">Registration Date</span>
                    <span className="font-semibold text-slate-900">{fmtIst(detail.created_at)}</span>
                  </div>
                  <div className="bg-white rounded-xl border border-slate-200 p-3">
                    <span className="text-slate-500 block">Last Active</span>
                    <span className="font-semibold text-slate-900">{fmtIst(detail.last_active_at)}</span>
                  </div>
                </div>

                {/* Usage stats */}
                <div className="grid grid-cols-3 gap-2 sm:gap-3">
                  <div className="bg-white rounded-xl border border-slate-200 p-3 text-center">
                    <p className="text-[11px] font-semibold text-slate-500">Total Bills</p>
                    <p className="text-lg font-extrabold text-slate-900 tabular-nums">{detail.counts.bills}</p>
                  </div>
                  <div className="bg-white rounded-xl border border-slate-200 p-3 text-center">
                    <p className="text-[11px] font-semibold text-slate-500">Total Parties</p>
                    <p className="text-lg font-extrabold text-slate-900 tabular-nums">{detail.counts.parties}</p>
                  </div>
                  <div className="bg-white rounded-xl border border-slate-200 p-3 text-center">
                    <p className="text-[11px] font-semibold text-slate-500">Stock Movements</p>
                    <p className="text-lg font-extrabold text-slate-900 tabular-nums">{detail.counts.items}</p>
                  </div>
                </div>

                {(detail.rejection_reason || detail.suspension_reason) && (
                  <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-900">
                    <span className="font-bold block">
                      {detail.status === 'SUSPENDED' ? 'Suspension reason:' : 'Rejection reason:'}
                    </span>
                    <span>{detail.suspension_reason ?? detail.rejection_reason}</span>
                  </div>
                )}

                {canAct && !revealed && (
                  <div className="flex justify-end">
                    <button
                      type="button"
                      data-testid="reveal-sensitive-btn"
                      disabled={busy === 'reveal'}
                      onClick={async () => {
                        setBusy('reveal');
                        setError(null);
                        try {
                          const r = await adminApi.revealSensitive({ shopId });
                          setRevealed(r);
                        } catch (e: any) {
                          setError(e?.message ?? 'Reveal failed');
                        } finally {
                          setBusy(null);
                        }
                      }}
                      className="h-9 px-3.5 rounded-xl bg-white border border-indigo-200 text-indigo-700 text-xs font-bold inline-flex items-center gap-1.5 hover:bg-indigo-50"
                    >
                      <Eye className="w-3.5 h-3.5" /> Reveal phone &amp; GSTIN (logged)
                    </button>
                  </div>
                )}
              </section>

              {/* Section 2: Subscription Management */}
              <section className="rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">2. Subscription Management</h3>
                    <p className="text-xs text-slate-500">
                      Current assigned plan:{' '}
                      <strong className="text-indigo-700" data-testid="assigned-plan-badge">
                        {currentPlanCfg.name}
                      </strong>{' '}
                      · ₹{currentPlanCfg.monthly_price_inr}/mo · ₹{currentPlanCfg.annual_price_inr}/yr
                    </p>
                  </div>
                  <span className="px-2.5 py-1 rounded-lg bg-indigo-50 text-indigo-800 text-[11px] font-bold inline-flex items-center gap-1">
                    <Sparkles className="w-3.5 h-3.5" /> Manual Assignment
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                  {(['FREE', 'PRO', 'PREMIUM', 'ENTERPRISE'] as PlanId[]).map(pid => {
                    const cfg = SUBSCRIPTION_PLANS[pid];
                    const selected = planId === pid;
                    return (
                      <button
                        key={pid}
                        type="button"
                        disabled={!canAct}
                        data-testid={`plan-card-${pid}`}
                        onClick={() => handleSelectPlan(pid)}
                        className={`text-left p-3 rounded-xl border-2 transition-colors ${
                          selected
                            ? 'border-indigo-600 bg-indigo-50/70'
                            : 'border-slate-200 bg-white hover:border-slate-300'
                        } disabled:opacity-60`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-extrabold text-slate-900">{cfg.name}</span>
                          {selected && (
                            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-indigo-700 text-white">
                              Selected
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] font-semibold text-indigo-700 mt-1">
                          ₹{cfg.monthly_price_inr}/mo · ₹{cfg.annual_price_inr}/yr
                        </p>
                        <p className="text-[11px] text-slate-500 mt-1 line-clamp-2">{cfg.description}</p>
                      </button>
                    );
                  })}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                  <label className="font-bold text-slate-600">
                    Billing Period
                    <select
                      disabled={!canAct}
                      value={billingPeriod}
                      onChange={e => setBillingPeriod(e.target.value as BillingPeriod)}
                      className="mt-1 w-full h-10 px-3 rounded-xl border border-slate-300 bg-white font-normal"
                    >
                      <option value="MONTHLY">Monthly</option>
                      <option value="ANNUAL">Annual</option>
                      <option value="TRIAL">Trial</option>
                      <option value="CUSTOM">Custom</option>
                    </select>
                  </label>

                  <label className="font-bold text-slate-600">
                    Subscription Status
                    <select
                      disabled={!canAct}
                      value={subStatus}
                      onChange={e => setSubStatus(e.target.value as SubscriptionStatus)}
                      className="mt-1 w-full h-10 px-3 rounded-xl border border-slate-300 bg-white font-normal"
                    >
                      <option value="ACTIVE">Active</option>
                      <option value="TRIAL">Trial</option>
                      <option value="EXPIRED">Expired</option>
                      <option value="CANCELLED">Cancelled</option>
                    </select>
                  </label>

                  <label className="font-bold text-slate-600">
                    Effective Date
                    <input
                      type="date"
                      disabled={!canAct}
                      value={startDate}
                      onChange={e => setStartDate(e.target.value)}
                      className="mt-1 w-full h-10 px-3 rounded-xl border border-slate-300 bg-white font-normal"
                    />
                  </label>

                  <label className="font-bold text-slate-600">
                    Expiry Date (optional)
                    <input
                      type="date"
                      disabled={!canAct}
                      value={expiryDate}
                      onChange={e => setExpiryDate(e.target.value)}
                      className="mt-1 w-full h-10 px-3 rounded-xl border border-slate-300 bg-white font-normal"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
                  <label className="font-bold text-slate-600">
                    Trial Duration (days)
                    <input
                      type="number"
                      min={0}
                      disabled={!canAct}
                      value={trialDays}
                      onChange={e => setTrialDays(Number(e.target.value) || 0)}
                      className="mt-1 w-full h-10 px-3 rounded-xl border border-slate-300 bg-white font-normal"
                    />
                  </label>
                  <label className="font-bold text-slate-600">
                    Max Bills / Month
                    <input
                      type="number"
                      min={0}
                      placeholder="Unlimited"
                      disabled={!canAct}
                      value={usageLimits.max_bills_per_month ?? ''}
                      onChange={e =>
                        setUsageLimits(prev => ({
                          ...prev,
                          max_bills_per_month: e.target.value === '' ? null : Number(e.target.value),
                        }))
                      }
                      className="mt-1 w-full h-10 px-3 rounded-xl border border-slate-300 bg-white font-normal"
                    />
                  </label>
                  <label className="font-bold text-slate-600">
                    Max Parties
                    <input
                      type="number"
                      min={0}
                      placeholder="Unlimited"
                      disabled={!canAct}
                      value={usageLimits.max_parties ?? ''}
                      onChange={e =>
                        setUsageLimits(prev => ({
                          ...prev,
                          max_parties: e.target.value === '' ? null : Number(e.target.value),
                        }))
                      }
                      className="mt-1 w-full h-10 px-3 rounded-xl border border-slate-300 bg-white font-normal"
                    />
                  </label>
                  <label className="font-bold text-slate-600">
                    Max Stock Items
                    <input
                      type="number"
                      min={0}
                      placeholder="Unlimited"
                      disabled={!canAct}
                      value={usageLimits.max_stock_items ?? ''}
                      onChange={e =>
                        setUsageLimits(prev => ({
                          ...prev,
                          max_stock_items: e.target.value === '' ? null : Number(e.target.value),
                        }))
                      }
                      className="mt-1 w-full h-10 px-3 rounded-xl border border-slate-300 bg-white font-normal"
                    />
                  </label>
                </div>
              </section>

              {/* Section 3: Feature Access Management */}
              <section className="rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-3">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">3. Feature Entitlements &amp; Overrides</h3>
                  <p className="text-xs text-slate-500">
                    Plan defaults apply automatically unless an administrator explicitly grants or revokes access.
                  </p>
                </div>

                {isTest && (
                  <div
                    role="status"
                    data-testid="test-mode-banner"
                    className="p-3 rounded-xl bg-purple-50 border border-purple-200 text-purple-950 text-xs font-bold flex items-center gap-2"
                  >
                    <Sparkles className="w-4 h-4 shrink-0 text-purple-700" />
                    <span>Test mode active – All features and subscription limits are unlocked.</span>
                  </div>
                )}

                <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                  {FEATURE_CATALOG.map(feat => {
                    const ent = effectiveEntitlements[feat.id];
                    const isSavingFeat = Boolean(savingFeatures[feat.id]);
                    return (
                      <div
                        key={feat.id}
                        data-testid={`feature-row-${feat.id}`}
                        className="p-3 bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-xs font-bold text-slate-900">{feat.name}</span>
                            <span className="text-[10px] font-mono text-slate-400">({feat.id})</span>
                            <span
                              data-testid={`feature-plan-badge-${feat.id}`}
                              className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                ent.plan_enabled
                                  ? 'bg-indigo-50 text-indigo-700'
                                  : 'bg-slate-100 text-slate-600'
                              }`}
                            >
                              {ent.plan_enabled ? 'Included in Plan' : 'Not in Plan'}
                            </span>
                            {ent.admin_override !== null && (
                              <span
                                data-testid={`feature-override-badge-${feat.id}`}
                                className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-bold"
                              >
                                Admin Override
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-slate-500">{feat.description}</p>
                          {ent.updated_at && (
                            <p className="text-[10px] text-slate-400">
                              Modified {fmtIst(ent.updated_at)}
                              {ent.updated_by ? ` by ${ent.updated_by}` : ''}
                            </p>
                          )}
                        </div>

                        <div className="flex items-center gap-2.5 shrink-0">
                          <span
                            data-testid={`feature-effective-${feat.id}`}
                            className={`px-2 py-1 rounded-lg text-[11px] font-bold ${
                              ent.effective_enabled
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-rose-100 text-rose-800'
                            }`}
                          >
                            {ent.effective_enabled ? 'Enabled' : 'Disabled'}
                          </span>
                          {canAct && (
                            <>
                              <button
                                type="button"
                                role="switch"
                                aria-checked={ent.effective_enabled}
                                aria-label={`Toggle ${feat.name}`}
                                data-testid={`feature-toggle-${feat.id}`}
                                disabled={isTest || isSavingFeat}
                                onClick={() => handleFeatureOverrideChange(feat.id, !ent.effective_enabled)}
                                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-600 focus:ring-offset-1 disabled:opacity-50 ${
                                  ent.effective_enabled ? 'bg-emerald-600' : 'bg-slate-300'
                                }`}
                              >
                                <span
                                  className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                                    ent.effective_enabled ? 'translate-x-6' : 'translate-x-1'
                                  }`}
                                />
                              </button>
                              {isSavingFeat && (
                                <Loader2
                                  data-testid={`feature-loading-${feat.id}`}
                                  className="w-4 h-4 animate-spin text-indigo-600"
                                  aria-label={`Saving ${feat.name}`}
                                />
                              )}
                              {ent.admin_override !== null && !isTest && (
                                <button
                                  type="button"
                                  data-testid={`feature-reset-${feat.id}`}
                                  disabled={isSavingFeat}
                                  onClick={() => handleFeatureOverrideChange(feat.id, null)}
                                  className="h-8 px-2.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-[11px] font-semibold text-slate-700 disabled:opacity-50"
                                >
                                  Reset to Plan Default
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>

              {/* Section 4: Admin Notes & Persistence */}
              {canAct && (
                <section className="rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-3">
                  <h3 className="text-sm font-bold text-slate-900">4. Admin Notes &amp; Save Configuration</h3>
                  <label className="flex items-center gap-2 text-xs font-bold text-slate-700">
                    <input
                      type="checkbox"
                      data-testid="test-shop-checkbox"
                      checked={isTest}
                      onChange={e => setPendingTestConfirm(e.target.checked)}
                    />
                    <span>Mark as Test shop (exclude from commercial statistics)</span>
                  </label>

                  <label className="block text-xs font-bold text-slate-600">
                    Internal Admin Notes (never visible to shop owners)
                    <textarea
                      rows={2}
                      data-testid="admin-notes-input"
                      value={notes}
                      onChange={e => setNotes(e.target.value)}
                      placeholder="Internal admin notes..."
                      className="mt-1 w-full p-2.5 rounded-xl border border-slate-300 text-xs font-normal"
                    />
                  </label>

                  <label className="block text-xs font-bold text-slate-600">
                    Change Reason (optional, recorded in audit log)
                    <input
                      type="text"
                      value={settingsReason}
                      onChange={e => setSettingsReason(e.target.value)}
                      placeholder="e.g. Upgraded to Pro for annual billing"
                      className="mt-1 w-full h-10 px-3 rounded-xl border border-slate-300 text-xs font-normal"
                    />
                  </label>

                  <button
                    type="button"
                    data-testid="save-shop-settings-btn"
                    disabled={busy === 'meta'}
                    onClick={handleSaveSettings}
                    className="w-full sm:w-auto h-10 px-5 rounded-xl bg-indigo-700 hover:bg-indigo-800 text-white text-xs font-bold disabled:opacity-50"
                  >
                    {busy === 'meta' ? 'Saving settings…' : 'Save shop settings'}
                  </button>
                </section>
              )}

              {/* Section 5: Verification Documents */}
              <section className="space-y-2">
                <h3 className="text-sm font-bold text-slate-900">5. Verification Documents</h3>
                {detail.documents.length === 0 ? (
                  <p className="text-xs text-slate-500">No documents uploaded.</p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {detail.documents.map(d => {
                      const Icon =
                        d.verification_status === 'APPROVED'
                          ? CheckCircle2
                          : d.verification_status === 'REJECTED'
                          ? XCircle
                          : Clock;
                      return (
                        <div key={d.type} className="p-3 rounded-2xl border border-slate-200 space-y-2">
                          <div className="flex gap-3">
                            <button
                              type="button"
                              onClick={() => setZoom(d.data_url)}
                              className="w-16 h-16 shrink-0 rounded-xl overflow-hidden bg-slate-100"
                            >
                              <img
                                src={d.data_url}
                                alt={DOC_LABEL[d.type] ?? d.type}
                                className="w-full h-full object-cover"
                              />
                            </button>
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-slate-900">
                                {DOC_LABEL[d.type] ?? d.type}
                              </p>
                              <p className="text-[11px] text-slate-500 truncate">{d.file_name}</p>
                              <p className="text-xs font-semibold flex items-center gap-1 mt-1">
                                <Icon className="w-3.5 h-3.5" /> {d.verification_status}
                              </p>
                            </div>
                          </div>
                          {canAct && (
                            <>
                              <input
                                value={docComments[d.type] ?? ''}
                                onChange={e =>
                                  setDocComments({ ...docComments, [d.type]: e.target.value })
                                }
                                placeholder="Comment (required to reject)"
                                className="w-full h-8 px-2.5 rounded-lg border border-slate-300 text-xs"
                              />
                              <div className="grid grid-cols-2 gap-2">
                                <button
                                  type="button"
                                  disabled={!!busy}
                                  onClick={() =>
                                    runAction(`da-${d.type}`, 'Document approved.', () =>
                                      adminApi.reviewDocument({
                                        shopId,
                                        type: d.type,
                                        status: 'APPROVED',
                                        comment: docComments[d.type] || null,
                                      })
                                    )
                                  }
                                  className="h-8 rounded-lg bg-emerald-700 text-white text-xs font-bold"
                                >
                                  Approve
                                </button>
                                <button
                                  type="button"
                                  disabled={!!busy}
                                  onClick={() =>
                                    runAction(`dr-${d.type}`, 'Document rejected.', () =>
                                      adminApi.reviewDocument({
                                        shopId,
                                        type: d.type,
                                        status: 'REJECTED',
                                        comment: docComments[d.type] || null,
                                      })
                                    )
                                  }
                                  className="h-8 rounded-lg border border-rose-300 text-rose-700 text-xs font-bold"
                                >
                                  Reject
                                </button>
                              </div>
                            </>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* Section 6: Status Actions */}
              {canAct && (
                <section className="rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-3">
                  <h3 className="text-sm font-bold text-slate-900">6. Approval &amp; Lifecycle Actions</h3>
                  <div className="flex flex-wrap gap-2">
                    {detail.status !== 'APPROVED' && detail.status !== 'SUSPENDED' && (
                      <button
                        type="button"
                        data-testid="shop-approve-btn"
                        disabled={!!busy}
                        onClick={() =>
                          runAction('approve', 'Shop approved and billing access enabled.', () =>
                            adminApi.decideShop({ shopId, decision: 'APPROVED' })
                          )
                        }
                        className="h-10 px-4 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold inline-flex items-center gap-1.5"
                      >
                        <CheckCircle2 className="w-4 h-4" /> Approve
                      </button>
                    )}
                    {detail.status !== 'REJECTED' && (
                      <button
                        type="button"
                        data-testid="shop-reject-open-btn"
                        disabled={!!busy}
                        onClick={() => {
                          setError(null);
                          setRejectOpen(true);
                        }}
                        className="h-10 px-4 rounded-xl bg-rose-700 hover:bg-rose-800 text-white text-xs font-bold inline-flex items-center gap-1.5"
                      >
                        <XCircle className="w-4 h-4" /> Reject
                      </button>
                    )}
                    {detail.status === 'APPROVED' && (
                      <button
                        type="button"
                        data-testid="shop-suspend-open-btn"
                        disabled={!!busy}
                        onClick={() => {
                          setError(null);
                          setSuspendOpen(true);
                        }}
                        className="h-10 px-4 rounded-xl bg-slate-800 hover:bg-slate-900 text-white text-xs font-bold inline-flex items-center gap-1.5"
                      >
                        <PauseCircle className="w-4 h-4" /> Suspend
                      </button>
                    )}
                    {detail.status === 'SUSPENDED' && (
                      <button
                        type="button"
                        data-testid="shop-reactivate-btn"
                        disabled={!!busy}
                        onClick={() =>
                          runAction('reactivate', 'Shop reactivated and access restored.', () =>
                            adminApi.decideShop({
                              shopId,
                              decision: 'REACTIVATED',
                              reason: 'Reactivated by administrator',
                            })
                          )
                        }
                        className="h-10 px-4 rounded-xl bg-indigo-700 hover:bg-indigo-800 text-white text-xs font-bold inline-flex items-center gap-1.5"
                      >
                        <PlayCircle className="w-4 h-4" /> Reactivate
                      </button>
                    )}
                  </div>
                </section>
              )}

              {/* Review History */}
              <section>
                <h3 className="text-sm font-bold text-slate-900 mb-2">Review History</h3>
                {detail.history.length === 0 ? (
                  <p className="text-xs text-slate-500">No decisions yet.</p>
                ) : (
                  <div className="divide-y divide-slate-100 text-xs">
                    {detail.history.map(h => (
                      <div key={h.id} className="py-2">
                        <p className="font-semibold text-slate-900">
                          {h.decision} · {fmtIst(h.decided_at)} · {h.decided_by}
                        </p>
                        {h.reason && <p className="text-slate-600 mt-0.5">{h.reason}</p>}
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </>
          )}
        </div>

        {/* Plan Change Confirmation Modal */}
        {pendingPlanConfirm && pendingPlanCfg && (
          <div
            role="dialog"
            aria-modal="true"
            data-testid="plan-confirm-modal"
            className="fixed inset-0 z-[60] bg-slate-900/60 flex items-center justify-center p-4"
          >
            <div className="w-full max-w-md rounded-2xl bg-white border border-slate-200 shadow-2xl p-5 space-y-4">
              <h3 className="text-base font-bold text-slate-900">Confirm Plan Change</h3>
              <p className="text-xs text-slate-600">
                Change subscription plan from <strong>{currentPlanCfg.name}</strong> to{' '}
                <strong>{pendingPlanCfg.name}</strong>?
              </p>
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 text-xs space-y-1 text-slate-700">
                <p>
                  <strong>Pricing:</strong> ₹{pendingPlanCfg.monthly_price_inr}/mo · ₹
                  {pendingPlanCfg.annual_price_inr}/yr
                </p>
                <p>
                  <strong>Default Limits:</strong>{' '}
                  {pendingPlanCfg.usage_limits.max_bills_per_month ?? 'Unlimited'} bills/mo,{' '}
                  {pendingPlanCfg.usage_limits.max_parties ?? 'Unlimited'} parties
                </p>
                <p className="text-slate-500">
                  Plan feature defaults will update immediately in the draft; click{' '}
                  <strong>Save shop settings</strong> to persist and sync to the shop.
                </p>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setPendingPlanConfirm(null)}
                  className="h-10 rounded-xl border border-slate-300 text-xs font-bold text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  data-testid="plan-confirm-btn"
                  onClick={confirmPlanSelection}
                  className="h-10 rounded-xl bg-indigo-700 text-white text-xs font-bold"
                >
                  Confirm Plan
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Reject Shop Application Modal */}
        {rejectOpen && detail && (
          <div
            role="dialog"
            aria-modal="true"
            data-testid="reject-shop-modal"
            className="fixed inset-0 z-[60] bg-slate-900/60 flex items-center justify-center p-4"
          >
            <div className="w-full max-w-md rounded-2xl bg-white border border-slate-200 shadow-2xl p-5 space-y-4">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-full bg-rose-100 text-rose-700 flex items-center justify-center shrink-0">
                  <XCircle className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">Reject Shop Application</h3>
                  <p className="text-xs text-slate-500">
                    {detail.name} · Current status: <strong>{detail.status}</strong>
                  </p>
                </div>
              </div>

              <label className="block text-xs font-bold text-slate-700">
                Rejection Reason (required)
                <select
                  data-testid="reject-reason-select"
                  value={rejectReasonChoice}
                  onChange={e => setRejectReasonChoice(e.target.value)}
                  className="mt-1 w-full h-10 px-3 rounded-xl border border-slate-300 bg-white font-normal"
                >
                  {REJECTION_REASONS.map(r => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </label>

              {rejectReasonChoice === 'Other' && (
                <label className="block text-xs font-bold text-slate-700">
                  Detailed Explanation (required)
                  <textarea
                    rows={3}
                    data-testid="reject-other-input"
                    value={rejectOtherText}
                    onChange={e => setRejectOtherText(e.target.value)}
                    placeholder="Explain the exact reason for rejection..."
                    className="mt-1 w-full p-2.5 rounded-xl border border-slate-300 font-normal"
                  />
                </label>
              )}

              <label className="block text-xs font-bold text-slate-700">
                Additional Notes (optional)
                <textarea
                  rows={2}
                  value={rejectNotes}
                  onChange={e => setRejectNotes(e.target.value)}
                  placeholder="Optional guidance for the shop owner..."
                  className="mt-1 w-full p-2.5 rounded-xl border border-slate-300 font-normal"
                />
              </label>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setRejectOpen(false)}
                  className="h-10 rounded-xl border border-slate-300 text-xs font-bold text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  data-testid="confirm-rejection-btn"
                  disabled={busy === 'reject'}
                  onClick={handleConfirmReject}
                  className="h-10 rounded-xl bg-rose-700 text-white text-xs font-bold disabled:opacity-50"
                >
                  {busy === 'reject' ? 'Rejecting…' : 'Confirm Rejection'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Suspend Shop Modal */}
        {suspendOpen && detail && (
          <div
            role="dialog"
            aria-modal="true"
            data-testid="suspend-shop-modal"
            className="fixed inset-0 z-[60] bg-slate-900/60 flex items-center justify-center p-4"
          >
            <div className="w-full max-w-md rounded-2xl bg-white border border-slate-200 shadow-2xl p-5 space-y-4">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-full bg-slate-200 text-slate-800 flex items-center justify-center shrink-0">
                  <ShieldAlert className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">Suspend Shop</h3>
                  <p className="text-xs text-slate-500">
                    {detail.name} · Restricts new bills, payments, and business operations.
                  </p>
                </div>
              </div>

              <label className="block text-xs font-bold text-slate-700">
                Suspension Reason (required)
                <textarea
                  rows={2}
                  data-testid="suspend-reason-input"
                  value={suspendReason}
                  onChange={e => setSuspendReason(e.target.value)}
                  placeholder="Enter reason for suspension..."
                  className="mt-1 w-full p-2.5 rounded-xl border border-slate-300 font-normal"
                />
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <label className="font-bold text-slate-700">
                  Effective Date
                  <input
                    type="date"
                    value={suspendEffective}
                    onChange={e => setSuspendEffective(e.target.value)}
                    className="mt-1 w-full h-10 px-3 rounded-xl border border-slate-300 font-normal"
                  />
                </label>
                <label className="font-bold text-slate-700">
                  Expiry Date (optional)
                  <input
                    type="date"
                    value={suspendExpiry}
                    onChange={e => setSuspendExpiry(e.target.value)}
                    className="mt-1 w-full h-10 px-3 rounded-xl border border-slate-300 font-normal"
                  />
                </label>
              </div>

              <label className="block text-xs font-bold text-slate-700">
                Additional Internal Notes (optional)
                <textarea
                  rows={2}
                  value={suspendNotes}
                  onChange={e => setSuspendNotes(e.target.value)}
                  placeholder="Internal notes (not visible to shop owner)..."
                  className="mt-1 w-full p-2.5 rounded-xl border border-slate-300 font-normal"
                />
              </label>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setSuspendOpen(false)}
                  className="h-10 rounded-xl border border-slate-300 text-xs font-bold text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  data-testid="confirm-suspension-btn"
                  disabled={busy === 'suspend'}
                  onClick={handleConfirmSuspend}
                  className="h-10 rounded-xl bg-slate-900 text-white text-xs font-bold disabled:opacity-50"
                >
                  {busy === 'suspend' ? 'Suspending…' : 'Confirm Suspension'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Test Shop Toggle Confirmation Modal */}
        {pendingTestConfirm !== null && (
          <div
            role="dialog"
            aria-modal="true"
            data-testid="test-shop-confirm-modal"
            className="fixed inset-0 z-[60] bg-slate-900/60 flex items-center justify-center p-4"
          >
            <div className="w-full max-w-md rounded-2xl bg-white border border-slate-200 shadow-2xl p-5 space-y-4">
              <h3 className="text-base font-bold text-slate-900">
                {pendingTestConfirm ? 'Enable Test Shop Mode?' : 'Disable Test Shop Mode?'}
              </h3>
              <p className="text-xs text-slate-600">
                {pendingTestConfirm
                  ? 'Enabling Test Shop mode unlocks all 12 application features and bypasses subscription usage limits, regardless of the assigned plan. Click Save shop settings afterwards to persist.'
                  : 'Disabling Test Shop mode immediately restores normal subscription plan restrictions, usage limits, and admin feature overrides. Click Save shop settings afterwards to persist.'}
              </p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setPendingTestConfirm(null)}
                  className="h-10 rounded-xl border border-slate-300 text-xs font-bold text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  data-testid="test-shop-confirm-btn"
                  onClick={() => {
                    setIsTest(pendingTestConfirm);
                    setPendingTestConfirm(null);
                  }}
                  className="h-10 rounded-xl bg-indigo-700 text-white text-xs font-bold"
                >
                  {pendingTestConfirm ? 'Enable Test Mode' : 'Disable Test Mode'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Document Zoom Lightbox */}
        {zoom && (
          <div
            className="fixed inset-0 z-[70] bg-black/90 flex items-center justify-center p-4"
            onClick={() => setZoom(null)}
          >
            <img src={zoom} alt="Document" className="max-w-full max-h-full object-contain" />
          </div>
        )}
      </div>
    </div>
  );
};
