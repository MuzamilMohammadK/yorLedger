import { defineConfig, Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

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

// base './' so the same build works on Firebase Hosting, inside the Android APK
// (Capacitor) and inside the desktop app (Electron, loaded from app://).
export default defineConfig({
  base: './',
  plugins: [
    react(),
    emulatorCsp(),
    VitePWA({
      registerType: 'prompt',
      includeAssets: ['favicon.png', 'icon-192.png', 'icon-512.png', 'icon-512-maskable.png', 'version.json'],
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
        cacheId: 'yorledger-v1.2.3',
        cleanupOutdatedCaches: true,
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
        globPatterns: ['**/*.{js,css,html,png,svg,json,woff2}'],
        navigateFallbackDenylist: [/^\/__/, /^\/\.well-known\//, /^\/i\//],
        runtimeCaching: [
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
