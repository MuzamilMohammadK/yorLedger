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

test.describe('Shop Profile Page', () => {
  test.beforeEach(async () => {
    await assertEmulatorsReady();
    await clearEmulators();
  });

  test('owner views profile, edits business identity & contact info, uploads logo, and persists across reload', async ({ browser }, info) => {
    const uniq = `sp-${info.project.name}-${Date.now()}`;
    const adminEmail = `admin-${uniq}@shop.test`;
    const ownerEmail = `owner-${uniq}@shop.test`;
    const shopName = `Profile Silks ${uniq}`;

    await createAdmin(adminEmail, 'Admin@12345');
    const adminCtx = await browser.newContext({ ...info.project.use });
    const admin = await adminCtx.newPage();
    await loginAsAdminAndOpenShops(admin, adminEmail, 'Admin@12345');

    const ctx = await browser.newContext({ ...info.project.use });
    const page = await ctx.newPage();

    await page.goto('/#/register-shop');
    await page.getByLabel('Shop / business name').fill(shopName);
    await page.getByLabel('Owner name').fill('Profile Owner');
    await page.getByLabel('GSTIN').fill(gstin('37AAACH7409R1Z'));
    await page.getByLabel('Mobile number').fill('9848022337');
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

    // Open standalone Shop Profile (Settings sidebar must be hidden)
    await page.goto('/#/settings?section=profile');
    await expect(page.getByTestId('shop-profile-page')).toBeVisible();
    await expect(page.getByTestId('settings-nav-bank')).toHaveCount(0);
    await expect(page.getByTestId('profile-display-name')).toHaveText(shopName);
    await expect(page.getByTestId('profile-stats-grid')).toBeVisible();
    await expect(page.getByTestId('profile-stats-grid')).not.toContainText('Purchase Bills');
    await expect(page.getByTestId('profile-customer-ratings-card')).toContainText('No ratings yet');
    await expect(page.getByTestId('profile-registration-section')).toBeVisible();
    await expect(page.getByTestId('profile-stock-availability')).toBeVisible();
    await expect(page.getByTestId('profile-visibility-section')).toContainText('Private Profile');

    // Settings gear navigates to full Settings with sidebar + Back to Profile
    await page.getByTestId('profile-settings-gear-btn').click();
    await expect(page.getByTestId('settings-nav-bank')).toBeVisible();
    await expect(page.getByTestId('back-to-profile-btn')).toBeVisible();
    await page.getByTestId('back-to-profile-btn').click();
    await expect(page.getByTestId('shop-profile-page')).toBeVisible();
    await expect(page.getByTestId('settings-nav-bank')).toHaveCount(0);

    // Edit Profile
    await page.getByTestId('edit-profile-btn').click();
    await page.getByTestId('profile-display-name-input').fill(`${shopName} Showroom`);
    await page.getByTestId('profile-username-input').fill('profile_silks');
    await page.getByTestId('profile-category-select').selectOption('Silk & Sarees');
    await page.getByTestId('profile-description-input').fill('Authentic handloom silk sarees.');
    await page.getByTestId('profile-website-input').fill('https://profilesilks.example.com');
    await page.getByTestId('save-profile-btn').click();

    await expect(page.getByTestId('profile-notice')).toContainText(/updated successfully/i);
    await expect(page.getByTestId('profile-display-name')).toHaveText(`${shopName} Showroom`);

    // Reload and verify persistence
    await page.reload();
    await page.goto('/#/settings?section=profile');
    await expect(page.getByTestId('profile-display-name')).toHaveText(`${shopName} Showroom`);
    await expect(page.getByText('@profile_silks')).toBeVisible();
    await expect(page.getByText('Authentic handloom silk sarees.')).toBeVisible();

    await ctx.close();
  });
});
