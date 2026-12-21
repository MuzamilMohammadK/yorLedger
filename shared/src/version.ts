export interface ReleaseEntry {
  version: string;
  releaseDate: string;
  buildId?: string;
  title: string;
  features: string[];
  fixes: string[];
  improvements: string[];
  breaking?: string[];
  minSupportedVersion?: string;
}

export interface PlatformAndroidUpdate {
  downloadUrl?: string;
  storeUrl?: string;
  sha256?: string;
  packageId?: string;
  versionCode?: number;
  distribution?: 'apk' | 'play_store';
}

export interface PlatformWindowsUpdate {
  downloadUrl?: string;
  sha256?: string;
  installerName?: string;
}

export interface PlatformWebUpdate {
  url?: string;
}

export interface VersionManifestPlatforms {
  android?: PlatformAndroidUpdate;
  windows?: PlatformWindowsUpdate;
  web?: PlatformWebUpdate;
}

export interface VersionManifest {
  version: string;
  releaseDate: string;
  buildId: string;
  channel: 'production' | 'staging' | 'development';
  title: string;
  minSupportedVersion?: string;
  mandatory?: boolean;
  platforms?: VersionManifestPlatforms;
  releases: ReleaseEntry[];
}

export type UpdateAvailabilityStatus =
  | 'up_to_date'
  | 'update_available'
  | 'update_required'
  | 'checking'
  | 'offline'
  | 'error';

function parseSemverParts(v: string): [number, number, number] | null {
  const clean = v.trim().replace(/^v/i, '').split('-')[0].split('+')[0];
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(clean);
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

/**
 * Compares two semantic versions (e.g. "1.5.0" vs "1.6.0").
 * Returns -1 if a < b, 0 if a === b, 1 if a > b.
 */
export function compareSemver(a: string, b: string): -1 | 0 | 1 {
  const pa = parseSemverParts(a);
  const pb = parseSemverParts(b);
  if (!pa || !pb) {
    if (a === b) return 0;
    return a < b ? -1 : 1;
  }
  for (let i = 0; i < 3; i++) {
    if (pa[i] < pb[i]) return -1;
    if (pa[i] > pb[i]) return 1;
  }
  return 0;
}

function asStringArray(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v.filter((x): x is string => typeof x === 'string' && x.trim().length > 0);
}

function asHttpsUrl(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  const trimmed = v.trim();
  if (!trimmed.startsWith('https://')) return undefined;
  return trimmed;
}

function asSha256(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  const trimmed = v.trim().toLowerCase();
  return /^[a-f0-9]{64}$/.test(trimmed) ? trimmed : undefined;
}

function parsePlatforms(raw: unknown): VersionManifestPlatforms | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const p = raw as Record<string, unknown>;
  const out: VersionManifestPlatforms = {};
  if (p.android && typeof p.android === 'object') {
    const a = p.android as Record<string, unknown>;
    out.android = {
      downloadUrl: asHttpsUrl(a.downloadUrl),
      storeUrl: asHttpsUrl(a.storeUrl),
      sha256: asSha256(a.sha256),
      packageId: typeof a.packageId === 'string' ? a.packageId.trim() : undefined,
      versionCode: typeof a.versionCode === 'number' && Number.isInteger(a.versionCode) ? a.versionCode : undefined,
      distribution: a.distribution === 'play_store' ? 'play_store' : 'apk',
    };
  }
  if (p.windows && typeof p.windows === 'object') {
    const w = p.windows as Record<string, unknown>;
    out.windows = {
      downloadUrl: asHttpsUrl(w.downloadUrl),
      sha256: asSha256(w.sha256),
      installerName: typeof w.installerName === 'string' ? w.installerName.trim() : undefined,
    };
  }
  if (p.web && typeof p.web === 'object') {
    const wb = p.web as Record<string, unknown>;
    out.web = { url: asHttpsUrl(wb.url) };
  }
  return Object.keys(out).length ? out : undefined;
}

/** Validates untrusted remote version.json without executing any code. */
export function validateVersionManifest(raw: unknown): VersionManifest | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.version !== 'string' || !parseSemverParts(obj.version)) return null;
  const releaseDate = typeof obj.releaseDate === 'string' ? obj.releaseDate : (typeof obj.buildDate === 'string' ? obj.buildDate : '');
  const buildId = typeof obj.buildId === 'string' ? obj.buildId : '';
  const channel = obj.channel === 'staging' || obj.channel === 'development' ? obj.channel : 'production';
  const title = typeof obj.title === 'string' ? obj.title : `YorLedger ${obj.version}`;
  const minSupportedVersion =
    typeof obj.minSupportedVersion === 'string' && parseSemverParts(obj.minSupportedVersion)
      ? obj.minSupportedVersion
      : undefined;

  const rawReleases = Array.isArray(obj.releases)
    ? obj.releases
    : Array.isArray(obj.changelog)
      ? obj.changelog
      : [];

  const releases: ReleaseEntry[] = rawReleases
    .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'))
    .map(r => ({
      version: typeof r.version === 'string' ? r.version : String(obj.version),
      releaseDate: typeof r.releaseDate === 'string' ? r.releaseDate : (typeof r.date === 'string' ? r.date : releaseDate),
      buildId: typeof r.buildId === 'string' ? r.buildId : undefined,
      title: typeof r.title === 'string' ? r.title : `Release ${typeof r.version === 'string' ? r.version : obj.version}`,
      features: asStringArray(r.features),
      fixes: asStringArray(r.fixes),
      improvements: asStringArray(r.improvements).length > 0 ? asStringArray(r.improvements) : asStringArray(r.changes),
      breaking: asStringArray(r.breaking),
      minSupportedVersion: typeof r.minSupportedVersion === 'string' ? r.minSupportedVersion : undefined,
    }))
    .sort((a, b) => compareSemver(b.version, a.version));

  const mandatory = obj.mandatory === true;
  const platforms = parsePlatforms(obj.platforms);

  return {
    version: obj.version.replace(/^v/i, ''),
    releaseDate,
    buildId,
    channel,
    title,
    minSupportedVersion,
    mandatory,
    platforms,
    releases,
  };
}

/**
 * Determines update status from installed version and remote manifest.
 * Never offers a downgrade when installed > remote.
 */
export function evaluateUpdateStatus(
  installedVersion: string,
  remote: VersionManifest | null,
  opts?: { offline?: boolean; error?: string | null; waitingWorker?: boolean }
): UpdateAvailabilityStatus {
  if (opts?.offline) return 'offline';
  if (opts?.error || !remote) return 'error';
  if (remote.minSupportedVersion && compareSemver(installedVersion, remote.minSupportedVersion) < 0) {
    return 'update_required';
  }
  const cmp = compareSemver(installedVersion, remote.version);
  if (cmp < 0) return remote.mandatory ? 'update_required' : 'update_available';
  if (cmp === 0 && opts?.waitingWorker) return 'update_available';
  return 'up_to_date';
}
