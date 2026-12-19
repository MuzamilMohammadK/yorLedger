export type PlanId = 'FREE' | 'PRO' | 'PREMIUM' | 'ENTERPRISE';

export type BillingPeriod = 'MONTHLY' | 'ANNUAL' | 'TRIAL' | 'CUSTOM';

export type SubscriptionStatus = 'ACTIVE' | 'TRIAL' | 'EXPIRED' | 'CANCELLED';

export type FeatureId =
  | 'ocr_scan'
  | 'stock_management'
  | 'stock_tally'
  | 'whatsapp_share'
  | 'advanced_reports'
  | 'gst_reports'
  | 'customer_outstanding'
  | 'supplier_outstanding'
  | 'advanced_ledger'
  | 'job_work_billing'
  | 'data_export'
  | 'advanced_analytics';

export interface FeatureDefinition {
  id: FeatureId;
  name: string;
  description: string;
  category: 'Billing' | 'Stock' | 'Reports' | 'Sharing';
  allow_admin_override: boolean;
}

export interface UsageLimits {
  max_bills_per_month: number | null;
  max_parties: number | null;
  max_stock_items: number | null;
}

export interface SubscriptionPlanConfig {
  id: PlanId;
  name: string;
  description: string;
  monthly_price_inr: number;
  annual_price_inr: number;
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

export const FEATURE_CATALOG: readonly FeatureDefinition[] = [
  {
    id: 'ocr_scan',
    name: 'OCR Bill Scanning',
    description: 'Scan paper bills, cheques, and payment screenshots using OCR.',
    category: 'Billing',
    allow_admin_override: true,
  },
  {
    id: 'stock_management',
    name: 'Stock Management',
    description: 'Track stock movements, opening balances, and polishing batches.',
    category: 'Stock',
    allow_admin_override: true,
  },
  {
    id: 'stock_tally',
    name: 'Stock & Tally',
    description: 'Reconcile physical stock, HSN balances, and tally equations.',
    category: 'Stock',
    allow_admin_override: true,
  },
  {
    id: 'whatsapp_share',
    name: 'WhatsApp PDF Sharing',
    description: 'Share invoices, payment reminders, and statements on WhatsApp.',
    category: 'Sharing',
    allow_admin_override: true,
  },
  {
    id: 'advanced_reports',
    name: 'Advanced Reports',
    description: 'Access partner ledgers, detailed sales/purchase breakdowns, and filters.',
    category: 'Reports',
    allow_admin_override: true,
  },
  {
    id: 'gst_reports',
    name: 'GST Reports',
    description: 'Generate GSTR-1, ITC, and net GST payable summaries.',
    category: 'Reports',
    allow_admin_override: true,
  },
  {
    id: 'customer_outstanding',
    name: 'Customer Outstanding',
    description: 'Track customer receivables, overdue bills, and collection reminders.',
    category: 'Billing',
    allow_admin_override: true,
  },
  {
    id: 'supplier_outstanding',
    name: 'Supplier Outstanding',
    description: 'Track supplier payables, purchase dues, and outgoing payments.',
    category: 'Billing',
    allow_admin_override: true,
  },
  {
    id: 'advanced_ledger',
    name: 'Advanced Ledger',
    description: 'Full party-wise statement view, running balances, and multi-mode entry.',
    category: 'Billing',
    allow_admin_override: true,
  },
  {
    id: 'job_work_billing',
    name: 'Job Work Billing',
    description: 'Create and track weaver/artisan job work bills and settlements.',
    category: 'Billing',
    allow_admin_override: true,
  },
  {
    id: 'data_export',
    name: 'Data Export',
    description: 'Export CSV/PDF ledgers, GST reports, and bulk bill bundles.',
    category: 'Reports',
    allow_admin_override: true,
  },
  {
    id: 'advanced_analytics',
    name: 'Advanced Analytics',
    description: 'View business trends, cashflow insights, and performance charts.',
    category: 'Reports',
    allow_admin_override: true,
  },
] as const;

export const FEATURE_IDS: readonly FeatureId[] = FEATURE_CATALOG.map(f => f.id);

export function isValidFeatureId(id: unknown): id is FeatureId {
  return typeof id === 'string' && (FEATURE_IDS as readonly string[]).includes(id);
}

/**
 * Single centralized formula for effective feature access:
 * effective_enabled = isTestShop ? true : (admin_override !== null ? admin_override : plan_enabled)
 */
export function resolveEffectiveFeatureAccess(
  planEnabled: boolean,
  adminOverride: boolean | null | undefined,
  isTestShop = false
): boolean {
  if (isTestShop) return true;
  if (adminOverride === true) return true;
  if (adminOverride === false) return false;
  return Boolean(planEnabled);
}

export const SUBSCRIPTION_PLANS: Record<PlanId, SubscriptionPlanConfig> = {
  FREE: {
    id: 'FREE',
    name: 'Free',
    description: 'Core billing, parties, dues, and basic GST summaries for small shops.',
    monthly_price_inr: 0,
    annual_price_inr: 0,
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
    description: 'Growing saree & silk shops with OCR scanning, tally, and full ledger.',
    monthly_price_inr: 499,
    annual_price_inr: 4990,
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
    description: 'Full-featured suite with CSV/PDF data exports and advanced analytics.',
    monthly_price_inr: 999,
    annual_price_inr: 9990,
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
    description: 'Unlimited scale, priority support, and custom commercial limits.',
    monthly_price_inr: 2499,
    annual_price_inr: 24990,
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

export function getPlanConfig(plan?: string | null): SubscriptionPlanConfig {
  return SUBSCRIPTION_PLANS[normalizePlanId(plan)];
}

/**
 * Computes effective feature entitlements from a plan, explicit admin overrides, and test-shop status.
 * Explicit admin overrides (boolean) take precedence over plan defaults; null/undefined inherits plan default.
 * When isTestShop is true, effective_enabled is true for all features while preserving plan_enabled and admin_override.
 */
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
    const effectiveEnabled = resolveEffectiveFeatureAccess(planEnabled, adminOverride, isTestShop);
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

export function buildDefaultSubscription(
  planId: PlanId,
  opts?: Partial<ShopSubscription> & { actor?: string | null }
): ShopSubscription {
  const cfg = SUBSCRIPTION_PLANS[planId];
  const today = new Date().toISOString().slice(0, 10);
  return {
    plan_id: planId,
    plan_name: cfg.name,
    billing_period: opts?.billing_period ?? 'MONTHLY',
    start_date: opts?.start_date ?? today,
    expiry_date: opts?.expiry_date ?? null,
    subscription_status: opts?.subscription_status ?? 'ACTIVE',
    manually_assigned: opts?.manually_assigned ?? true,
    trial_days: typeof opts?.trial_days === 'number' ? opts.trial_days : cfg.trial_days,
    usage_limits: opts?.usage_limits ?? { ...cfg.usage_limits },
    updated_at: opts?.updated_at ?? new Date().toISOString(),
    updated_by: opts?.updated_by ?? opts?.actor ?? null,
  };
}

export function isFeatureEnabledForShop(
  shop: {
    status?: string | null;
    is_test_shop?: boolean | null;
    plan?: string | null;
    subscription?: Partial<ShopSubscription> | null;
    feature_entitlements?: Partial<Record<FeatureId, Partial<FeatureEntitlementState>>> | null;
    feature_overrides?: Partial<Record<FeatureId, boolean | null>> | null;
    feature_flags?: Record<string, boolean> | null;
  } | null | undefined,
  featureId: FeatureId
): boolean {
  if (!shop || shop.status !== 'APPROVED') return false;
  if (shop.is_test_shop === true) return true;
  if (shop.subscription?.subscription_status === 'EXPIRED' || shop.subscription?.subscription_status === 'CANCELLED') {
    return false;
  }
  const ent = shop.feature_entitlements?.[featureId];
  if (ent) {
    if (ent.admin_override === true) return true;
    if (ent.admin_override === false) return false;
    if (typeof ent.effective_enabled === 'boolean') {
      return ent.effective_enabled;
    }
  }
  const ov = shop.feature_overrides?.[featureId];
  if (ov === true) return true;
  if (ov === false) return false;
  if (shop.feature_flags && typeof shop.feature_flags[featureId] === 'boolean') {
    return shop.feature_flags[featureId];
  }
  return Boolean(getPlanConfig(shop.subscription?.plan_id ?? shop.plan).entitlements[featureId]);
}

export function getEffectiveUsageLimits(shop: {
  is_test_shop?: boolean | null;
  plan?: string | null;
  subscription?: Partial<ShopSubscription> | null;
} | null | undefined): UsageLimits {
  if (shop?.is_test_shop === true) {
    return { max_bills_per_month: null, max_parties: null, max_stock_items: null };
  }
  const limits = shop?.subscription?.usage_limits ?? getPlanConfig(shop?.subscription?.plan_id ?? shop?.plan).usage_limits;
  return { ...limits };
}

export const FEATURE_DISABLED_MESSAGE =
  'This feature is not available in your current plan. Contact your administrator.';
