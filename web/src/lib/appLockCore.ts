export type PinLength = 4 | 6;

export type LockTimeoutMs = 0 | 30000 | 60000 | 300000 | 600000 | 900000;

export const LOCK_TIMEOUT_OPTIONS: Array<{ value: LockTimeoutMs; label: string }> = [
  { value: 0, label: 'Immediately' },
  { value: 30000, label: 'After 30 seconds' },
  { value: 60000, label: 'After 1 minute' },
  { value: 300000, label: 'After 5 minutes' },
  { value: 600000, label: 'After 10 minutes' },
  { value: 900000, label: 'After 15 minutes' }
];

export interface AppLockStorageRecord {
  version: 1;
  enabled: boolean;
  pinLength: PinLength;
  lockTimeoutMs: LockTimeoutMs;
  biometricEnabled: boolean;
  saltB64: string;
  hashB64: string;
  failedAttempts: number;
  lockoutUntilMs: number | null;
  lastBackgroundAtMs: number | null;
  locked: boolean;
  updatedAt: string;
}

const PBKDF2_ITERATIONS = 210_000;

function toBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function fromBase64(b64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(b64, 'base64'));
  }
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

export function getAppLockStorageKey(uid: string, shopId?: string | null): string {
  const cleanUid = String(uid || '').trim();
  const cleanShop = String(shopId || 'no-shop').trim();
  return `yorledger_applock_v1_${cleanUid}_${cleanShop}`;
}

export function validatePinFormat(pin: string, expectedLength: PinLength): string | null {
  const clean = String(pin ?? '');
  if (!/^\d+$/.test(clean)) {
    return 'PIN must contain digits only.';
  }
  if (clean.length !== expectedLength) {
    return `Enter a complete ${expectedLength}-digit PIN.`;
  }
  return null;
}

async function pbkdf2Sha256(pin: string, salt: Uint8Array): Promise<Uint8Array> {
  const enc = new TextEncoder();
  const keyMaterial = await globalThis.crypto.subtle.importKey(
    'raw',
    enc.encode(pin),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const saltCopy = new Uint8Array(salt);
  const bits = await globalThis.crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltCopy,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256'
    },
    keyMaterial,
    256
  );
  return new Uint8Array(bits);
}

export async function derivePinMaterial(pin: string): Promise<{ saltB64: string; hashB64: string }> {
  const salt = new Uint8Array(16);
  globalThis.crypto.getRandomValues(salt);
  const derived = await pbkdf2Sha256(pin, salt);
  return {
    saltB64: toBase64(salt),
    hashB64: toBase64(derived)
  };
}

export async function verifyPinMaterial(pin: string, saltB64: string, hashB64: string): Promise<boolean> {
  if (!pin || !saltB64 || !hashB64) return false;
  try {
    const salt = fromBase64(saltB64);
    const expected = fromBase64(hashB64);
    const actual = await pbkdf2Sha256(pin, salt);
    return constantTimeEqual(actual, expected);
  } catch {
    return false;
  }
}

/**
 * Progressive lockout schedule:
 * - < 5 failures: 0 ms
 * - 5 failures: 30s
 * - 6 failures: 60s
 * - 7 failures: 120s
 * - >= 8 failures: 300s (5 minutes)
 */
export function getLockoutDurationMs(failedAttempts: number): number {
  if (failedAttempts < 5) return 0;
  if (failedAttempts === 5) return 30_000;
  if (failedAttempts === 6) return 60_000;
  if (failedAttempts === 7) return 120_000;
  return 300_000;
}

export function shouldLockOnLifecycle(params: {
  enabled: boolean;
  locked: boolean;
  timeoutMs: LockTimeoutMs;
  lastBackgroundAtMs: number | null;
  nowMs: number;
  isReload?: boolean;
}): boolean {
  if (!params.enabled) return false;
  if (params.locked) return true;
  if (params.timeoutMs === 0) return true;
  if (params.lastBackgroundAtMs != null) {
    return params.nowMs - params.lastBackgroundAtMs >= params.timeoutMs;
  }
  // On a fresh reload/reopen when enabled with no prior background timestamp, lock if immediate,
  // otherwise keep unlocked only if a recent timestamp exists (absent -> lock safely).
  return Boolean(params.isReload);
}

export function shouldLockOnInactivity(params: {
  enabled: boolean;
  locked: boolean;
  timeoutMs: LockTimeoutMs;
  lastActivityAtMs: number;
  nowMs: number;
}): boolean {
  if (!params.enabled || params.locked) return false;
  if (params.timeoutMs === 0) return false; // Immediate mode locks on background/blur/reload, not mid-interaction
  return params.nowMs - params.lastActivityAtMs >= params.timeoutMs;
}

export function createDefaultAppLockRecord(): AppLockStorageRecord {
  return {
    version: 1,
    enabled: false,
    pinLength: 4,
    lockTimeoutMs: 60_000,
    biometricEnabled: false,
    saltB64: '',
    hashB64: '',
    failedAttempts: 0,
    lockoutUntilMs: null,
    lastBackgroundAtMs: null,
    locked: false,
    updatedAt: new Date().toISOString()
  };
}
