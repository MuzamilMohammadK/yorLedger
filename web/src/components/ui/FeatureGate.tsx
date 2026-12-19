import React, { useEffect } from 'react';
import { Lock } from 'lucide-react';
import { FEATURE_DISABLED_MESSAGE, FeatureId, getPlanConfig, isFeatureEnabledForShop } from '@yorbalance/shared';
import { useAuth } from '../../context/AuthContext';

export function useFeature(featureId: FeatureId): boolean {
  const { shop, loading } = useAuth();
  const enabled = !loading && isFeatureEnabledForShop(shop, featureId);

  useEffect(() => {
    if (!import.meta.env.DEV || featureId !== 'stock_tally') return;
    const ent = shop?.feature_entitlements?.stock_tally;
    const planEnabled = ent?.plan_enabled ?? getPlanConfig(shop?.subscription?.plan_id ?? shop?.plan).entitlements.stock_tally;
    const adminOverride = ent?.admin_override ?? shop?.feature_overrides?.stock_tally ?? null;
    console.table({
      shopId: shop?.id ?? null,
      featureId: 'stock_tally',
      planEnabled,
      adminOverride,
      effectiveEnabled: enabled,
      featureFlag: shop?.feature_flags?.stock_tally ?? null,
      isTestShop: Boolean(shop?.is_test_shop),
      entitlementLoading: loading,
    });
  }, [shop, loading, featureId, enabled]);

  return enabled;
}

export const FeatureBlockedNotice: React.FC<{ title?: string }> = ({ title }) => (
  <div
    role="status"
    data-testid="feature-blocked-notice"
    className="rounded-2xl border border-amber-200 bg-amber-50 p-6 text-center space-y-2 max-w-lg mx-auto my-6"
  >
    <div className="w-11 h-11 rounded-full bg-amber-100 text-amber-800 flex items-center justify-center mx-auto">
      <Lock className="w-5 h-5" />
    </div>
    {title && <h3 className="text-base font-bold text-slate-900">{title}</h3>}
    <p className="text-sm font-semibold text-amber-950">{FEATURE_DISABLED_MESSAGE}</p>
  </div>
);

export const FeatureGate: React.FC<{
  feature: FeatureId;
  title?: string;
  children: React.ReactNode;
}> = ({ feature, title, children }) => {
  const enabled = useFeature(feature);
  if (!enabled) {
    return <FeatureBlockedNotice title={title} />;
  }
  return <>{children}</>;
};
