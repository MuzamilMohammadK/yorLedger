// PWA / App Update manager using vite-plugin-pwa (registerType: 'prompt') + remote version.json manifest.
// Never reloads silently while the user is editing; checks at startup and every hour.
import {
  UpdateAvailabilityStatus,
  VersionManifest,
  evaluateUpdateStatus,
  validateVersionManifest
} from '@yorbalance/shared';

export type { ReleaseEntry, VersionManifest } from '@yorbalance/shared';

export const INSTALLED_VERSION: string =
  typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '1.2.4';
export const INSTALLED_BUILD_DATE: string =
  typeof __APP_BUILD_DATE__ !== 'undefined' ? __APP_BUILD_DATE__ : '';
export const INSTALLED_BUILD_ID: string =
  typeof __APP_BUILD_ID__ !== 'undefined' ? __APP_BUILD_ID__ : '';
export const INSTALLED_CHANNEL: string =
  typeof __APP_CHANNEL__ !== 'undefined' ? __APP_CHANNEL__ : 'production';

export interface AppUpdateState {
  status: UpdateAvailabilityStatus;
  installedVersion: string;
  installedBuildDate: string;
  installedBuildId: string;
  installedChannel: string;
  latestVersion: string | null;
  remoteManifest: VersionManifest | null;
  waitingWorker: boolean;
  bannerDismissed: boolean;
  canApplyInBrowser: boolean;
  online: boolean;
  lastCheckedAt: string | null;
  error?: string | null;
}

type Listener = (s: AppUpdateState) => void;

function isWebHostedRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  return window.location.protocol === 'http:' || window.location.protocol === 'https:';
}

const listeners = new Set<Listener>();
let state: AppUpdateState = {
  status: typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'up_to_date',
  installedVersion: INSTALLED_VERSION,
  installedBuildDate: INSTALLED_BUILD_DATE,
  installedBuildId: INSTALLED_BUILD_ID,
  installedChannel: INSTALLED_CHANNEL,
  latestVersion: null,
  remoteManifest: null,
  waitingWorker: false,
  bannerDismissed: false,
  canApplyInBrowser: isWebHostedRuntime(),
  online: typeof navigator !== 'undefined' ? navigator.onLine : true,
  lastCheckedAt: null,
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
  if (typeof document === 'undefined') return false;
  return Boolean(document.querySelector('[data-unsaved-bill="true"], [data-unsaved-form="true"], [data-jw-dialog], .jw-dialog'));
}

export async function fetchLatestVersionManifest(): Promise<VersionManifest> {
  const res = await fetch(`./version.json?_t=${Date.now()}`, { cache: 'no-store' });
  if (!res.ok) {
    throw new Error(`Could not fetch release metadata (HTTP ${res.status})`);
  }
  const raw = await res.json();
  const parsed = validateVersionManifest(raw);
  if (!parsed) {
    throw new Error('Invalid release metadata format');
  }
  return parsed;
}

export async function checkForAppUpdates(): Promise<AppUpdateState> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    emit({
      online: false,
      status: 'offline',
      error: 'You are offline. Connect to the internet to check for updates.'
    });
    return state;
  }

  emit({ status: 'checking', error: null });
  let waiting = state.waitingWorker;

  try {
    if (swReg) {
      await swReg.update();
      if (swReg.waiting) waiting = true;
    }
  } catch {
    // Continue to remote version.json check even if SW update call fails
  }

  try {
    const manifest = await fetchLatestVersionManifest();
    const nextStatus = evaluateUpdateStatus(INSTALLED_VERSION, manifest, {
      offline: false,
      waitingWorker: waiting
    });
    const prevLatest = state.latestVersion;
    const isNewerDiscovery =
      (nextStatus === 'update_available' || nextStatus === 'update_required') &&
      prevLatest !== manifest.version;

    emit({
      status: nextStatus,
      latestVersion: manifest.version,
      remoteManifest: manifest,
      waitingWorker: waiting,
      bannerDismissed: isNewerDiscovery ? false : state.bannerDismissed,
      lastCheckedAt: new Date().toISOString(),
      error: null
    });
  } catch (e: any) {
    emit({
      status: waiting ? 'update_available' : 'error',
      waitingWorker: waiting,
      lastCheckedAt: new Date().toISOString(),
      error: e?.message ?? 'Could not check for updates'
    });
  }
  return state;
}

export async function initAppUpdater() {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  window.addEventListener('online', () => {
    emit({ online: true });
    checkForAppUpdates().catch(() => {});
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
          window.setInterval(() => {
            if (navigator.onLine) checkForAppUpdates().catch(() => {});
          }, 60 * 60 * 1000);
        }
      }
    });
  } catch {
    // SW disabled in dev or unsupported environment
  }

  // Initial non-blocking version check at startup
  if (navigator.onLine) {
    checkForAppUpdates().catch(() => {});
  }
}

export async function applyAppUpdate(confirmUnsaved?: () => boolean): Promise<boolean> {
  if (hasUnsavedWork()) {
    const ok = confirmUnsaved
      ? confirmUnsaved()
      : window.confirm('You have unsaved changes. Update and reload now?');
    if (!ok) return false;
  }
  if (updateSwFn && state.waitingWorker) {
    await updateSwFn(true);
    return true;
  }
  await clearAppCacheAndReload();
  return true;
}

/**
 * Clears Cache Storage caches and activates any waiting SW while preserving
 * Firebase Auth IndexedDB and localStorage offline drafts.
 */
export async function clearAppCacheAndReload() {
  if ('caches' in window) {
    const keys = await caches.keys();
    await Promise.all(keys.map(k => caches.delete(k)));
  }
  if ('serviceWorker' in navigator) {
    const regs = await navigator.serviceWorker.getRegistrations();
    for (const r of regs) {
      await r.update().catch(() => {});
      if (r.waiting) {
        r.waiting.postMessage({ type: 'SKIP_WAITING' });
      }
    }
  }
  window.location.reload();
}
