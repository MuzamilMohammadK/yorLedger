import { test } from 'node:test';
import assert from 'node:assert';
import {
  derivePinMaterial,
  getAppLockStorageKey,
  getLockoutDurationMs,
  shouldLockOnInactivity,
  shouldLockOnLifecycle,
  validatePinFormat,
  verifyPinMaterial
} from '../src/lib/appLockCore.ts';

test('PIN validation enforces digits only and exact 4 or 6 digit length', () => {
  assert.strictEqual(validatePinFormat('1234', 4), null);
  assert.strictEqual(validatePinFormat('123456', 6), null);
  assert.ok(validatePinFormat('123', 4));
  assert.ok(validatePinFormat('12345', 6));
  assert.ok(validatePinFormat('12ab', 4));
  assert.ok(validatePinFormat('', 4));
});

test('PBKDF2 PIN derivation uses unique random salt and verifies without plaintext storage', async () => {
  const m1 = await derivePinMaterial('4829');
  const m2 = await derivePinMaterial('4829');
  assert.notStrictEqual(m1.saltB64, m2.saltB64);
  assert.notStrictEqual(m1.hashB64, m2.hashB64);
  assert.ok(!m1.hashB64.includes('4829'));

  assert.strictEqual(await verifyPinMaterial('4829', m1.saltB64, m1.hashB64), true);
  assert.strictEqual(await verifyPinMaterial('4829', m2.saltB64, m2.hashB64), true);
  assert.strictEqual(await verifyPinMaterial('0000', m1.saltB64, m1.hashB64), false);
});

test('progressive lockout schedule enforces delays after 5 failed attempts', () => {
  assert.strictEqual(getLockoutDurationMs(0), 0);
  assert.strictEqual(getLockoutDurationMs(4), 0);
  assert.strictEqual(getLockoutDurationMs(5), 30_000);
  assert.strictEqual(getLockoutDurationMs(6), 60_000);
  assert.strictEqual(getLockoutDurationMs(7), 120_000);
  assert.strictEqual(getLockoutDurationMs(8), 300_000);
  assert.strictEqual(getLockoutDurationMs(12), 300_000);
});

test('lifecycle and inactivity lock rules handle Immediate, 30s, 1m, 5m, 10m, 15m accurately', () => {
  const base = 1_700_000_000_000;
  const timeouts = [30_000, 60_000, 300_000, 600_000, 900_000] as const;

  // Immediate mode locks on any background/reload when enabled
  assert.strictEqual(
    shouldLockOnLifecycle({ enabled: true, locked: false, timeoutMs: 0, lastBackgroundAtMs: base, nowMs: base + 100 }),
    true
  );
  assert.strictEqual(
    shouldLockOnLifecycle({ enabled: true, locked: false, timeoutMs: 0, lastBackgroundAtMs: null, nowMs: base, isReload: true }),
    true
  );

  for (const t of timeouts) {
    // Return before expiry -> remains unlocked
    assert.strictEqual(
      shouldLockOnLifecycle({ enabled: true, locked: false, timeoutMs: t, lastBackgroundAtMs: base, nowMs: base + t - 1000 }),
      false
    );
    // Return at/after expiry -> locks
    assert.strictEqual(
      shouldLockOnLifecycle({ enabled: true, locked: false, timeoutMs: t, lastBackgroundAtMs: base, nowMs: base + t }),
      true
    );
    // Foreground inactivity
    assert.strictEqual(
      shouldLockOnInactivity({ enabled: true, locked: false, timeoutMs: t, lastActivityAtMs: base, nowMs: base + t - 500 }),
      false
    );
    assert.strictEqual(
      shouldLockOnInactivity({ enabled: true, locked: false, timeoutMs: t, lastActivityAtMs: base, nowMs: base + t }),
      true
    );
  }

  // Disabled never locks
  assert.strictEqual(
    shouldLockOnLifecycle({ enabled: false, locked: false, timeoutMs: 0, lastBackgroundAtMs: base, nowMs: base + 1000 }),
    false
  );
});

test('storage keys are isolated per user and per shop', () => {
  const k1 = getAppLockStorageKey('user-1', 'shop-a');
  const k2 = getAppLockStorageKey('user-1', 'shop-b');
  const k3 = getAppLockStorageKey('user-2', 'shop-a');
  assert.notStrictEqual(k1, k2);
  assert.notStrictEqual(k1, k3);
  assert.notStrictEqual(k2, k3);
});
