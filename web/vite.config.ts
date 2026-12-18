import { defineConfig, Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import fs from 'node:fs';
import path from 'node:path';

const rootPkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../package.json'), 'utf8'));
const rawVersion = (process.env.VITE_APP_VERSION || rootPkg.version || '1.2.4').replace(/^v/i, '');
const buildDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
const buildId = process.env.GITHUB_SHA?.slice(0, 7) || `${buildDate.replace(/-/g, '')}-local`;
const appChannel = process.env.VITE_APP_CHANNEL || (process.env.VITE_USE_EMULATORS === 'true' ? 'staging' : 'production');

// Test builds (VITE_USE_EMULATORS=true) must reach the local Firebase emulators, which the
// production Content-Security-Policy blocks. Widen connect-src only for those builds.
const emulatorCsp = (): Plugin => ({
  name: 'emulator-csp',
  transformIndexHtml(html) {
    if (process.env.VITE_USE_EMULATORS !== 'true') return html;
    return html
      .replace("connect-src 'self'", "connect-src 'self' http://127.0.0.1:9099 http://127.0.0.1:8080 ws://127.0.0.1:8080 http://127.0.0.1:5001")
      .replace("img-src 'self'", "img-src 'self' https://www.google.com")
      .replace('frame-src ', 'frame-src http://127.0.0.1:9099 ');
  }
});

// Stamp dist/version.json with the exact built version, date, buildId, and channel so
// deployed metadata always matches the bundle's installed __APP_VERSION__.
const stampVersionManifest = (): Plugin => ({
  name: 'stamp-version-manifest',
  writeBundle(options) {
    const outDir = options.dir || path.resolve(__dirname, 'dist');
    const srcPath = path.resolve(__dirname, 'public/version.json');
    const dstPath = path.resolve(outDir, 'version.json');
    try {
      const manifest = JSON.parse(fs.readFileSync(srcPath, 'utf8'));
      manifest.version = rawVersion;
      manifest.releaseDate = buildDate;
      manifest.buildId = buildId;
      manifest.channel = appChannel;
      if (Array.isArray(manifest.releases) && manifest.releases.length > 0) {
        manifest.releases[0].version = rawVersion;
        manifest.releases[0].releaseDate = buildDate;
        manifest.releases[0].buildId = buildId;
      }
      fs.writeFileSync(dstPath, JSON.stringify(manifest, null, 2));
    } catch {
      // Keep public/version.json copy if stamping fails
    }
  }
});

// base './' so the same build works on Firebase Hosting, inside the Android APK
// (Capacitor) and inside the desktop app (Electron, loaded from app://).
export default defineConfig({
  base: './',
  define: {
    __APP_VERSION__: JSON.stringify(rawVersion),
    __APP_BUILD_DATE__: JSON.stringify(buildDate),
    __APP_BUILD_ID__: JSON.stringify(buildId),
    __APP_CHANNEL__: JSON.stringify(appChannel)
  },
  plugins: [
    react(),
    emulatorCsp(),
    stampVersionManifest(),
    VitePWA({
      registerType: 'prompt',
      includeAssets: ['favicon.png', 'icon-192.png', 'icon-512.png', 'icon-512-maskable.png'],
      manifest: {
        name: 'YorLedger',
        short_name: 'YorLedger',
        description: 'Ledger, GST billing, and stock management for silk and saree shops',
        start_url: '/',
        scope: '/',
        theme_color: '#284567',
        background_color: '#f7f5f0',
        display: 'standalone',
        icons: [
          {
            src: './icon-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any'
          },
          {
            src: './icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any'
          },
          {
            src: './icon-512-maskable.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable'
          }
        ]
      },
      workbox: {
        cacheId: `yorledger-v${rawVersion}`,
        cleanupOutdatedCaches: true,
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
        globPatterns: ['**/*.{js,css,html,png,svg,json,woff2}'],
        globIgnores: ['**/version.json'],
        navigateFallbackDenylist: [/^\/__/, /^\/\.well-known\//, /^\/i\//],
        runtimeCaching: [
          {
            urlPattern: /\/version\.json(\?.*)?$/i,
            handler: 'NetworkOnly'
          },
          {
            urlPattern: /^https:\/\/.*cloudfunctions\.net\/.*/i,
            handler: 'NetworkOnly'
          },
          {
            urlPattern: /\/i\/.*/i,
            handler: 'NetworkOnly'
          },
          {
            urlPattern: /\.pdf(\?.*)?$/i,
            handler: 'NetworkOnly'
          }
        ]
      }
    })
  ],
  server: { port: 5173 },
  build: { sourcemap: false }
});
