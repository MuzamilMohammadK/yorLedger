import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  FEATURE_IDS,
  SUBSCRIPTION_PLANS,
  computeFeatureEntitlements,
  entitlementsToFlags,
  normalizePlanId,
} from '../subscriptions.js';

test('functions entitlement resolver handles all 12 feature IDs and overrides deterministically', () => {
  const planId = normalizePlanId('FREE');
  assert.equal(planId, 'FREE');

  const initial = computeFeatureEntitlements(planId, {});
  assert.equal(Object.keys(initial).length, FEATURE_IDS.length);
  assert.equal(initial.ocr_scan.effective_enabled, false);
  assert.equal(initial.stock_tally.effective_enabled, true);

  const forcedOn = computeFeatureEntitlements(planId, { ocr_scan: true }, initial, 'admin-1', '2026-12-19T00:00:00Z');
  assert.equal(forcedOn.ocr_scan.admin_override, true);
  assert.equal(forcedOn.ocr_scan.effective_enabled, true);
  assert.equal(entitlementsToFlags(forcedOn).ocr_scan, true);

  const reset = computeFeatureEntitlements(planId, { ocr_scan: null }, forcedOn, 'admin-1', '2026-12-19T00:01:00Z');
  assert.equal(reset.ocr_scan.admin_override, null);
  assert.equal(reset.ocr_scan.effective_enabled, SUBSCRIPTION_PLANS.FREE.entitlements.ocr_scan);
  assert.equal(entitlementsToFlags(reset).ocr_scan, false);
});
