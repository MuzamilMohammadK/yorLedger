import { test } from 'node:test';
import assert from 'node:assert';
import { compareSemver, evaluateUpdateStatus, validateVersionManifest } from '../version.js';

test('compareSemver orders versions properly', () => {
  assert.strictEqual(compareSemver('1.5.0', '1.5.0'), 0);
  assert.strictEqual(compareSemver('1.5.0', '1.6.0'), -1);
  assert.strictEqual(compareSemver('1.6.0', '1.5.0'), 1);
  assert.strictEqual(compareSemver('v1.2.4', '1.2.10'), -1);
});

test('evaluateUpdateStatus handles up-to-date, upgrade, no-downgrade, required, offline, and error', () => {
  const mkManifest = (version: string, minSupportedVersion?: string) =>
    validateVersionManifest({
      version,
      releaseDate: '2026-12-19',
      buildId: 'abc1234',
      channel: 'production',
      title: `Release ${version}`,
      minSupportedVersion,
      releases: [
        {
          version,
          releaseDate: '2026-12-19',
          title: `Release ${version}`,
          features: ['Feature A'],
          fixes: ['Fix B'],
          improvements: ['Improvement C']
        }
      ]
    });

  // TEST 1: Installed 1.5.0, Latest 1.5.0 -> up_to_date
  assert.strictEqual(evaluateUpdateStatus('1.5.0', mkManifest('1.5.0')), 'up_to_date');

  // TEST 2: Installed 1.5.0, Latest 1.6.0 -> update_available
  assert.strictEqual(evaluateUpdateStatus('1.5.0', mkManifest('1.6.0')), 'update_available');

  // TEST 3: Installed 1.6.0, Latest 1.5.0 -> up_to_date (never offer downgrade)
  assert.strictEqual(evaluateUpdateStatus('1.6.0', mkManifest('1.5.0')), 'up_to_date');

  // TEST 4: Metadata unavailable -> error
  assert.strictEqual(evaluateUpdateStatus('1.5.0', null, { error: 'Network error' }), 'error');
  assert.strictEqual(evaluateUpdateStatus('1.5.0', null), 'error');

  // Offline
  assert.strictEqual(evaluateUpdateStatus('1.5.0', null, { offline: true }), 'offline');

  // Minimum supported version -> update_required
  assert.strictEqual(evaluateUpdateStatus('1.5.0', mkManifest('1.7.0', '1.6.0')), 'update_required');

  // Mandatory flag -> update_required when installed < remote
  const mandatoryManifest = validateVersionManifest({
    version: '1.0.1',
    releaseDate: '2026-12-21',
    mandatory: true,
    platforms: {
      android: {
        downloadUrl: 'https://github.com/MuzamilMohammadK/yorLedger/releases/download/v1.0.1/YorLedger-1.0.1.apk',
        sha256: 'a'.repeat(64),
        packageId: 'com.yorledger.app',
        versionCode: 10001,
      },
      windows: {
        downloadUrl: 'https://github.com/MuzamilMohammadK/yorLedger/releases/download/v1.0.1/YorLedger-1.0.1-win-x64.exe',
        sha256: 'b'.repeat(64),
      },
      web: { url: 'https://yorledger-fbb71.web.app' },
    },
    releases: [],
  });
  assert.strictEqual(evaluateUpdateStatus('1.0.0', mandatoryManifest), 'update_required');
  assert.strictEqual(evaluateUpdateStatus('1.0.1', mandatoryManifest), 'up_to_date');
  assert.strictEqual(mandatoryManifest?.platforms?.android?.downloadUrl?.startsWith('https://'), true);

  // Rejects insecure http:// URLs in platforms
  const insecureManifest = validateVersionManifest({
    version: '1.0.2',
    platforms: { android: { downloadUrl: 'http://insecure.example.com/app.apk' } },
    releases: [],
  });
  assert.strictEqual(insecureManifest?.platforms?.android?.downloadUrl, undefined);
});

test('validateVersionManifest sorts releases descending and rejects invalid manifests', () => {
  assert.strictEqual(validateVersionManifest(null), null);
  assert.strictEqual(validateVersionManifest({ version: 'not-a-version' }), null);

  const m = validateVersionManifest({
    version: 'v1.6.0',
    releaseDate: '2026-12-19',
    buildId: 'deadbee',
    title: 'New Release',
    releases: [
      { version: '1.4.0', releaseDate: '2026-11-20', title: 'Older', features: [], fixes: [], improvements: ['Old'] },
      { version: '1.6.0', releaseDate: '2026-12-19', title: 'Newest', features: ['F1'], fixes: ['X1'], improvements: [] }
    ]
  });
  assert.ok(m);
  assert.strictEqual(m.version, '1.6.0');
  assert.strictEqual(m.releases[0].version, '1.6.0');
  assert.strictEqual(m.releases[1].version, '1.4.0');
});
