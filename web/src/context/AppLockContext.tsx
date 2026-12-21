import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { App as CapApp } from '@capacitor/app';
import { useAuth } from './AuthContext';
import { isAndroidApp } from '../lib/platform';
import {
  AppLockStorageRecord,
  LockTimeoutMs,
  PinLength,
  createDefaultAppLockRecord,
  derivePinMaterial,
  getAppLockStorageKey,
  getLockoutDurationMs,
  shouldLockOnInactivity,
  shouldLockOnLifecycle,
  validatePinFormat,
  verifyPinMaterial
} from '../lib/appLockCore';
import { BiometricAvailability, checkBiometricAvailability, promptBiometricUnlock } from '../lib/biometric';

export interface AppLockContextValue {
  ready: boolean;
  enabled: boolean;
  isLocked: boolean;
  pinLength: PinLength;
  lockTimeoutMs: LockTimeoutMs;
  biometricEnabled: boolean;
  biometricAvailability: BiometricAvailability;
  failedAttempts: number;
  lockoutUntilMs: number | null;
  lockoutRemainingSec: number;
  enableAppLock: (params: {
    pin: string;
    pinLength: PinLength;
    lockTimeoutMs: LockTimeoutMs;
    biometricEnabled?: boolean;
  }) => Promise<void>;
  changePin: (currentPin: string, newPin: string, newPinLength: PinLength) => Promise<void>;
  disableAppLock: (currentPin: string) => Promise<void>;
  updateLockTimeout: (lockTimeoutMs: LockTimeoutMs) => void;
  toggleBiometric: (nextEnabled: boolean) => Promise<{ ok: boolean; error?: string }>;
  unlockWithPin: (pin: string) => Promise<{ ok: boolean; error?: string }>;
  unlockWithBiometric: () => Promise<{ ok: boolean; cancelled?: boolean; error?: string }>;
  resetPinAfterReauth: (newPin: string, newPinLength: PinLength) => Promise<void>;
  lockNow: () => void;
}

const AppLockContext = createContext<AppLockContextValue | null>(null);

function readStoredRecord(storageKey: string): AppLockStorageRecord {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return createDefaultAppLockRecord();
    const parsed = JSON.parse(raw) as Partial<AppLockStorageRecord>;
    if (!parsed || parsed.version !== 1) return createDefaultAppLockRecord();
    return {
      ...createDefaultAppLockRecord(),
      ...parsed,
      pinLength: parsed.pinLength === 6 ? 6 : 4,
      lockTimeoutMs: ([0, 30000, 60000, 300000, 600000, 900000].includes(Number(parsed.lockTimeoutMs))
        ? Number(parsed.lockTimeoutMs)
        : 60000) as LockTimeoutMs
    };
  } catch {
    return createDefaultAppLockRecord();
  }
}

function writeStoredRecord(storageKey: string, rec: AppLockStorageRecord): void {
  try {
    localStorage.setItem(storageKey, JSON.stringify(rec));
  } catch {
    // Ignore quota errors
  }
}

export const AppLockProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, shop, isApproved } = useAuth();
  const uid = user?.firebase_uid ?? null;
  const shopId = shop?.id ?? null;
  const storageKey = useMemo(() => (uid ? getAppLockStorageKey(uid, shopId) : null), [uid, shopId]);

  const [ready, setReady] = useState(false);
  const [record, setRecord] = useState<AppLockStorageRecord>(createDefaultAppLockRecord);
  const [biometricAvailability, setBiometricAvailability] = useState<BiometricAvailability>({
    available: false,
    reason: isAndroidApp ? 'UNAVAILABLE' : 'UNSUPPORTED_PLATFORM'
  });
  const [nowTick, setNowTick] = useState(() => Date.now());

  const recordRef = useRef(record);
  const storageKeyRef = useRef(storageKey);
  const lastActivityRef = useRef(Date.now());
  recordRef.current = record;
  storageKeyRef.current = storageKey;

  const commitRecord = useCallback((next: AppLockStorageRecord) => {
    recordRef.current = next;
    setRecord(next);
    if (storageKeyRef.current) {
      writeStoredRecord(storageKeyRef.current, next);
    }
  }, []);

  // Load device-specific biometric capability
  useEffect(() => {
    let active = true;
    checkBiometricAvailability().then(avail => {
      if (active) setBiometricAvailability(avail);
    });
    return () => {
      active = false;
    };
  }, []);

  // Load & evaluate lock state when authenticated user/shop changes or app reloads
  useEffect(() => {
    if (!storageKey || !isApproved) {
      const def = createDefaultAppLockRecord();
      recordRef.current = def;
      setRecord(def);
      setReady(true);
      return;
    }

    const loaded = readStoredRecord(storageKey);
    const shouldLock = shouldLockOnLifecycle({
      enabled: loaded.enabled,
      locked: loaded.locked,
      timeoutMs: loaded.lockTimeoutMs,
      lastBackgroundAtMs: loaded.lastBackgroundAtMs,
      nowMs: Date.now(),
      isReload: true
    });

    const next: AppLockStorageRecord = shouldLock
      ? { ...loaded, locked: true, lastBackgroundAtMs: null }
      : { ...loaded, lastBackgroundAtMs: null };
    recordRef.current = next;
    setRecord(next);
    writeStoredRecord(storageKey, next);
    lastActivityRef.current = Date.now();
    setReady(true);
  }, [storageKey, isApproved]);

  // Lockout countdown ticker when locked out
  useEffect(() => {
    if (!record.lockoutUntilMs || record.lockoutUntilMs <= Date.now()) return;
    const id = window.setInterval(() => {
      const now = Date.now();
      setNowTick(now);
      if (recordRef.current.lockoutUntilMs && now >= recordRef.current.lockoutUntilMs) {
        commitRecord({ ...recordRef.current, lockoutUntilMs: null });
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [record.lockoutUntilMs, commitRecord]);

  // Lifecycle & inactivity tracking (timestamps, not background-suspendable timers)
  useEffect(() => {
    if (!storageKey || !isApproved) return;

    const markBackground = () => {
      const cur = recordRef.current;
      if (!cur.enabled) return;
      const now = Date.now();
      if (cur.lockTimeoutMs === 0) {
        commitRecord({ ...cur, locked: true, lastBackgroundAtMs: now });
      } else if (!cur.locked) {
        commitRecord({ ...cur, lastBackgroundAtMs: cur.lastBackgroundAtMs ?? now });
      }
    };

    const evaluateForeground = () => {
      const cur = recordRef.current;
      if (!cur.enabled) return;
      const now = Date.now();
      if (
        shouldLockOnLifecycle({
          enabled: cur.enabled,
          locked: cur.locked,
          timeoutMs: cur.lockTimeoutMs,
          lastBackgroundAtMs: cur.lastBackgroundAtMs,
          nowMs: now,
          isReload: false
        })
      ) {
        commitRecord({ ...cur, locked: true, lastBackgroundAtMs: null });
      } else {
        if (cur.lastBackgroundAtMs !== null) {
          commitRecord({ ...cur, lastBackgroundAtMs: null });
        }
        lastActivityRef.current = now;
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        markBackground();
      } else if (document.visibilityState === 'visible') {
        evaluateForeground();
      }
    };

    const onPageHide = () => markBackground();
    const onFocus = () => evaluateForeground();
    const onActivity = () => {
      lastActivityRef.current = Date.now();
    };

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('focus', onFocus);
    window.addEventListener('pointerdown', onActivity, { passive: true });
    window.addEventListener('keydown', onActivity, { passive: true });
    window.addEventListener('touchstart', onActivity, { passive: true });

    let capHandle: { remove: () => Promise<void> } | null = null;
    let mounted = true;
    if (isAndroidApp) {
      CapApp.addListener('appStateChange', ({ isActive }) => {
        if (!mounted) return;
        if (!isActive) markBackground();
        else evaluateForeground();
      }).then(h => {
        if (mounted) capHandle = h;
        else h.remove().catch(() => {});
      });
    }

    const inactivityCheck = window.setInterval(() => {
      const cur = recordRef.current;
      if (
        shouldLockOnInactivity({
          enabled: cur.enabled,
          locked: cur.locked,
          timeoutMs: cur.lockTimeoutMs,
          lastActivityAtMs: lastActivityRef.current,
          nowMs: Date.now()
        })
      ) {
        commitRecord({ ...cur, locked: true, lastBackgroundAtMs: null });
      }
    }, 5000);

    return () => {
      mounted = false;
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('pointerdown', onActivity);
      window.removeEventListener('keydown', onActivity);
      window.removeEventListener('touchstart', onActivity);
      window.clearInterval(inactivityCheck);
      capHandle?.remove().catch(() => {});
    };
  }, [storageKey, isApproved, commitRecord]);

  const enableAppLock = useCallback<AppLockContextValue['enableAppLock']>(
    async ({ pin, pinLength, lockTimeoutMs, biometricEnabled }) => {
      const fmtErr = validatePinFormat(pin, pinLength);
      if (fmtErr) throw new Error(fmtErr);
      const { saltB64, hashB64 } = await derivePinMaterial(pin);
      const wantBio = Boolean(biometricEnabled && biometricAvailability.available);
      commitRecord({
        version: 1,
        enabled: true,
        pinLength,
        lockTimeoutMs,
        biometricEnabled: wantBio,
        saltB64,
        hashB64,
        failedAttempts: 0,
        lockoutUntilMs: null,
        lastBackgroundAtMs: null,
        locked: false,
        updatedAt: new Date().toISOString()
      });
      lastActivityRef.current = Date.now();
    },
    [biometricAvailability.available, commitRecord]
  );

  const changePin = useCallback<AppLockContextValue['changePin']>(
    async (currentPin, newPin, newPinLength) => {
      const cur = recordRef.current;
      if (!cur.enabled) throw new Error('App Lock is not enabled.');
      const curOk = await verifyPinMaterial(currentPin, cur.saltB64, cur.hashB64);
      if (!curOk) throw new Error('Current PIN is incorrect.');
      const fmtErr = validatePinFormat(newPin, newPinLength);
      if (fmtErr) throw new Error(fmtErr);
      const { saltB64, hashB64 } = await derivePinMaterial(newPin);
      commitRecord({
        ...cur,
        pinLength: newPinLength,
        saltB64,
        hashB64,
        failedAttempts: 0,
        lockoutUntilMs: null,
        updatedAt: new Date().toISOString()
      });
    },
    [commitRecord]
  );

  const disableAppLock = useCallback<AppLockContextValue['disableAppLock']>(
    async currentPin => {
      const cur = recordRef.current;
      if (!cur.enabled) return;
      const ok = await verifyPinMaterial(currentPin, cur.saltB64, cur.hashB64);
      if (!ok) throw new Error('Incorrect PIN. Could not disable App Lock.');
      commitRecord({
        ...createDefaultAppLockRecord(),
        lockTimeoutMs: cur.lockTimeoutMs,
        pinLength: cur.pinLength,
        updatedAt: new Date().toISOString()
      });
    },
    [commitRecord]
  );

  const updateLockTimeout = useCallback(
    (lockTimeoutMs: LockTimeoutMs) => {
      const cur = recordRef.current;
      commitRecord({
        ...cur,
        lockTimeoutMs,
        updatedAt: new Date().toISOString()
      });
    },
    [commitRecord]
  );

  const toggleBiometric = useCallback<AppLockContextValue['toggleBiometric']>(
    async nextEnabled => {
      const cur = recordRef.current;
      if (!nextEnabled) {
        commitRecord({ ...cur, biometricEnabled: false, updatedAt: new Date().toISOString() });
        return { ok: true };
      }
      const avail = await checkBiometricAvailability();
      setBiometricAvailability(avail);
      if (!avail.available) {
        return {
          ok: false,
          error:
            avail.reason === 'NONE_ENROLLED'
              ? 'No fingerprint or face lock is enrolled on this device.'
              : 'Biometric authentication is not supported on this device.'
        };
      }
      const authRes = await promptBiometricUnlock('Confirm biometric authentication to enable biometric unlock');
      if (!authRes.verified) {
        return { ok: false, error: authRes.error || 'Biometric verification did not complete.' };
      }
      commitRecord({ ...cur, biometricEnabled: true, updatedAt: new Date().toISOString() });
      return { ok: true };
    },
    [commitRecord]
  );

  const unlockWithPin = useCallback<AppLockContextValue['unlockWithPin']>(
    async pin => {
      const cur = recordRef.current;
      const now = Date.now();
      if (cur.lockoutUntilMs && now < cur.lockoutUntilMs) {
        const secs = Math.max(1, Math.ceil((cur.lockoutUntilMs - now) / 1000));
        return { ok: false, error: `Too many incorrect attempts. Try again in ${secs}s.` };
      }
      const fmtErr = validatePinFormat(pin, cur.pinLength);
      if (fmtErr) {
        return { ok: false, error: fmtErr };
      }
      const ok = await verifyPinMaterial(pin, cur.saltB64, cur.hashB64);
      if (!ok) {
        const nextFailed = cur.failedAttempts + 1;
        const lockoutMs = getLockoutDurationMs(nextFailed);
        const lockoutUntilMs = lockoutMs > 0 ? now + lockoutMs : null;
        commitRecord({
          ...cur,
          failedAttempts: nextFailed,
          lockoutUntilMs
        });
        if (lockoutMs > 0) {
          const secs = Math.ceil(lockoutMs / 1000);
          return { ok: false, error: `Too many incorrect attempts. Try again in ${secs}s.` };
        }
        const remaining = 5 - nextFailed;
        return {
          ok: false,
          error: `Incorrect PIN. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining before temporary lockout.`
        };
      }
      commitRecord({
        ...cur,
        locked: false,
        failedAttempts: 0,
        lockoutUntilMs: null,
        lastBackgroundAtMs: null
      });
      lastActivityRef.current = Date.now();
      return { ok: true };
    },
    [commitRecord]
  );

  const unlockWithBiometric = useCallback<AppLockContextValue['unlockWithBiometric']>(async () => {
    const cur = recordRef.current;
    if (!cur.biometricEnabled || !biometricAvailability.available) {
      return { ok: false, error: 'Biometric unlock is not available.' };
    }
    const res = await promptBiometricUnlock();
    if (!res.verified) {
      return { ok: false, cancelled: res.cancelled, error: res.error };
    }
    commitRecord({
      ...cur,
      locked: false,
      failedAttempts: 0,
      lockoutUntilMs: null,
      lastBackgroundAtMs: null
    });
    lastActivityRef.current = Date.now();
    return { ok: true };
  }, [biometricAvailability.available, commitRecord]);

  const resetPinAfterReauth = useCallback<AppLockContextValue['resetPinAfterReauth']>(
    async (newPin, newPinLength) => {
      const fmtErr = validatePinFormat(newPin, newPinLength);
      if (fmtErr) throw new Error(fmtErr);
      const { saltB64, hashB64 } = await derivePinMaterial(newPin);
      const cur = recordRef.current;
      commitRecord({
        ...cur,
        enabled: true,
        pinLength: newPinLength,
        saltB64,
        hashB64,
        failedAttempts: 0,
        lockoutUntilMs: null,
        lastBackgroundAtMs: null,
        locked: false,
        updatedAt: new Date().toISOString()
      });
      lastActivityRef.current = Date.now();
    },
    [commitRecord]
  );

  const lockNow = useCallback(() => {
    const cur = recordRef.current;
    if (!cur.enabled) return;
    commitRecord({ ...cur, locked: true, lastBackgroundAtMs: null });
  }, [commitRecord]);

  const lockoutRemainingSec =
    record.lockoutUntilMs && record.lockoutUntilMs > nowTick
      ? Math.ceil((record.lockoutUntilMs - nowTick) / 1000)
      : 0;

  const value = useMemo<AppLockContextValue>(
    () => ({
      ready,
      enabled: record.enabled,
      isLocked: Boolean(isApproved && record.enabled && record.locked),
      pinLength: record.pinLength,
      lockTimeoutMs: record.lockTimeoutMs,
      biometricEnabled: record.biometricEnabled,
      biometricAvailability,
      failedAttempts: record.failedAttempts,
      lockoutUntilMs: record.lockoutUntilMs,
      lockoutRemainingSec,
      enableAppLock,
      changePin,
      disableAppLock,
      updateLockTimeout,
      toggleBiometric,
      unlockWithPin,
      unlockWithBiometric,
      resetPinAfterReauth,
      lockNow
    }),
    [
      ready,
      record.enabled,
      record.locked,
      record.pinLength,
      record.lockTimeoutMs,
      record.biometricEnabled,
      record.failedAttempts,
      record.lockoutUntilMs,
      isApproved,
      biometricAvailability,
      lockoutRemainingSec,
      enableAppLock,
      changePin,
      disableAppLock,
      updateLockTimeout,
      toggleBiometric,
      unlockWithPin,
      unlockWithBiometric,
      resetPinAfterReauth,
      lockNow
    ]
  );

  return <AppLockContext.Provider value={value}>{children}</AppLockContext.Provider>;
};

export function useAppLock(): AppLockContextValue {
  const ctx = useContext(AppLockContext);
  if (!ctx) throw new Error('useAppLock must be used inside AppLockProvider');
  return ctx;
}
