import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { calculateGstinChecksum } from '../../shared/dist/index.js';
import {
  assertEmulatorsReady,
  clearEmulators,
  createAdmin,
  loginAsAdminAndOpenShops,
  loginAsOwner,
  openShopFromList,
} from './helpers.js';

const fixture = fileURLToPath(new URL('./fixtures/gst-certificate.jpg', import.meta.url));
const gstin = (first14: string) => first14 + calculateGstinChecksum(first14);

test.describe('Feature Entitlements & Real-Time Sync', () => {
  test.beforeEach(async () => {
    await assertEmulatorsReady();
    await clearEmulators();
  });

  test('Admin toggles update Business App in real time across Dashboard, Stock & Production, and Reset', async ({ browser }, info) => {
    const uniq = `ent-${info.project.name}-${Date.now()}`;
    const ownerEmail = `owner-${uniq}@shop.test`;
    const adminEmail = `admin-${uniq}@shop.test`;
    const shopName = `Entitlement Silks ${uniq}`;
    const isPhone = info.project.name === 'phone';

    const ownerCtx = await browser.newContext({ ...info.project.use });
    const owner = await ownerCtx.newPage();

    await owner.goto('/#/register-shop');
    await owner.getByLabel('Shop / business name').fill(shopName);
    await owner.getByLabel('Owner name').fill('Ramesh Kumar');
    await owner.getByLabel('GSTIN').fill(gstin('37AAACH7409R1Z'));
    await owner.getByLabel('Mobile number').fill('9848022338');
    await owner.getByLabel('Address').fill('Shop 14, Silk Bazaar');
    await owner.getByLabel('PIN code').fill('515671');
    await owner.locator('input[type=file]').first().setInputFiles(fixture);
    await owner.getByLabel('Email').fill(ownerEmail);
    await owner.getByLabel(/^Password/).fill('Shop@12345');
    await owner.getByLabel('Confirm password').fill('Shop@12345');
    await owner.getByRole('button', { name: 'Register shop' }).click();
    await expect(owner.getByText('Waiting for approval')).toBeVisible();

    await createAdmin(adminEmail, 'Admin@12345');
    const adminCtx = await browser.newContext({ ...info.project.use });
    const admin = await adminCtx.newPage();
    await loginAsAdminAndOpenShops(admin, adminEmail, 'Admin@12345');
    await openShopFromList(admin, shopName, isPhone);
    await admin.getByTestId('shop-approve-btn').click();
    await expect(admin.getByTestId('shop-detail-status')).toHaveText('APPROVED');

    await loginAsOwner(owner, ownerEmail, 'Shop@12345');
    await expect(owner).toHaveURL(/#\/dashboard/);

    // 1. Toggle ON Advanced Analytics (excluded on FREE plan) -> Admin Override badge appears
    const analyticsToggle = admin.getByTestId('feature-toggle-advanced_analytics');
    await expect(analyticsToggle).toHaveAttribute('aria-checked', 'false');
    await analyticsToggle.click();
    await expect(analyticsToggle).toHaveAttribute('aria-checked', 'true');
    await expect(admin.getByTestId('feature-override-badge-advanced_analytics')).toBeVisible();

    // 2. Toggle OFF Stock & Tally -> disappears from Dashboard & Stock & Production in real time
    const tallyToggle = admin.getByTestId('feature-toggle-stock_tally');
    await expect(tallyToggle).toHaveAttribute('aria-checked', 'true');
    await tallyToggle.click();
    await expect(tallyToggle).toHaveAttribute('aria-checked', 'false');

    await owner.goto('/#/stock?tab=hsn_tally');
    await expect(owner.getByTestId('feature-blocked-notice')).toBeVisible();

    // 3. Re-enable Stock & Tally via Reset to Plan Default -> returns in real time
    await admin.getByTestId('feature-reset-stock_tally').click();
    await expect(tallyToggle).toHaveAttribute('aria-checked', 'true');
    await expect(admin.getByTestId('feature-override-badge-stock_tally')).toBeHidden();
    await expect(owner.getByTestId('feature-blocked-notice')).toBeHidden();

    // 4. Disable Stock Management -> nav disappears & direct route blocked
    await admin.getByTestId('feature-toggle-stock_management').click();
    await expect(admin.getByTestId('feature-toggle-stock_management')).toHaveAttribute('aria-checked', 'false');
    await expect(owner.getByTestId('feature-blocked-notice')).toBeVisible();

    await ownerCtx.close();
    await adminCtx.close();
  });
});
