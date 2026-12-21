import { registerPlugin } from '@capacitor/core';
import { isAndroidApp } from './platform';

export interface BiometricAvailability {
  available: boolean;
  reason: 'AVAILABLE' | 'NONE_ENROLLED' | 'NO_HARDWARE' | 'HW_UNAVAILABLE' | 'UNSUPPORTED_PLATFORM' | 'UNAVAILABLE';
}

export interface BiometricAuthenticateResult {
  verified: boolean;
  cancelled?: boolean;
  lockedOut?: boolean;
  error?: string;
}

interface BiometricAuthNativePlugin {
  isAvailable(): Promise<{ available: boolean; reason: string }>;
  authenticate(options: {
    title?: string;
    subtitle?: string;
    negativeButtonText?: string;
  }): Promise<{ verified: boolean }>;
}

const BiometricAuthNative = registerPlugin<BiometricAuthNativePlugin>('BiometricAuth');

export async function checkBiometricAvailability(): Promise<BiometricAvailability> {
  if (!isAndroidApp) {
    return { available: false, reason: 'UNSUPPORTED_PLATFORM' };
  }
  try {
    const res = await BiometricAuthNative.isAvailable();
    const reason = (res?.reason as BiometricAvailability['reason']) || 'UNAVAILABLE';
    return { available: Boolean(res?.available), reason };
  } catch {
    return { available: false, reason: 'UNAVAILABLE' };
  }
}

export async function promptBiometricUnlock(
  subtitle = 'Verify your identity to unlock YorLedger'
): Promise<BiometricAuthenticateResult> {
  if (!isAndroidApp) {
    return { verified: false, error: 'Biometric authentication is not supported on this device.' };
  }
  try {
    const res = await BiometricAuthNative.authenticate({
      title: 'Unlock YorLedger',
      subtitle,
      negativeButtonText: 'Use PIN'
    });
    return { verified: Boolean(res?.verified) };
  } catch (err: any) {
    const code = String(err?.code ?? '');
    const msg = String(err?.message ?? 'Biometric authentication failed.');
    if (code === 'USER_CANCELLED') {
      return { verified: false, cancelled: true, error: 'Biometric unlock cancelled. Enter your PIN.' };
    }
    if (code === 'LOCKED_OUT') {
      return { verified: false, lockedOut: true, error: 'Biometrics temporarily locked by device. Enter your PIN.' };
    }
    return { verified: false, error: msg };
  }
}
