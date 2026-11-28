import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  testMatch: 'mobile-audit.spec.ts',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  retries: process.env.CI ? 1 : 0,
  fullyParallel: false,
  workers: 1,
  reporter: [['list'], ['html', { open: 'never', outputFolder: '../../playwright-report-mobile' }]],
  outputDir: '../../test-results-mobile',
  use: {
    baseURL: 'http://127.0.0.1:4174',
    ...(process.env.CI ? {} : { channel: 'chrome' }),
    serviceWorkers: 'block',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: process.env.CI ? 'retain-on-failure' : 'off',
    locale: 'en-IN',
    timezoneId: 'Asia/Kolkata',
  },
  webServer: {
    command: 'npx vite --port 4174 --strictPort --host 127.0.0.1',
    cwd: '../../web',
    url: 'http://127.0.0.1:4174/test-party-picker.html',
    reuseExistingServer: false,
    timeout: 60_000,
    env: {
      VITE_USE_EMULATORS: 'true',
      VITE_FIREBASE_API_KEY: 'demo-key',
      VITE_FIREBASE_AUTH_DOMAIN: 'demo-yorledger.firebaseapp.com',
      VITE_FIREBASE_PROJECT_ID: 'demo-yorledger',
      VITE_FIREBASE_APP_ID: '1:1:web:1',
    },
  },
  projects: [
    { name: 'pixel-7', use: { ...devices['Pixel 7'], hasTouch: true } },
    { name: 'iphone-14', use: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } },
  ],
});
