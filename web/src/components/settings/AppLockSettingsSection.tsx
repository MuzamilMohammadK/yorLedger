import React, { useState } from 'react';
import { Fingerprint, KeyRound, Lock, ShieldCheck, Unlock } from 'lucide-react';
import { useAppLock } from '../../context/AppLockContext';
import { LOCK_TIMEOUT_OPTIONS, LockTimeoutMs, PinLength } from '../../lib/appLockCore';
import { PinPad } from '../security/PinPad';

type FlowMode =
  | 'idle'
  | 'setup_enter'
  | 'setup_confirm'
  | 'change_verify_current'
  | 'change_enter_new'
  | 'change_confirm_new'
  | 'disable_verify';

export const AppLockSettingsSection: React.FC = () => {
  const {
    enabled,
    pinLength,
    lockTimeoutMs,
    biometricEnabled,
    biometricAvailability,
    enableAppLock,
    changePin,
    disableAppLock,
    updateLockTimeout,
    toggleBiometric,
    lockNow
  } = useAppLock();

  const [mode, setMode] = useState<FlowMode>('idle');
  const [setupLength, setSetupLength] = useState<PinLength>(pinLength);
  const [setupTimeout, setSetupTimeout] = useState<LockTimeoutMs>(lockTimeoutMs);
  const [pinInput, setPinInput] = useState('');
  const [firstPin, setFirstPin] = useState('');
  const [currentVerifiedPin, setCurrentVerifiedPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const resetFlow = () => {
    setMode('idle');
    setPinInput('');
    setFirstPin('');
    setCurrentVerifiedPin('');
    setError(null);
  };

  const handleSetupEnter = (val: string) => {
    setPinInput(val);
    setError(null);
    if (val.length === setupLength) {
      setFirstPin(val);
      setPinInput('');
      setMode('setup_confirm');
    }
  };

  const handleSetupConfirm = async (val: string) => {
    setPinInput(val);
    setError(null);
    if (val.length !== setupLength) return;
    if (val !== firstPin) {
      setPinInput('');
      setError('PINs do not match. Please re-enter confirmation PIN.');
      return;
    }
    setBusy(true);
    try {
      await enableAppLock({
        pin: val,
        pinLength: setupLength,
        lockTimeoutMs: setupTimeout,
        biometricEnabled: false
      });
      resetFlow();
      setNotice('App Lock enabled successfully.');
    } catch (err: any) {
      setPinInput('');
      setError(err?.message || 'Failed to enable App Lock.');
    } finally {
      setBusy(false);
    }
  };

  const handleChangeVerifyCurrent = async (val: string) => {
    setPinInput(val);
    setError(null);
    if (val.length !== pinLength) return;
    setCurrentVerifiedPin(val);
    setSetupLength(pinLength);
    setPinInput('');
    setMode('change_enter_new');
  };

  const handleChangeEnterNew = (val: string) => {
    setPinInput(val);
    setError(null);
    if (val.length === setupLength) {
      setFirstPin(val);
      setPinInput('');
      setMode('change_confirm_new');
    }
  };

  const handleChangeConfirmNew = async (val: string) => {
    setPinInput(val);
    setError(null);
    if (val.length !== setupLength) return;
    if (val !== firstPin) {
      setPinInput('');
      setError('New PINs do not match. Please try again.');
      return;
    }
    setBusy(true);
    try {
      await changePin(currentVerifiedPin, val, setupLength);
      resetFlow();
      setNotice('App Lock PIN updated successfully.');
    } catch (err: any) {
      setPinInput('');
      setError(err?.message || 'Failed to change PIN.');
      if (String(err?.message || '').toLowerCase().includes('current pin')) {
        setMode('change_verify_current');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleDisableVerify = async (val: string) => {
    setPinInput(val);
    setError(null);
    if (val.length !== pinLength) return;
    setBusy(true);
    try {
      await disableAppLock(val);
      resetFlow();
      setNotice('App Lock disabled.');
    } catch (err: any) {
      setPinInput('');
      setError(err?.message || 'Incorrect PIN.');
    } finally {
      setBusy(false);
    }
  };

  const fieldCls =
    'w-full h-11 px-3 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:border-indigo-600 focus:outline-none';

  return (
    <div className="space-y-4" data-testid="app-lock-settings-section">
      <p className="text-xs text-slate-600">
        Protect your shop&apos;s financial data, parties, bills, and ledger with a local device PIN and optional native biometric unlock.
      </p>

      {notice && (
        <div
          className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-900 flex items-center gap-2"
          data-testid="app-lock-notice"
        >
          <ShieldCheck className="w-4 h-4 shrink-0 text-emerald-700" />
          <span>{notice}</span>
        </div>
      )}

      {/* Enable / Status Card */}
      <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${enabled ? 'bg-indigo-100 text-indigo-700' : 'bg-slate-200 text-slate-600'}`}>
            {enabled ? <Lock className="w-5 h-5" /> : <Unlock className="w-5 h-5" />}
          </div>
          <div>
            <p className="text-sm font-bold text-slate-900">App Lock</p>
            <p className="text-xs text-slate-500">
              {enabled ? `Active (${pinLength}-digit PIN)` : 'Disabled — tap Enable to set a PIN'}
            </p>
          </div>
        </div>
        <button
          type="button"
          data-testid="app-lock-toggle"
          disabled={busy}
          onClick={() => {
            setNotice(null);
            setError(null);
            setPinInput('');
            if (enabled) {
              setMode('disable_verify');
            } else {
              setSetupLength(pinLength);
              setSetupTimeout(lockTimeoutMs);
              setMode('setup_enter');
            }
          }}
          className={`h-10 px-4 rounded-xl text-xs font-bold transition-colors ${
            enabled
              ? 'border border-rose-300 bg-white text-rose-700 hover:bg-rose-50'
              : 'bg-indigo-700 text-white hover:bg-indigo-800'
          }`}
        >
          {enabled ? 'Disable App Lock' : 'Enable App Lock'}
        </button>
      </div>

      {/* Initial Setup Flow */}
      {(mode === 'setup_enter' || mode === 'setup_confirm') && (
        <div className="rounded-2xl border border-indigo-200 bg-white p-4 sm:p-5 space-y-4" data-testid="app-lock-setup-panel">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
            <span className="text-sm font-bold text-slate-900">
              {mode === 'setup_enter' ? 'Step 1 of 2: Create PIN' : 'Step 2 of 2: Confirm PIN'}
            </span>
            <button type="button" onClick={resetFlow} className="text-xs font-semibold text-slate-500 hover:text-slate-700">
              Cancel
            </button>
          </div>

          {mode === 'setup_enter' && (
            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <p className="text-xs font-bold text-slate-700 mb-1.5">PIN Length</p>
                <div className="flex gap-2">
                  {([4, 6] as PinLength[]).map(len => (
                    <button
                      key={len}
                      type="button"
                      data-testid={`pin-length-${len}`}
                      onClick={() => {
                        setSetupLength(len);
                        setPinInput('');
                        setError(null);
                      }}
                      className={`flex-1 h-10 rounded-xl text-xs font-bold border ${
                        setupLength === len
                          ? 'bg-indigo-700 text-white border-indigo-700'
                          : 'bg-white text-slate-700 border-slate-300'
                      }`}
                    >
                      {len} digits
                    </button>
                  ))}
                </div>
              </div>

              <label className="block text-xs font-bold text-slate-700">
                Automatic Lock Timing
                <select
                  data-testid="setup-lock-timeout-select"
                  value={setupTimeout}
                  onChange={e => setSetupTimeout(Number(e.target.value) as LockTimeoutMs)}
                  className={`${fieldCls} mt-1.5 font-normal`}
                >
                  {LOCK_TIMEOUT_OPTIONS.map(opt => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}

          <PinPad
            value={pinInput}
            length={setupLength}
            onChange={mode === 'setup_enter' ? handleSetupEnter : handleSetupConfirm}
            disabled={busy}
            error={error}
            label={mode === 'setup_enter' ? `Enter a ${setupLength}-digit PIN` : `Re-enter your ${setupLength}-digit PIN`}
          />
        </div>
      )}

      {/* Active Settings Controls */}
      {enabled && mode === 'idle' && (
        <div className="space-y-4">
          <label className="block text-xs font-bold text-slate-700">
            Automatic Lock Timing
            <select
              data-testid="lock-timeout-select"
              value={lockTimeoutMs}
              onChange={e => {
                const next = Number(e.target.value) as LockTimeoutMs;
                updateLockTimeout(next);
                setNotice('Automatic lock timing updated.');
              }}
              className={`${fieldCls} mt-1 font-normal`}
            >
              {LOCK_TIMEOUT_OPTIONS.map(opt => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>

          {/* Biometric option: active toggle ONLY when supported by native device */}
          {biometricAvailability.available ? (
            <label className="flex items-center justify-between gap-4 p-3.5 rounded-xl border border-slate-200 bg-white cursor-pointer">
              <div className="flex items-center gap-3">
                <Fingerprint className="w-5 h-5 text-indigo-700 shrink-0" />
                <div>
                  <p className="text-sm font-semibold text-slate-900">Biometric Authentication</p>
                  <p className="text-xs text-slate-500">Use device fingerprint or face unlock alongside your PIN</p>
                </div>
              </div>
              <input
                type="checkbox"
                data-testid="biometric-toggle"
                checked={biometricEnabled}
                disabled={busy}
                onChange={async e => {
                  const next = e.target.checked;
                  setBusy(true);
                  setError(null);
                  setNotice(null);
                  try {
                    const res = await toggleBiometric(next);
                    if (!res.ok) {
                      setError(res.error || 'Could not update biometric setting.');
                    } else {
                      setNotice(next ? 'Biometric unlock enabled.' : 'Biometric unlock disabled.');
                    }
                  } finally {
                    setBusy(false);
                  }
                }}
                className="w-5 h-5 accent-indigo-700"
              />
            </label>
          ) : (
            <div
              className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-600 flex items-center gap-2.5"
              data-testid="biometric-unsupported-notice"
            >
              <Fingerprint className="w-4 h-4 text-slate-400 shrink-0" />
              <span>
                {biometricAvailability.reason === 'NONE_ENROLLED'
                  ? 'Biometric unlock unavailable: no fingerprint or face lock is enrolled in Android device settings.'
                  : 'Biometric unlock is available on supported Android devices. PIN-based locking is active on this device.'}
              </span>
            </div>
          )}

          {error && <p className="text-xs font-semibold text-rose-600">{error}</p>}

          <div className="flex flex-wrap gap-2.5 pt-1">
            <button
              type="button"
              data-testid="change-pin-btn"
              onClick={() => {
                setNotice(null);
                setError(null);
                setPinInput('');
                setMode('change_verify_current');
              }}
              className="h-10 px-4 rounded-xl border border-indigo-300 bg-indigo-50 text-indigo-800 text-xs font-bold hover:bg-indigo-100 inline-flex items-center gap-1.5"
            >
              <KeyRound className="w-3.5 h-3.5" /> Change PIN
            </button>
            <button
              type="button"
              data-testid="lock-now-btn"
              onClick={lockNow}
              className="h-10 px-4 rounded-xl border border-slate-300 bg-white text-slate-700 text-xs font-bold hover:bg-slate-50 inline-flex items-center gap-1.5"
            >
              <Lock className="w-3.5 h-3.5" /> Lock App Now
            </button>
          </div>
        </div>
      )}

      {/* Change PIN Flow */}
      {(mode === 'change_verify_current' || mode === 'change_enter_new' || mode === 'change_confirm_new') && (
        <div className="rounded-2xl border border-indigo-200 bg-white p-4 sm:p-5 space-y-4" data-testid="change-pin-panel">
          <div className="flex items-center justify-between pb-2 border-b border-slate-100">
            <span className="text-sm font-bold text-slate-900">
              {mode === 'change_verify_current'
                ? 'Verify Current PIN'
                : mode === 'change_enter_new'
                  ? 'Enter New PIN'
                  : 'Confirm New PIN'}
            </span>
            <button type="button" onClick={resetFlow} className="text-xs font-semibold text-slate-500 hover:text-slate-700">
              Cancel
            </button>
          </div>

          {mode === 'change_enter_new' && (
            <div className="flex justify-center gap-2">
              {([4, 6] as PinLength[]).map(len => (
                <button
                  key={len}
                  type="button"
                  data-testid={`change-pin-length-${len}`}
                  onClick={() => {
                    setSetupLength(len);
                    setPinInput('');
                    setError(null);
                  }}
                  className={`h-9 px-3 rounded-xl text-xs font-bold border ${
                    setupLength === len
                      ? 'bg-indigo-700 text-white border-indigo-700'
                      : 'bg-white text-slate-700 border-slate-300'
                  }`}
                >
                  {len} digits
                </button>
              ))}
            </div>
          )}

          <PinPad
            value={pinInput}
            length={mode === 'change_verify_current' ? pinLength : setupLength}
            onChange={
              mode === 'change_verify_current'
                ? handleChangeVerifyCurrent
                : mode === 'change_enter_new'
                  ? handleChangeEnterNew
                  : handleChangeConfirmNew
            }
            disabled={busy}
            error={error}
            label={
              mode === 'change_verify_current'
                ? `Enter your current ${pinLength}-digit PIN`
                : mode === 'change_enter_new'
                  ? `Enter your new ${setupLength}-digit PIN`
                  : `Confirm your new ${setupLength}-digit PIN`
            }
          />
        </div>
      )}

      {/* Disable App Lock Verification */}
      {mode === 'disable_verify' && (
        <div className="rounded-2xl border border-rose-200 bg-white p-4 sm:p-5 space-y-4" data-testid="disable-app-lock-panel">
          <div className="flex items-center justify-between pb-2 border-b border-slate-100">
            <span className="text-sm font-bold text-rose-800">Confirm PIN to Disable App Lock</span>
            <button type="button" onClick={resetFlow} className="text-xs font-semibold text-slate-500 hover:text-slate-700">
              Cancel
            </button>
          </div>
          <PinPad
            value={pinInput}
            length={pinLength}
            onChange={handleDisableVerify}
            disabled={busy}
            error={error}
            label={`Enter your ${pinLength}-digit PIN to disable`}
          />
        </div>
      )}
    </div>
  );
};
