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

test.describe('Bank Details Settings & PDF Invoice Integration', () => {
  test.beforeEach(async () => {
    await assertEmulatorsReady();
    await clearEmulators();
  });

  test('owner saves, masks/reveals, edits, persists bank details and generates invoice PDF', async ({ browser }, info) => {
    const uniq = `bd-${info.project.name}-${Date.now()}`;
    const adminEmail = `admin-${uniq}@shop.test`;
    const ownerEmail = `owner-${uniq}@shop.test`;
    const shopName = `Bank Test Silks ${uniq}`;
    const shopGstin = gstin('37AAACH7409R1Z');

    await createAdmin(adminEmail, 'Admin@12345');
    const adminCtx = await browser.newContext({ ...info.project.use });
    const admin = await adminCtx.newPage();
    await loginAsAdminAndOpenShops(admin, adminEmail, 'Admin@12345');

    const ctx = await browser.newContext({ ...info.project.use });
    const page = await ctx.newPage();

    await page.goto('/#/register-shop');
    await page.getByLabel('Shop / business name').fill(shopName);
    await page.getByLabel('Owner name').fill('Test Owner');
    await page.getByLabel('GSTIN').fill(shopGstin);
    await page.getByLabel('Mobile number').fill('9848022335');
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

    await page.goto('/#/settings?section=bank');
    await expect(page.getByTestId('bank-details-section')).toBeVisible();

    // Validation rejects invalid account number & IFSC
    await page.getByTestId('bank-name-input').fill('State Bank of India');
    await page.getByTestId('bank-branch-input').fill('Dharmavaram Main');
    await page.getByTestId('bank-holder-input').fill(shopName);
    await page.getByTestId('bank-account-input').fill('12345');
    await page.getByTestId('bank-ifsc-input').fill('BADIFSC');
    await page.getByTestId('save-bank-details-btn').click();
    await expect(page.getByText(/9 to 18 digits/i)).toBeVisible();
    await expect(page.getByText(/11-character Indian IFSC/i)).toBeVisible();

    // Save valid details (with lowercase IFSC normalized to uppercase)
    await page.getByTestId('bank-account-input').fill('123456789012');
    await page.getByTestId('bank-ifsc-input').fill('sbin0001234');
    await page.getByTestId('save-bank-details-btn').click();

    await expect(page.getByTestId('saved-bank-details-card')).toBeVisible({ timeout: 10000 });
    await expect(page.getByTestId('saved-bank-account-display')).toHaveText('••••••••9012');
    await expect(page.getByText('SBIN0001234')).toBeVisible();

    // Reveal & Hide toggle
    await page.getByTestId('toggle-reveal-bank-account-btn').click();
    await expect(page.getByTestId('saved-bank-account-display')).toHaveText('123456789012');
    await page.getByTestId('toggle-reveal-bank-account-btn').click();
    await expect(page.getByTestId('saved-bank-account-display')).toHaveText('••••••••9012');

    // Reload and verify persistence
    await page.reload();
    await page.goto('/#/settings?section=bank');
    await expect(page.getByTestId('saved-bank-details-card')).toBeVisible({ timeout: 10000 });
    await expect(page.getByTestId('saved-bank-account-display')).toHaveText('••••••••9012');

    // Edit previously saved details
    await page.getByTestId('edit-bank-details-btn').click();
    await page.getByTestId('bank-branch-input').fill('MG Road Branch');
    await page.getByTestId('save-bank-details-btn').click();
    await expect(page.getByTestId('saved-bank-details-card')).toBeVisible({ timeout: 10000 });
    await expect(page.getByText('MG Road Branch')).toBeVisible();

    // Open Invoice Designer preview with bank details
    await page.goto('/#/invoice-designer');
    await expect(page.locator('iframe, embed, object, canvas').first()).toBeVisible({ timeout: 15000 });

    await ctx.close();
  });
});
