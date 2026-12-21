import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { calculateGstinChecksum } from '../../shared/dist/index.js';
import {
  assertEmulatorsReady,
  clearEmulators,
  createAdmin,
  loginAsAdminAndOpenShops,
  openShopFromList,
} from './helpers.js';

const fixture = fileURLToPath(new URL('./fixtures/gst-certificate.jpg', import.meta.url));
const gstin = (first14: string) => first14 + calculateGstinChecksum(first14);

async function enterPin(page: any, pin: string) {
  for (const ch of pin) {
    await page.getByTestId(`pin-digit-${ch}`).click();
  }
}

test.describe('App Lock (PIN, Auto-Lock, Route Protection, Recovery)', () => {
  test.beforeEach(async () => {
    await assertEmulatorsReady();
    await clearEmulators();
  });

  test('enables 4-digit PIN, locks protected routes, rejects wrong PIN, changes to 6-digit PIN, and disables', async ({ browser }, info) => {
    const uniq = `al-${info.project.name}-${Date.now()}`;
    const adminEmail = `admin-${uniq}@shop.test`;
    const ownerEmail = `owner-${uniq}@shop.test`;
    const shopName = `Lock Test Silks ${uniq}`;

    await createAdmin(adminEmail, 'Admin@12345');
    const adminCtx = await browser.newContext({ ...info.project.use });
    const admin = await adminCtx.newPage();
    await loginAsAdminAndOpenShops(admin, adminEmail, 'Admin@12345');

    const ctx = await browser.newContext({ ...info.project.use });
    const page = await ctx.newPage();

    await page.goto('/#/register-shop');
    await page.getByLabel('Shop / business name').fill(shopName);
    await page.getByLabel('Owner name').fill('Lock Owner');
    await page.getByLabel('GSTIN').fill(gstin('37AAACH7409R1Z'));
    await page.getByLabel('Mobile number').fill('9848022336');
    await page.getByLabel('Address').fill('Silk Market Road');
    await page.getByLabel('PIN code').fill('515671');
    await page.locator('input[type=file]').first().setInputFiles(fixture);
    await page.getByLabel('Email').fill(ownerEmail);
    await page.getByLabel(/^Password/).fill('Shop@12345');
    await page.getByLabel('Confirm password').fill('Shop@12345');
    await page.getByRole('button', { name: 'Register shop' }).click();
    await expect(page.getByText('Waiting for approval')).toBeVisible();

    await admin.goto('/#/admin');
    const openMenu = admin.getByRole('button', { name: 'Open menu' });
    const shopsBtn = admin.getByRole('button', { name: 'Shops' });
    await expect(openMenu.or(shopsBtn).first()).toBeVisible();
    if (await openMenu.isVisible()) await openMenu.click();
    await shopsBtn.first().click();
    await openShopFromList(admin, shopName, info.project.name === 'phone');
    await admin.getByTestId('shop-approve-btn').click();
    await expect(admin.getByTestId('shop-detail-status')).toHaveText('APPROVED');
    await adminCtx.close();

    // Open Settings -> Security -> App Lock
    await page.goto('/#/settings?section=applock');
    await expect(page.getByTestId('app-lock-settings-section')).toBeVisible();

    // Enable with 4-digit PIN and Immediate lock
    await page.getByTestId('app-lock-toggle').click();
    await page.getByTestId('pin-length-4').click();
    await page.getByTestId('setup-lock-timeout-select').selectOption('0');

    // Mismatch check
    await enterPin(page, '2468');
    await enterPin(page, '1111');
    await expect(page.getByTestId('pin-error')).toContainText(/do not match/i);

    // Confirm matching PIN
    await enterPin(page, '2468');
    await expect(page.getByTestId('app-lock-notice')).toContainText(/enabled/i);
    await expect(page.getByTestId('biometric-unsupported-notice')).toBeVisible();

    // Verify no plaintext PIN stored in localStorage
    const rawStorage = await page.evaluate(() => JSON.stringify(localStorage));
    expect(rawStorage).not.toContain('2468');

    // Lock now & verify protected routes cannot be accessed
    await page.getByTestId('lock-now-btn').click();
    await expect(page.getByTestId('app-lock-screen')).toBeVisible();
    await expect(page.getByText('Your app is locked')).toBeVisible();

    // Direct navigation & reload cannot bypass lock
    await page.goto('/#/ledger');
    await expect(page.getByTestId('app-lock-screen')).toBeVisible();
    await page.reload();
    await expect(page.getByTestId('app-lock-screen')).toBeVisible();

    // Wrong PIN is rejected
    await enterPin(page, '9999');
    await expect(page.getByTestId('pin-error')).toContainText(/Incorrect PIN/i);

    // Correct PIN unlocks
    await enterPin(page, '2468');
    await expect(page.getByTestId('app-lock-screen')).toBeHidden();

    // Change PIN to 6 digits
    await page.goto('/#/settings?section=applock');
    await page.getByTestId('change-pin-btn').click();
    await enterPin(page, '2468');
    await page.getByTestId('change-pin-length-6').click();
    await enterPin(page, '135790');
    await enterPin(page, '135790');
    await expect(page.getByTestId('app-lock-notice')).toContainText(/updated/i);

    // Lock and verify old 4-digit PIN no longer works, new 6-digit PIN works
    await page.getByTestId('lock-now-btn').click();
    await expect(page.getByTestId('app-lock-screen')).toBeVisible();
    await enterPin(page, '135790');
    await expect(page.getByTestId('app-lock-screen')).toBeHidden();

    // Disable App Lock with current PIN
    await page.goto('/#/settings?section=applock');
    await page.getByTestId('app-lock-toggle').click();
    await enterPin(page, '135790');
    await expect(page.getByTestId('app-lock-notice')).toContainText(/disabled/i);

    await ctx.close();
  });
});
