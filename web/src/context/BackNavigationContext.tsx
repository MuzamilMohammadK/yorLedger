import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { LogOut } from 'lucide-react';
import { isAndroidApp } from '../lib/platform';
import {
  AUTH_FALLBACK_ROUTES,
  BackLayerEntry,
  BackLayerPriority,
  pickTopBackLayer,
  resolveBackAction,
  ROOT_EXIT_ROUTES,
} from '../lib/backNavigationCore';

export type { BackLayerPriority } from '../lib/backNavigationCore';
export { resolveBackAction } from '../lib/backNavigationCore';

interface BackNavigationContextValue {
  registerLayer: (priority: BackLayerPriority, onClose: () => void) => () => void;
  handleBack: () => void;
}

const BackNavigationContext = createContext<BackNavigationContextValue | null>(null);

/**
 * Manages Android hardware back-button navigation and layered modal/overlay dismissal
 * across the entire application without introducing a second router.
 */
export const BackNavigationProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [exitConfirmOpen, setExitConfirmOpen] = useState(false);

  const layersRef = useRef<BackLayerEntry[]>([]);
  const seqRef = useRef(0);
  const routeDepthRef = useRef(0);
  const prevPathRef = useRef(pathname);
  const goingBackRef = useRef(false);
  const pathnameRef = useRef(pathname);
  const exitConfirmRef = useRef(exitConfirmOpen);
  const navigateRef = useRef(navigate);

  pathnameRef.current = pathname;
  exitConfirmRef.current = exitConfirmOpen;
  navigateRef.current = navigate;

  useEffect(() => {
    if (prevPathRef.current !== pathname) {
      if (goingBackRef.current) {
        goingBackRef.current = false;
      } else {
        routeDepthRef.current += 1;
      }
      prevPathRef.current = pathname;
    }
    if (!ROOT_EXIT_ROUTES.has(pathname) && exitConfirmOpen) {
      setExitConfirmOpen(false);
    }
  }, [pathname, exitConfirmOpen]);

  const registerLayer = useCallback((priority: BackLayerPriority, onClose: () => void) => {
    const id = Symbol('back-layer');
    const seq = ++seqRef.current;
    layersRef.current = [...layersRef.current, { id, priority, seq, onClose }];

    return () => {
      layersRef.current = layersRef.current.filter(layer => layer.id !== id);
    };
  }, []);

  const handleBack = useCallback(() => {
    const currentPath = pathnameRef.current;
    const stateIdx = typeof window.history.state?.idx === 'number' ? window.history.state.idx : 0;
    const historyIdx = Math.max(stateIdx, routeDepthRef.current);
    const layers = layersRef.current;

    const action = resolveBackAction({
      exitConfirmOpen: exitConfirmRef.current,
      hasLayers: layers.length > 0,
      pathname: currentPath,
      historyIdx,
    });

    if (action === 'close_exit_confirm') {
      setExitConfirmOpen(false);
      return;
    }

    if (action === 'close_layer') {
      // Highest priority first; within the same priority, most recently mounted (LIFO) first.
      pickTopBackLayer(layers)?.onClose();
      return;
    }

    if (action === 'show_exit_confirm') {
      setExitConfirmOpen(true);
      return;
    }

    if (action === 'go_back') {
      goingBackRef.current = true;
      routeDepthRef.current = Math.max(0, routeDepthRef.current - 1);
      navigateRef.current(-1);
      return;
    }

    // Deep-linked directly to an internal page with no prior history: return to root instead of exiting.
    const fallback = AUTH_FALLBACK_ROUTES.has(currentPath) ? '/login' : '/dashboard';
    navigateRef.current(fallback, { replace: true });
  }, []);

  useEffect(() => {
    // Allow automated tests to trigger the exact same back-button handler.
    const onCustomBack = () => handleBack();
    window.addEventListener('yorledger:back', onCustomBack);

    if (!isAndroidApp) {
      return () => {
        window.removeEventListener('yorledger:back', onCustomBack);
      };
    }

    let cancelled = false;
    let removeListener: (() => Promise<void> | void) | undefined;

    import('@capacitor/app').then(({ App }) => {
      if (cancelled) return;
      return App.addListener('backButton', () => {
        handleBack();
      }).then(handle => {
        if (cancelled) {
          handle.remove();
        } else {
          removeListener = () => handle.remove();
        }
      });
    });

    return () => {
      cancelled = true;
      window.removeEventListener('yorledger:back', onCustomBack);
      removeListener?.();
    };
  }, [handleBack]);

  // Escape key closes exit confirmation if open.
  useEffect(() => {
    if (!exitConfirmOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExitConfirmOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [exitConfirmOpen]);

  const confirmExit = useCallback(async () => {
    setExitConfirmOpen(false);
    if (isAndroidApp) {
      const { App } = await import('@capacitor/app');
      await App.exitApp();
    }
  }, []);

  return (
    <BackNavigationContext.Provider value={{ registerLayer, handleBack }}>
      {children}
      {exitConfirmOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="exit-app-title"
          data-testid="exit-confirm-dialog"
          className="fixed inset-0 z-[70] bg-slate-900/60 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-sm rounded-2xl bg-white border border-slate-200 shadow-2xl p-5 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-full bg-indigo-100 text-indigo-700 flex items-center justify-center shrink-0">
                <LogOut className="w-5 h-5" />
              </div>
              <div>
                <h3 id="exit-app-title" className="text-lg font-bold text-slate-900">
                  Exit YorLedger?
                </h3>
                <p className="mt-1 text-sm text-slate-600">
                  Are you sure you want to close the application?
                </p>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                data-testid="exit-cancel-btn"
                onClick={() => setExitConfirmOpen(false)}
                className="h-11 rounded-xl border-2 border-slate-300 text-sm font-bold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                data-testid="exit-confirm-btn"
                onClick={confirmExit}
                className="h-11 rounded-xl bg-indigo-700 hover:bg-indigo-800 text-white text-sm font-bold"
              >
                Exit
              </button>
            </div>
          </div>
        </div>
      )}
    </BackNavigationContext.Provider>
  );
};

/**
 * Registers an open modal, sheet, drawer, or overlay with the Android back-button handler.
 * Safe to call even if BackNavigationProvider is not mounted (no-op in isolated tests).
 */
export function useBackHandler(
  active: boolean,
  onClose: () => void,
  priority: BackLayerPriority = 'modal'
) {
  const ctx = useContext(BackNavigationContext);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!active || !ctx) return;
    return ctx.registerLayer(priority, () => onCloseRef.current());
  }, [active, ctx, priority]);
}
