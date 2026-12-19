import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  FEATURE_CATALOG,
  FEATURE_IDS,
  SUBSCRIPTION_PLANS,
  buildDefaultSubscription,
  computeFeatureEntitlements,
  entitlementsToFlags,
  getEffectiveUsageLimits,
  isFeatureEnabledForShop,
  isValidFeatureId,
  resolveEffectiveFeatureAccess,
} from '../subscriptions.js';

describe('Subscription plans and feature entitlements', () => {
  it('defines 4 configurable plans and 12 features', () => {
    assert.deepEqual(Object.keys(SUBSCRIPTION_PLANS), ['FREE', 'PRO', 'PREMIUM', 'ENTERPRISE']);
    assert.equal(FEATURE_CATALOG.length, 12);
    assert.equal(FEATURE_IDS.length, 12);
  });

  it('never silently enables premium features on FREE plan', () => {
    const entitlements = computeFeatureEntitlements('FREE', {});
    assert.equal(entitlements.ocr_scan.plan_enabled, false);
    assert.equal(entitlements.ocr_scan.effective_enabled, false);
    assert.equal(entitlements.data_export.effective_enabled, false);
    assert.equal(entitlements.advanced_analytics.effective_enabled, false);
  });

  it('applies explicit admin overrides over plan defaults', () => {
    const entitlements = computeFeatureEntitlements('FREE', {
      ocr_scan: true,
      stock_management: false,
    });
    assert.equal(entitlements.ocr_scan.plan_enabled, false);
    assert.equal(entitlements.ocr_scan.admin_override, true);
    assert.equal(entitlements.ocr_scan.effective_enabled, true);

    assert.equal(entitlements.stock_management.plan_enabled, true);
    assert.equal(entitlements.stock_management.admin_override, false);
    assert.equal(entitlements.stock_management.effective_enabled, false);

    const flags = entitlementsToFlags(entitlements);
    assert.equal(flags.ocr_scan, true);
    assert.equal(flags.stock_management, false);
  });

  it('denies all features when shop is SUSPENDED, REJECTED, or subscription EXPIRED', () => {
    const proEntitlements = computeFeatureEntitlements('PRO', {});
    const activeSub = buildDefaultSubscription('PRO', { subscription_status: 'ACTIVE' });
    const expiredSub = buildDefaultSubscription('PRO', { subscription_status: 'EXPIRED' });

    assert.equal(
      isFeatureEnabledForShop(
        { status: 'APPROVED', plan: 'PRO', subscription: activeSub, feature_entitlements: proEntitlements },
        'ocr_scan'
      ),
      true
    );
    assert.equal(
      isFeatureEnabledForShop(
        { status: 'SUSPENDED', plan: 'PRO', subscription: activeSub, feature_entitlements: proEntitlements },
        'ocr_scan'
      ),
      false
    );
    assert.equal(
      isFeatureEnabledForShop(
        { status: 'REJECTED', plan: 'PRO', subscription: activeSub, feature_entitlements: proEntitlements },
        'ocr_scan'
      ),
      false
    );
    assert.equal(
      isFeatureEnabledForShop(
        { status: 'APPROVED', plan: 'PRO', subscription: expiredSub, feature_entitlements: proEntitlements },
        'ocr_scan'
      ),
      false
    );
  });

  it('unlocks all 12 features and bypasses limits for approved test shops, and restores plan restrictions when disabled', () => {
    const freeOverrides = { ocr_scan: false, data_export: false };
    const testEntitlements = computeFeatureEntitlements('FREE', freeOverrides, null, 'admin', '2026-12-19T00:00:00Z', true);
    const expiredSub = buildDefaultSubscription('FREE', { subscription_status: 'EXPIRED' });

    const testShop = {
      status: 'APPROVED',
      is_test_shop: true,
      plan: 'FREE',
      subscription: expiredSub,
      feature_entitlements: testEntitlements,
      feature_overrides: freeOverrides,
    };

    for (const fid of FEATURE_IDS) {
      assert.equal(isFeatureEnabledForShop(testShop, fid), true, `Expected ${fid} enabled for test shop`);
    }
    assert.deepEqual(getEffectiveUsageLimits(testShop), {
      max_bills_per_month: null,
      max_parties: null,
      max_stock_items: null,
    });

    // Suspended or pending test shop remains restricted
    assert.equal(isFeatureEnabledForShop({ ...testShop, status: 'SUSPENDED' }, 'ocr_scan'), false);
    assert.equal(isFeatureEnabledForShop({ ...testShop, status: 'PENDING' }, 'ocr_scan'), false);

    // Disabling test mode immediately restores FREE plan + override restrictions
    const restoredEntitlements = computeFeatureEntitlements('FREE', { ocr_scan: null }, testEntitlements, 'admin', '2026-12-19T00:01:00Z', false);
    const normalShop = {
      status: 'APPROVED',
      is_test_shop: false,
      plan: 'FREE',
      subscription: buildDefaultSubscription('FREE'),
      feature_entitlements: restoredEntitlements,
    };
    assert.equal(isFeatureEnabledForShop(normalShop, 'ocr_scan'), false);
    assert.equal(isFeatureEnabledForShop(normalShop, 'data_export'), false);
    assert.equal(getEffectiveUsageLimits(normalShop).max_bills_per_month, 150);
  });

  it('independently disables and re-enables stock_tally while preserving stock_management', () => {
    const disabledTally = computeFeatureEntitlements('PRO', { stock_tally: false });
    const shopDisabled = {
      status: 'APPROVED',
      plan: 'PRO',
      subscription: buildDefaultSubscription('PRO'),
      feature_entitlements: disabledTally,
    };
    assert.equal(isFeatureEnabledForShop(shopDisabled, 'stock_tally'), false);
    assert.equal(isFeatureEnabledForShop(shopDisabled, 'stock_management'), true);

    const reenabledTally = computeFeatureEntitlements('PRO', { stock_tally: true }, disabledTally);
    const shopEnabled = {
      ...shopDisabled,
      feature_entitlements: reenabledTally,
    };
    assert.equal(isFeatureEnabledForShop(shopEnabled, 'stock_tally'), true);
    assert.equal(isFeatureEnabledForShop(shopEnabled, 'stock_management'), true);
  });

  it('follows the 4-case subscription precedence matrix and ENABLED -> DISABLED -> ENABLED lifecycle', () => {
    // 1. Plan Enabled (FREE stock_tally) + Admin override null -> Enabled
    const freeInherit = computeFeatureEntitlements('FREE', { stock_tally: null, ocr_scan: null });
    assert.equal(freeInherit.stock_tally.effective_enabled, true);

    // 2. Plan Disabled (FREE ocr_scan) + Admin override null -> Disabled
    assert.equal(freeInherit.ocr_scan.effective_enabled, false);

    // 3. Plan Enabled (FREE stock_tally) + Admin override false -> Disabled
    const tallyDisabled = computeFeatureEntitlements('FREE', { stock_tally: false }, freeInherit);
    assert.equal(tallyDisabled.stock_tally.effective_enabled, false);
    assert.equal(
      isFeatureEnabledForShop({ status: 'APPROVED', plan: 'FREE', feature_entitlements: tallyDisabled }, 'stock_tally'),
      false
    );

    // 4. Plan Disabled (FREE ocr_scan) + Admin override true -> Enabled
    const ocrEnabled = computeFeatureEntitlements('FREE', { ocr_scan: true }, freeInherit);
    assert.equal(ocrEnabled.ocr_scan.effective_enabled, true);
    assert.equal(
      isFeatureEnabledForShop({ status: 'APPROVED', plan: 'FREE', feature_entitlements: ocrEnabled }, 'ocr_scan'),
      true
    );

    // Full lifecycle on FREE: ENABLED (default) -> DISABLED (override false) -> ENABLED (override null or true)
    const step1 = computeFeatureEntitlements('FREE', {});
    assert.equal(isFeatureEnabledForShop({ status: 'APPROVED', plan: 'FREE', feature_entitlements: step1 }, 'stock_tally'), true);

    const step2 = computeFeatureEntitlements('FREE', { stock_tally: false }, step1);
    assert.equal(isFeatureEnabledForShop({ status: 'APPROVED', plan: 'FREE', feature_entitlements: step2 }, 'stock_tally'), false);

    const step3 = computeFeatureEntitlements('FREE', { stock_tally: null }, step2);
    assert.equal(isFeatureEnabledForShop({ status: 'APPROVED', plan: 'FREE', feature_entitlements: step3 }, 'stock_tally'), true);
  });

  it('validates all 12 feature IDs, rejects invalid IDs, and handles missing legacy fields safely', () => {
    for (const fid of FEATURE_IDS) {
      assert.equal(isValidFeatureId(fid), true);
      assert.equal(resolveEffectiveFeatureAccess(true, null, false), true);
      assert.equal(resolveEffectiveFeatureAccess(false, null, false), false);
      assert.equal(resolveEffectiveFeatureAccess(false, true, false), true);
      assert.equal(resolveEffectiveFeatureAccess(true, false, false), false);
      assert.equal(resolveEffectiveFeatureAccess(false, false, true), true);

      // Legacy shop with missing feature_entitlements / feature_overrides / feature_flags falls back to plan default
      const legacyFreeShop = { status: 'APPROVED', plan: 'FREE' };
      assert.equal(
        isFeatureEnabledForShop(legacyFreeShop, fid),
        SUBSCRIPTION_PLANS.FREE.entitlements[fid]
      );
    }

    assert.equal(isValidFeatureId('unknown_feature'), false);
    assert.equal(isValidFeatureId(''), false);
    assert.equal(isValidFeatureId(null), false);
  });
});
