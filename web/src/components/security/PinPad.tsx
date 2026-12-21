import React, { useEffect } from 'react';
import { Delete } from 'lucide-react';
import { PinLength } from '../../lib/appLockCore';

interface PinPadProps {
  value: string;
  length: PinLength;
  onChange: (next: string) => void;
  disabled?: boolean;
  keyboardEnabled?: boolean;
  error?: string | null;
  label?: string;
}

const DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];

export const PinPad: React.FC<PinPadProps> = ({
  value,
  length,
  onChange,
  disabled = false,
  keyboardEnabled = true,
  error,
  label
}) => {
  useEffect(() => {
    if (!keyboardEnabled || disabled) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
        return;
      }
      if (/^\d$/.test(e.key) && value.length < length) {
        e.preventDefault();
        onChange(value + e.key);
      } else if (e.key === 'Backspace' && value.length > 0) {
        e.preventDefault();
        onChange(value.slice(0, -1));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [keyboardEnabled, disabled, value, length, onChange]);

  const pressDigit = (d: string) => {
    if (disabled || value.length >= length) return;
    onChange(value + d);
  };

  return (
    <div className="w-full max-w-xs mx-auto space-y-4">
      {label && <p className="text-center text-sm font-semibold text-slate-700">{label}</p>}

      {/* Masked PIN dot indicators */}
      <div
        className="flex items-center justify-center gap-3 py-2"
        role="status"
        aria-label={`${value.length} of ${length} digits entered`}
        data-testid="pin-dots"
      >
        {Array.from({ length }).map((_, i) => {
          const filled = i < value.length;
          return (
            <span
              key={i}
              className={`w-3.5 h-3.5 rounded-full border-2 transition-all ${
                filled
                  ? 'bg-indigo-700 border-indigo-700 scale-110'
                  : error
                    ? 'bg-transparent border-rose-400'
                    : 'bg-transparent border-slate-300'
              }`}
            />
          );
        })}
      </div>

      {error && (
        <p className="text-center text-xs font-semibold text-rose-600 min-h-[1rem]" role="alert" data-testid="pin-error">
          {error}
        </p>
      )}

      {/* Numeric keypad */}
      <div className="grid grid-cols-3 gap-2.5">
        {DIGITS.map(d => (
          <button
            key={d}
            type="button"
            disabled={disabled}
            data-testid={`pin-digit-${d}`}
            onClick={() => pressDigit(d)}
            className="h-13 py-3 rounded-2xl bg-white border border-slate-200 shadow-sm text-lg font-bold text-slate-900 hover:bg-slate-50 active:bg-indigo-50 active:border-indigo-300 disabled:opacity-50 transition-colors"
          >
            {d}
          </button>
        ))}
        <button
          type="button"
          disabled={disabled || value.length === 0}
          data-testid="pin-clear"
          onClick={() => onChange('')}
          className="h-13 py-3 rounded-2xl bg-slate-100 border border-slate-200 text-xs font-bold text-slate-600 hover:bg-slate-200 disabled:opacity-40 transition-colors"
        >
          Clear
        </button>
        <button
          type="button"
          disabled={disabled}
          data-testid="pin-digit-0"
          onClick={() => pressDigit('0')}
          className="h-13 py-3 rounded-2xl bg-white border border-slate-200 shadow-sm text-lg font-bold text-slate-900 hover:bg-slate-50 active:bg-indigo-50 active:border-indigo-300 disabled:opacity-50 transition-colors"
        >
          0
        </button>
        <button
          type="button"
          disabled={disabled || value.length === 0}
          data-testid="pin-backspace"
          aria-label="Backspace"
          onClick={() => onChange(value.slice(0, -1))}
          className="h-13 py-3 rounded-2xl bg-slate-100 border border-slate-200 text-slate-700 hover:bg-slate-200 disabled:opacity-40 flex items-center justify-center transition-colors"
        >
          <Delete className="w-5 h-5" />
        </button>
      </div>
    </div>
  );
};
