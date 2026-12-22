// PWA / App Update manager using vite-plugin-pwa (registerType: 'prompt') + remote version.json manifest.
// Never reloads silently while the user is editing; checks at startup and every hour.
import {
  UpdateAvailabilityStatus,
  VersionManifest,
  evaluateUpdateStatus,
  validateVersionManifest
} from '@yorbalance/shared';
import { registerPlugin } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import { isAndroidApp, isDesktopApp, isWebsite, openExternal } from './platform';

interface AppUpdaterNativePlugin {
  getInstalledInfo(): Promise<{
    packageName: string;
    versionName: string;
    versionCode: number;
    signingCertSha256: string;
  }>;
  downloadAndInstallApk(options: {
    url: string;
    expectedSha256?: string;
    minVersionCode?: number;
  }): Promise<{ launchedInstaller: boolean; sha256: string; versionCode: number }>;
}

const AppUpdaterNative = registerPlugin<AppUpdaterNativePlugin>('AppUpdater');

export type { ReleaseEntry, VersionManifest } from '@yorbalance/shared';

const REMOTE_MANIFEST_URL = 'https://yorledger-fbb71.web.app/version.json';
const GITHUB_LATEST_RELEASE_API = 'https://api.github.com/repos/MuzamilMohammadK/yorLedger/releases/latest';
const GITHUB_RELEASES_PAGE = 'https://github.com/MuzamilMohammadK/yorLedger/releases/latest';
const DISMISSED_VERSION_KEY = 'yl_dismissed_update_version';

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
  canApplyUpdate: boolean;
  platform: 'android' | 'windows' | 'web';
  online: boolean;
  lastCheckedAt: string | null;
  error?: string | null;
}

type Listener = (s: AppUpdateState) => void;

function currentPlatform(): 'android' | 'windows' | 'web' {
  if (isAndroidApp) return 'android';
  if (isDesktopApp) return 'windows';
  return 'web';
}

function getDismissedVersion(): string | null {
  try {
    return localStorage.getItem(DISMISSED_VERSION_KEY);
  } catch {
    return null;
  }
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
  canApplyInBrowser: isWebsite,
  canApplyUpdate: true,
  platform: currentPlatform(),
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
  if (state.status === 'update_required') return; // Mandatory updates cannot be dismissed
  if (state.latestVersion) {
    try {
      localStorage.setItem(DISMISSED_VERSION_KEY, state.latestVersion);
    } catch {
      // Ignore storage errors
    }
  }
  emit({ bannerDismissed: true });
}

export function remindMeLater() {
  dismissUpdateBanner();
}

export function hasUnsavedWork(): boolean {
  if (typeof document === 'undefined') return false;
  return Boolean(document.querySelector('[data-unsaved-bill="true"], [data-unsaved-form="true"], [data-jw-dialog], .jw-dialog'));
}

async function fetchManifestFromGithubFallback(): Promise<VersionManifest> {
  const res = await fetch(GITHUB_LATEST_RELEASE_API, {
    headers: { Accept: 'application/vnd.github+json' },
    cache: 'no-store'
  });
  if (!res.ok) {
    throw new Error(`Could not fetch release metadata (HTTP ${res.status})`);
  }
  const gh = await res.json();
  const ver = String(gh?.tag_name ?? '').replace(/^v/i, '');
  const assets: Array<{ name?: string; browser_download_url?: string }> = Array.isArray(gh?.assets) ? gh.assets : [];
  const apk = assets.find(a => String(a.name ?? '').endsWith('.apk'));
  const exe = assets.find(a => String(a.name ?? '').endsWith('.exe'));
  const parsed = validateVersionManifest({
    version: ver,
    releaseDate: String(gh?.published_at ?? '').slice(0, 10),
    buildId: String(gh?.tag_name ?? ''),
    channel: 'production',
    title: String(gh?.name || `YorLedger ${ver}`),
    platforms: {
      android: apk?.browser_download_url ? { downloadUrl: apk.browser_download_url, distribution: 'apk' } : undefined,
      windows: exe?.browser_download_url ? { downloadUrl: exe.browser_download_url, installerName: exe.name } : undefined,
      web: { url: 'https://yorledger-fbb71.web.app' }
    },
    releases: [
      {
        version: ver,
        releaseDate: String(gh?.published_at ?? '').slice(0, 10),
        title: String(gh?.name || `YorLedger ${ver}`),
        features: [],
        fixes: [],
        improvements: gh?.body ? [String(gh.body).slice(0, 500)] : []
      }
    ]
  });
  if (!parsed) throw new Error('Invalid GitHub release metadata');
  return parsed;
}

export async function fetchLatestVersionManifest(): Promise<VersionManifest> {
  // Web uses same-origin ./version.json; Android APK & Windows Desktop must fetch the remote hosted manifest,
  // never their locally bundled version.json.
  const url = isWebsite ? `./version.json?_t=${Date.now()}` : `${REMOTE_MANIFEST_URL}?_t=${Date.now()}`;
  try {
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) {
      throw new Error(`Could not fetch release metadata (HTTP ${res.status})`);
    }
    const raw = await res.json();
    const parsed = validateVersionManifest(raw);
    if (!parsed) {
      throw new Error('Invalid release metadata format');
    }
    return parsed;
  } catch (err) {
    if (!isWebsite) {
      return await fetchManifestFromGithubFallback();
    }
    throw err;
  }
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
    const dismissed =
      nextStatus === 'update_required'
        ? false
        : isNewerDiscovery
          ? getDismissedVersion() === manifest.version
          : state.bannerDismissed;

    emit({
      status: nextStatus,
      latestVersion: manifest.version,
      remoteManifest: manifest,
      waitingWorker: waiting,
      bannerDismissed: dismissed,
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

  // Android resume check (throttled to at most once every 15 minutes to avoid excessive requests)
  if (isAndroidApp) {
    CapApp.addListener('appStateChange', ({ isActive }) => {
      if (!isActive || !navigator.onLine) return;
      const lastMs = state.lastCheckedAt ? Date.parse(state.lastCheckedAt) : 0;
      if (!lastMs || Date.now() - lastMs > 15 * 60 * 1000) {
        checkForAppUpdates().catch(() => {});
      }
    }).catch(() => {});
  }
}

async function fetchApkExpectedSha256(downloadUrl: string): Promise<string> {
  try {
    const idx = downloadUrl.lastIndexOf('/');
    if (idx <= 0) return '';
    const sumsUrl = `${downloadUrl.slice(0, idx)}/SHA256SUMS.txt`;
    const filename = downloadUrl.slice(idx + 1);
    const res = await fetch(sumsUrl, { cache: 'no-store' });
    if (!res.ok) return '';
    const text = await res.text();
    for (const line of text.split(/\r?\n/)) {
      const parts = line.trim().split(/\s+/);
      if (parts.length >= 2 && parts[1].replace(/^\.\//, '') === filename) {
        return parts[0].toLowerCase();
      }
    }
  } catch {
    // Non-fatal; native updater still verifies packageName, higher versionCode, and signing certificate
  }
  return '';
}

export async function applyAppUpdate(confirmUnsaved?: () => boolean): Promise<boolean> {
  if (hasUnsavedWork()) {
    const ok = confirmUnsaved
      ? confirmUnsaved()
      : window.confirm('You have unsaved changes. Update now?');
    if (!ok) return false;
  }

  // Android: Play Store listing if Play Store distributed, or native verified APK download + installer
  // (verifies SHA-256, package ID, higher versionCode, and matching signing certificate before launching installer).
  if (isAndroidApp) {
    const androidInfo = state.remoteManifest?.platforms?.android;
    if (androidInfo?.distribution === 'play_store' && androidInfo.storeUrl) {
      openExternal(androidInfo.storeUrl);
      return true;
    }
    const apkUrl = androidInfo?.downloadUrl || '';
    if (!apkUrl.startsWith('https://')) {
      openExternal(GITHUB_RELEASES_PAGE);
      return true;
    }
    try {
      emit({ status: 'checking', error: null });
      const expectedSha256 = await fetchApkExpectedSha256(apkUrl);
      await AppUpdaterNative.downloadAndInstallApk({
        url: apkUrl,
        expectedSha256: expectedSha256 || undefined
      });
      emit({
        status: state.remoteManifest ? evaluateUpdateStatus(INSTALLED_VERSION, state.remoteManifest, { offline: false }) : 'update_available',
        error: null
      });
      return true;
    } catch (e: any) {
      const msg = e?.message || 'Could not install APK update.';
      emit({
        status: state.remoteManifest ? evaluateUpdateStatus(INSTALLED_VERSION, state.remoteManifest, { offline: false }) : 'error',
        error: msg
      });
      throw new Error(msg);
    }
  }

  // Windows Desktop: launch verified HTTPS installer download while preserving %APPDATA% & Firebase session.
  if (isDesktopApp) {
    const winInfo = state.remoteManifest?.platforms?.windows;
    const targetUrl = winInfo?.downloadUrl || GITHUB_RELEASES_PAGE;
    openExternal(targetUrl);
    return true;
  }

  // Web: activate waiting Service Worker or clear Cache Storage and reload.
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
