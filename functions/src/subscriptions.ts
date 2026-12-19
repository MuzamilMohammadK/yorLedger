export type PlanId = 'FREE' | 'PRO' | 'PREMIUM' | 'ENTERPRISE';
export type BillingPeriod = 'MONTHLY' | 'ANNUAL' | 'TRIAL' | 'CUSTOM';
export type SubscriptionStatus = 'ACTIVE' | 'TRIAL' | 'EXPIRED' | 'CANCELLED';

export const VALID_PLAN_IDS: readonly PlanId[] = ['FREE', 'PRO', 'PREMIUM', 'ENTERPRISE'];
export const VALID_BILLING_PERIODS: readonly BillingPeriod[] = ['MONTHLY', 'ANNUAL', 'TRIAL', 'CUSTOM'];
export const VALID_SUBSCRIPTION_STATUSES: readonly SubscriptionStatus[] = ['ACTIVE', 'TRIAL', 'EXPIRED', 'CANCELLED'];

export const FEATURE_IDS = [
  'ocr_scan',
  'stock_management',
  'stock_tally',
  'whatsapp_share',
  'advanced_reports',
  'gst_reports',
  'customer_outstanding',
  'supplier_outstanding',
  'advanced_ledger',
  'job_work_billing',
  'data_export',
  'advanced_analytics',
] as const;

export type FeatureId = (typeof FEATURE_IDS)[number];

export interface UsageLimits {
  max_bills_per_month: number | null;
  max_parties: number | null;
  max_stock_items: number | null;
}

export interface SubscriptionPlanConfig {
  id: PlanId;
  name: string;
  trial_days: number;
  usage_limits: UsageLimits;
  entitlements: Record<FeatureId, boolean>;
}

export interface ShopSubscription {
  plan_id: PlanId;
  plan_name: string;
  billing_period: BillingPeriod;
  start_date: string;
  expiry_date: string | null;
  subscription_status: SubscriptionStatus;
  manually_assigned: boolean;
  trial_days: number;
  usage_limits: UsageLimits;
  updated_at?: string | null;
  updated_by?: string | null;
}

export interface FeatureEntitlementState {
  feature_id: FeatureId;
  plan_enabled: boolean;
  admin_override: boolean | null;
  effective_enabled: boolean;
  updated_at?: string | null;
  updated_by?: string | null;
}

export const SUBSCRIPTION_PLANS: Record<PlanId, SubscriptionPlanConfig> = {
  FREE: {
    id: 'FREE',
    name: 'Free',
    trial_days: 0,
    usage_limits: { max_bills_per_month: 150, max_parties: 100, max_stock_items: 50 },
    entitlements: {
      ocr_scan: false,
      stock_management: true,
      stock_tally: true,
      whatsapp_share: true,
      advanced_reports: false,
      gst_reports: true,
      customer_outstanding: true,
      supplier_outstanding: true,
      advanced_ledger: false,
      job_work_billing: true,
      data_export: false,
      advanced_analytics: false,
    },
  },
  PRO: {
    id: 'PRO',
    name: 'Pro',
    trial_days: 14,
    usage_limits: { max_bills_per_month: 1500, max_parties: 1000, max_stock_items: 500 },
    entitlements: {
      ocr_scan: true,
      stock_management: true,
      stock_tally: true,
      whatsapp_share: true,
      advanced_reports: true,
      gst_reports: true,
      customer_outstanding: true,
      supplier_outstanding: true,
      advanced_ledger: true,
      job_work_billing: true,
      data_export: false,
      advanced_analytics: false,
    },
  },
  PREMIUM: {
    id: 'PREMIUM',
    name: 'Premium',
    trial_days: 14,
    usage_limits: { max_bills_per_month: 10000, max_parties: 5000, max_stock_items: 2500 },
    entitlements: {
      ocr_scan: true,
      stock_management: true,
      stock_tally: true,
      whatsapp_share: true,
      advanced_reports: true,
      gst_reports: true,
      customer_outstanding: true,
      supplier_outstanding: true,
      advanced_ledger: true,
      job_work_billing: true,
      data_export: true,
      advanced_analytics: true,
    },
  },
  ENTERPRISE: {
    id: 'ENTERPRISE',
    name: 'Enterprise',
    trial_days: 30,
    usage_limits: { max_bills_per_month: null, max_parties: null, max_stock_items: null },
    entitlements: {
      ocr_scan: true,
      stock_management: true,
      stock_tally: true,
      whatsapp_share: true,
      advanced_reports: true,
      gst_reports: true,
      customer_outstanding: true,
      supplier_outstanding: true,
      advanced_ledger: true,
      job_work_billing: true,
      data_export: true,
      advanced_analytics: true,
    },
  },
};

export function normalizePlanId(plan?: string | null): PlanId {
  const upper = String(plan ?? 'FREE').trim().toUpperCase();
  if (upper === 'PRO' || upper === 'PREMIUM' || upper === 'ENTERPRISE') return upper;
  return 'FREE';
}

export function computeFeatureEntitlements(
  planId: PlanId,
  overrides: Partial<Record<FeatureId, boolean | null>> = {},
  existing?: Partial<Record<FeatureId, FeatureEntitlementState>> | null,
  actor?: string | null,
  nowIso?: string | null,
  isTestShop = false
): Record<FeatureId, FeatureEntitlementState> {
  const plan = SUBSCRIPTION_PLANS[planId];
  const result = {} as Record<FeatureId, FeatureEntitlementState>;

  for (const id of FEATURE_IDS) {
    const planEnabled = Boolean(plan.entitlements[id]);
    const rawOverride = overrides[id];
    const adminOverride: boolean | null = typeof rawOverride === 'boolean' ? rawOverride : null;
    const effectiveEnabled = isTestShop ? true : (adminOverride !== null ? adminOverride : planEnabled);
    const prev = existing?.[id];
    const changed =
      !prev ||
      prev.plan_enabled !== planEnabled ||
      prev.admin_override !== adminOverride ||
      prev.effective_enabled !== effectiveEnabled;

    result[id] = {
      feature_id: id,
      plan_enabled: planEnabled,
      admin_override: adminOverride,
      effective_enabled: effectiveEnabled,
      updated_at: changed ? (nowIso ?? new Date().toISOString()) : (prev?.updated_at ?? null),
      updated_by: changed ? (actor ?? null) : (prev?.updated_by ?? null),
    };
  }
  return result;
}

export function entitlementsToFlags(entitlements: Record<FeatureId, FeatureEntitlementState>): Record<FeatureId, boolean> {
  const flags = {} as Record<FeatureId, boolean>;
  for (const id of FEATURE_IDS) {
    flags[id] = entitlements[id].effective_enabled;
  }
  return flags;
}
