// PWA / App Update manager using vite-plugin-pwa (registerType: 'prompt').
// Never reloads silently while the user is editing; checks at startup and every hour.

export interface ChangelogEntry {
  version: string;
  date: string;
  changes: string[];
}

export interface VersionInfo {
  version: string;
  buildDate: string;
  changelog: ChangelogEntry[];
}

export interface AppUpdateState {
  status: 'up_to_date' | 'update_available' | 'checking' | 'offline';
  waitingWorker: boolean;
  bannerDismissed: boolean;
  online: boolean;
  error?: string | null;
}

type Listener = (s: AppUpdateState) => void;

const listeners = new Set<Listener>();
let state: AppUpdateState = {
  status: typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'up_to_date',
  waitingWorker: false,
  bannerDismissed: false,
  online: typeof navigator !== 'undefined' ? navigator.onLine : true,
  error: null
};

let updateSwFn: ((reloadPage?: boolean) => Promise<void>) | null = null;
let swReg: ServiceWorkerRegistration | null = null;
let initialized = false;

function emit(patch: Partial<AppUpdateState>) {
  state = { ...state, ...patch };
  for (const l of listeners) l(state);
}

export function subscribeAppUpdate(fn: Listener): () => void {
  listeners.add(fn);
  fn(state);
  return () => {
    listeners.delete(fn);
  };
}

export function getAppUpdateState(): AppUpdateState {
  return state;
}

export function dismissUpdateBanner() {
  emit({ bannerDismissed: true });
}

export function hasUnsavedWork(): boolean {
  // Detect open bill form or unsaved dialog
  if (typeof document === 'undefined') return false;
  return Boolean(document.querySelector('[data-unsaved-bill="true"], [data-jw-dialog], .jw-dialog'));
}

export async function initAppUpdater() {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  window.addEventListener('online', () => {
    emit({ online: true, status: state.waitingWorker ? 'update_available' : 'up_to_date' });
  });
  window.addEventListener('offline', () => {
    emit({ online: false, status: 'offline' });
  });

  try {
    const { registerSW } = await import('virtual:pwa-register');
    updateSwFn = registerSW({
      immediate: true,
      onNeedRefresh() {
        emit({ waitingWorker: true, status: 'update_available', bannerDismissed: false });
      },
      onOfflineReady() {
        // Offline cache ready
      },
      onRegisteredSW(_swUrl: string, r?: ServiceWorkerRegistration) {
        if (r) {
          swReg = r;
          if (r.waiting) {
            emit({ waitingWorker: true, status: 'update_available', bannerDismissed: false });
          }
          // Check every 1 hour in background
          window.setInterval(() => {
            if (navigator.onLine) r.update().catch(() => {});
          }, 60 * 60 * 1000);
        }
      }
    });
  } catch {
    // SW disabled in dev or unsupported environment
  }
}

export async function checkForAppUpdates(): Promise<AppUpdateState> {
  if (!navigator.onLine) {
    emit({ online: false, status: 'offline', error: 'You are offline. Connect to the internet to check for updates.' });
    return state;
  }
  emit({ status: 'checking', error: null });
  try {
    if (swReg) {
      await swReg.update();
      if (swReg.waiting) {
        emit({ waitingWorker: true, status: 'update_available', bannerDismissed: false });
        return state;
      }
    }
    emit({ status: state.waitingWorker ? 'update_available' : 'up_to_date' });
  } catch (e: any) {
    emit({ status: 'up_to_date', error: e?.message ?? 'Could not check for updates' });
  }
  return state;
}

export async function applyAppUpdate(confirmUnsaved?: () => boolean): Promise<boolean> {
  if (hasUnsavedWork()) {
    const ok = confirmUnsaved
      ? confirmUnsaved()
      : window.confirm('You have an open bill form. Unsaved changes may be lost. Update and reload now?');
    if (!ok) return false;
  }
  if (updateSwFn) {
    await updateSwFn(true);
    return true;
  }
  window.location.reload();
  return true;
}

/**
 * Clears Cache Storage caches and re-registers SW while preserving Firebase Auth IndexedDB
 * and localStorage offline drafts.
 */
export async function clearAppCacheAndReload() {
  if ('caches' in window) {
    const keys = await caches.keys();
    await Promise.all(keys.map(k => caches.delete(k)));
  }
  if ('serviceWorker' in navigator) {
    const regs = await navigator.serviceWorker.getRegistrations();
    await Promise.all(regs.map(r => r.update().catch(() => {})));
  }
  window.location.reload();
}

export async function fetchVersionInfo(): Promise<VersionInfo> {
  const fallback: VersionInfo = {
    version: '1.5.0',
    buildDate: '2026-11-27',
    changelog: []
  };
  try {
    const r = await fetch('./version.json', { cache: 'no-store' });
    if (!r.ok) return fallback;
    return (await r.json()) as VersionInfo;
  } catch {
    return fallback;
  }
}
