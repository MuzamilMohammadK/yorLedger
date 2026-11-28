import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  testMatch: 'mobile-audit.spec.ts',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: 'http://127.0.0.1:4174',
    ...(process.env.CI ? {} : { channel: 'chrome' }),
    locale: 'en-IN',
    timezoneId: 'Asia/Kolkata',
  },
  webServer: {
    command: 'npx vite --port 4174 --strictPort --host 127.0.0.1',
    cwd: '../../web',
    url: 'http://127.0.0.1:4174/test-party-picker.html',
    reuseExistingServer: false,
    timeout: 60_000,
  },
  projects: [
    { name: 'pixel-7', use: { ...devices['Pixel 7'], hasTouch: true } },
    { name: 'iphone-14', use: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } },
  ],
});
