import React, { useEffect, useRef, useState } from 'react';
import { EmailAuthProvider, GoogleAuthProvider, reauthenticateWithCredential, reauthenticateWithPopup } from 'firebase/auth';
import { Fingerprint, KeyRound, Loader2, Lock, ShieldCheck } from 'lucide-react';
import { auth } from '../../lib/firebase';
import { useAppLock } from '../../context/AppLockContext';
import { useAuth } from '../../context/AuthContext';
import { useBackHandler } from '../../context/BackNavigationContext';
import { PinLength, validatePinFormat } from '../../lib/appLockCore';
import { friendlyAuthError } from '../../lib/authErrors';
import { PinPad } from './PinPad';

type RecoveryStep = 'none' | 'reauth' | 'set_pin' | 'confirm_pin';

export const AppLockScreen: React.FC = () => {
  const {
    pinLength,
    biometricEnabled,
    biometricAvailability,
    lockoutRemainingSec,
    unlockWithPin,
    unlockWithBiometric,
    resetPinAfterReauth
  } = useAppLock();
  const { shop, user } = useAuth();

  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recoveryStep, setRecoveryStep] = useState<RecoveryStep>('none');
  const [password, setPassword] = useState('');
  const [newPinLength, setNewPinLength] = useState<PinLength>(pinLength);
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [recoveryError, setRecoveryError] = useState<string | null>(null);
  const autoPromptedRef = useRef(false);

  // Prevent Android hardware back button from bypassing the lock screen
  useBackHandler(true, () => {
    if (recoveryStep !== 'none') {
      setRecoveryStep('none');
      setRecoveryError(null);
      setPassword('');
      setNewPin('');
      setConfirmPin('');
    }
  }, 'modal');

  const showBiometric = biometricEnabled && biometricAvailability.available;

  // Prompt biometrics automatically once when lock screen mounts (if enabled & supported)
  useEffect(() => {
    if (!showBiometric || autoPromptedRef.current || recoveryStep !== 'none') return;
    autoPromptedRef.current = true;
    unlockWithBiometric().then(res => {
      if (!res.ok && res.error) {
        setError(res.error);
      }
    });
  }, [showBiometric, recoveryStep, unlockWithBiometric]);

  // Auto-submit PIN when complete
  useEffect(() => {
    if (recoveryStep !== 'none' || pin.length !== pinLength || busy || lockoutRemainingSec > 0) return;
    let active = true;
    setBusy(true);
    setError(null);
    unlockWithPin(pin)
      .then(res => {
        if (!active) return;
        if (!res.ok) {
          setPin('');
          setError(res.error || 'Incorrect PIN.');
        }
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [pin, pinLength, busy, lockoutRemainingSec, recoveryStep, unlockWithPin]);

  const handleBiometricClick = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await unlockWithBiometric();
      if (!res.ok && res.error) {
        setError(res.error);
      }
    } finally {
      setBusy(false);
    }
  };

  const hasPasswordProvider = Boolean(
    auth.currentUser?.providerData?.some(p => p.providerId === 'password')
  );
  const hasGoogleProvider = Boolean(
    auth.currentUser?.providerData?.some(p => p.providerId === 'google.com')
  );

  const handlePasswordReauth = async (e: React.FormEvent) => {
    e.preventDefault();
    const curUser = auth.currentUser;
    if (!curUser || !curUser.email) {
      setRecoveryError('No active Firebase email session found. Please sign in again.');
      return;
    }
    if (!password) {
      setRecoveryError('Enter your account password to verify your identity.');
      return;
    }
    setBusy(true);
    setRecoveryError(null);
    try {
      const cred = EmailAuthProvider.credential(curUser.email, password);
      await reauthenticateWithCredential(curUser, cred);
      setPassword('');
      setNewPin('');
      setConfirmPin('');
      setRecoveryStep('set_pin');
    } catch (err: any) {
      setRecoveryError(friendlyAuthError(err, 'Password verification failed.'));
    } finally {
      setBusy(false);
    }
  };

  const handleGoogleReauth = async () => {
    const curUser = auth.currentUser;
    if (!curUser) {
      setRecoveryError('No active Firebase session found.');
      return;
    }
    setBusy(true);
    setRecoveryError(null);
    try {
      await reauthenticateWithPopup(curUser, new GoogleAuthProvider());
      setNewPin('');
      setConfirmPin('');
      setRecoveryStep('set_pin');
    } catch (err: any) {
      setRecoveryError(friendlyAuthError(err, 'Google identity verification failed.'));
    } finally {
      setBusy(false);
    }
  };

  const handleRecoveryNewPin = (val: string) => {
    setNewPin(val);
    setRecoveryError(null);
    if (val.length === newPinLength) {
      setConfirmPin('');
      setRecoveryStep('confirm_pin');
    }
  };

  const handleRecoveryConfirmPin = async (val: string) => {
    setConfirmPin(val);
    setRecoveryError(null);
    if (val.length !== newPinLength) return;
    if (val !== newPin) {
      setConfirmPin('');
      setRecoveryError('PINs do not match. Please try again.');
      return;
    }
    const fmtErr = validatePinFormat(val, newPinLength);
    if (fmtErr) {
      setConfirmPin('');
      setRecoveryError(fmtErr);
      return;
    }
    setBusy(true);
    try {
      await resetPinAfterReauth(val, newPinLength);
      setRecoveryStep('none');
      setPin('');
      setNewPin('');
      setConfirmPin('');
    } catch (err: any) {
      setRecoveryError(err?.message || 'Failed to reset PIN.');
    } finally {
      setBusy(false);
    }
  };

  const lockoutText = lockoutRemainingSec > 0
    ? `Too many incorrect attempts. Try again in ${lockoutRemainingSec}s.`
    : null;

  return (
    <div
      className="fixed inset-0 z-[100] bg-slate-50 flex flex-col items-center justify-center p-4 overflow-y-auto"
      data-testid="app-lock-screen"
      role="dialog"
      aria-modal="true"
      aria-label="App Lock"
    >
      <div className="w-full max-w-sm rounded-3xl bg-white border border-slate-200 shadow-xl p-6 sm:p-7 space-y-5">
        <div className="flex flex-col items-center text-center space-y-2">
          <div className="w-14 h-14 rounded-2xl bg-indigo-50 border border-indigo-100 flex items-center justify-center overflow-hidden">
            <img src="/icon-192.png" alt="YorLedger" className="w-11 h-11 object-contain" />
          </div>
          <div>
            <h1 className="text-lg font-extrabold text-slate-900 tracking-tight">YorLedger</h1>
            {shop?.name && <p className="text-xs font-medium text-slate-500">{shop.name}</p>}
          </div>
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-slate-100 text-slate-700 text-xs font-bold">
            <Lock className="w-3.5 h-3.5 text-indigo-700" />
            <span>{recoveryStep === 'none' ? 'Your app is locked' : 'Verify identity to reset PIN'}</span>
          </div>
        </div>

        {recoveryStep === 'none' && (
          <>
            <PinPad
              value={pin}
              length={pinLength}
              onChange={v => {
                setPin(v);
                if (error) setError(null);
              }}
              disabled={busy || lockoutRemainingSec > 0}
              keyboardEnabled={true}
              error={lockoutText || error}
              label={`Enter your ${pinLength}-digit PIN`}
            />

            {busy && (
              <div className="flex items-center justify-center gap-2 text-xs text-slate-500">
                <Loader2 className="w-4 h-4 animate-spin text-indigo-700" />
                <span>Verifying…</span>
              </div>
            )}

            {showBiometric && (
              <button
                type="button"
                data-testid="biometric-unlock-btn"
                disabled={busy}
                onClick={handleBiometricClick}
                className="w-full h-11 rounded-xl border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 text-sm font-bold flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
              >
                <Fingerprint className="w-4 h-4" />
                Unlock with Biometrics
              </button>
            )}

            <div className="pt-1 text-center">
              <button
                type="button"
                data-testid="forgot-pin-btn"
                onClick={() => {
                  setRecoveryError(null);
                  setPassword('');
                  setRecoveryStep('reauth');
                }}
                className="text-xs font-semibold text-indigo-700 hover:text-indigo-900 underline underline-offset-2"
              >
                Forgot PIN?
              </button>
            </div>
          </>
        )}

        {recoveryStep === 'reauth' && (
          <div className="space-y-4" data-testid="pin-recovery-reauth">
            <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-xs text-amber-900 flex items-start gap-2">
              <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
              <p>
                For your security, existing PINs cannot be viewed. Verify your Firebase account ({user?.email || 'current user'}) to set a new PIN.
              </p>
            </div>

            {hasPasswordProvider && (
              <form onSubmit={handlePasswordReauth} className="space-y-3">
                <label className="block text-xs font-bold text-slate-700">
                  Account Password
                  <input
                    type="password"
                    data-testid="recovery-password-input"
                    value={password}
                    onChange={e => {
                      setPassword(e.target.value);
                      setRecoveryError(null);
                    }}
                    placeholder="Enter your YorLedger password"
                    className="mt-1 w-full h-11 px-3 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:border-indigo-600 focus:outline-none"
                    autoFocus
                  />
                </label>
                {recoveryError && (
                  <p className="text-xs font-semibold text-rose-600" role="alert">
                    {recoveryError}
                  </p>
                )}
                <button
                  type="submit"
                  data-testid="recovery-verify-btn"
                  disabled={busy}
                  className="w-full h-11 rounded-xl bg-indigo-700 hover:bg-indigo-800 text-white text-sm font-bold flex items-center justify-center gap-2 disabled:opacity-60"
                >
                  {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <KeyRound className="w-4 h-4" />}
                  Verify Password &amp; Reset PIN
                </button>
              </form>
            )}

            {hasGoogleProvider && (
              <div className="space-y-2">
                {recoveryError && !hasPasswordProvider && (
                  <p className="text-xs font-semibold text-rose-600" role="alert">
                    {recoveryError}
                  </p>
                )}
                <button
                  type="button"
                  data-testid="recovery-google-btn"
                  disabled={busy}
                  onClick={handleGoogleReauth}
                  className="w-full h-11 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-sm font-bold flex items-center justify-center gap-2 disabled:opacity-60"
                >
                  Verify with Google Account
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => {
                setRecoveryStep('none');
                setRecoveryError(null);
              }}
              className="w-full h-10 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50"
            >
              Back to PIN Unlock
            </button>
          </div>
        )}

        {recoveryStep === 'set_pin' && (
          <div className="space-y-4" data-testid="pin-recovery-setup">
            <div className="flex justify-center gap-2">
              {([4, 6] as PinLength[]).map(len => (
                <button
                  key={len}
                  type="button"
                  onClick={() => {
                    setNewPinLength(len);
                    setNewPin('');
                    setRecoveryError(null);
                  }}
                  className={`h-9 px-3 rounded-xl text-xs font-bold border ${
                    newPinLength === len
                      ? 'bg-indigo-700 text-white border-indigo-700'
                      : 'bg-white text-slate-700 border-slate-200'
                  }`}
                >
                  {len}-digit PIN
                </button>
              ))}
            </div>
            <PinPad
              value={newPin}
              length={newPinLength}
              onChange={handleRecoveryNewPin}
              disabled={busy}
              error={recoveryError}
              label={`Create new ${newPinLength}-digit PIN`}
            />
          </div>
        )}

        {recoveryStep === 'confirm_pin' && (
          <div className="space-y-4" data-testid="pin-recovery-confirm">
            <PinPad
              value={confirmPin}
              length={newPinLength}
              onChange={handleRecoveryConfirmPin}
              disabled={busy}
              error={recoveryError}
              label="Confirm your new PIN"
            />
            <button
              type="button"
              onClick={() => {
                setNewPin('');
                setConfirmPin('');
                setRecoveryError(null);
                setRecoveryStep('set_pin');
              }}
              className="w-full h-10 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50"
            >
              Re-enter PIN
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
