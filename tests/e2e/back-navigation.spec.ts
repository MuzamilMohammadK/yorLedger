import { test, expect, Page } from '@playwright/test';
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

async function triggerAndroidBack(page: Page) {
  await page.evaluate(() => {
    window.dispatchEvent(new Event('yorledger:back'));
  });
}

async function setupApprovedShop(browser: any, projectUse: any, tag: string) {
  const uniq = `nav-${tag}-${Date.now()}`;
  const ownerEmail = `owner-${uniq}@shop.test`;
  const adminEmail = `admin-${uniq}@shop.test`;
  const shopName = `Nav Silks ${uniq}`;

  const owner = await (await browser.newContext({ ...projectUse })).newPage();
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
  const admin = await (await browser.newContext({ ...projectUse })).newPage();
  await loginAsAdminAndOpenShops(admin, adminEmail, 'Admin@12345');
  await openShopFromList(admin, shopName, tag === 'phone');
  await admin.getByRole('button', { name: 'Approve' }).first().click();
  await expect(admin.getByText('APPROVED').first()).toBeVisible();
  await admin.close();

  await loginAsOwner(owner, ownerEmail, 'Shop@12345');
  await expect(owner).toHaveURL(/#\/dashboard/);
  return owner;
}

test.describe('Android back-button navigation', () => {
  test.beforeEach(async () => {
    await assertEmulatorsReady();
    await clearEmulators();
  });

  test('navigates Dashboard -> Ledger -> Dues -> Settings and back step-by-step with exit confirmation', async ({ browser }, info) => {
    const page = await setupApprovedShop(browser, info.project.use, info.project.name);

    // Navigate Dashboard -> Ledger -> Dues -> Settings
    if (info.project.name === 'phone') {
      await page.locator('nav').getByRole('link', { name: /Ledger/i }).click();
      await expect(page).toHaveURL(/#\/ledger/);

      await page.locator('nav').getByRole('link', { name: /Dues/i }).click();
      await expect(page).toHaveURL(/#\/dues/);

      await page.locator('nav').getByRole('button', { name: /More/i }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await page.getByRole('dialog').getByRole('link', { name: /Settings/i }).click();
      await expect(page).toHaveURL(/#\/settings/);
    } else {
      await page.locator('aside').getByRole('link', { name: /Ledger/i }).click();
      await expect(page).toHaveURL(/#\/ledger/);

      await page.locator('aside').getByRole('link', { name: /Dues/i }).click();
      await expect(page).toHaveURL(/#\/dues/);

      await page.locator('aside').getByRole('link', { name: /Settings/i }).click();
      await expect(page).toHaveURL(/#\/settings/);
    }

    // Back: Settings -> Dues
    await triggerAndroidBack(page);
    await expect(page).toHaveURL(/#\/dues/);

    // Back: Dues -> Ledger
    await triggerAndroidBack(page);
    await expect(page).toHaveURL(/#\/ledger/);

    // Back: Ledger -> Dashboard
    await triggerAndroidBack(page);
    await expect(page).toHaveURL(/#\/dashboard/);

    // Back on Dashboard -> Exit confirmation
    await triggerAndroidBack(page);
    const exitDialog = page.getByTestId('exit-confirm-dialog');
    await expect(exitDialog).toBeVisible();

    // Cancel exit -> Remain on Dashboard
    await page.getByTestId('exit-cancel-btn').click();
    await expect(exitDialog).toBeHidden();
    await expect(page).toHaveURL(/#\/dashboard/);

    // Back again -> Exit confirmation -> Back closes exit confirmation too
    await triggerAndroidBack(page);
    await expect(exitDialog).toBeVisible();
    await triggerAndroidBack(page);
    await expect(exitDialog).toBeHidden();
    await expect(page).toHaveURL(/#\/dashboard/);

    // Confirm exit button works cleanly
    await triggerAndroidBack(page);
    await expect(exitDialog).toBeVisible();
    await page.getByTestId('exit-confirm-btn').click();
    await expect(exitDialog).toBeHidden();

    await page.close();
  });

  test('closes modals, overlays, and sheets before navigating back without loops', async ({ browser }, info) => {
    const page = await setupApprovedShop(browser, info.project.use, info.project.name);

    // 1. Open NotificationCentre overlay -> Back closes overlay, remains on Dashboard
    await page.locator('[data-notif-bell="true"]').click();
    await expect(page.getByTestId('notification-centre')).toBeVisible();
    await triggerAndroidBack(page);
    await expect(page.getByTestId('notification-centre')).toBeHidden();
    await expect(page).toHaveURL(/#\/dashboard/);

    // 2. Open Dues filter overlay -> Back closes overlay, remains on Dues
    await page.goto('/#/dues');
    await expect(page).toHaveURL(/#\/dues/);
    await page.getByRole('button', { name: /Filter/i }).click();
    await triggerAndroidBack(page);
    await expect(page).toHaveURL(/#\/dues/);

    // 3. Open Parties -> New Party modal -> Back closes modal, remains on Parties
    await page.goto('/#/parties?new=1');
    await expect(page.getByRole('dialog')).toBeVisible();
    await triggerAndroidBack(page);
    await expect(page.getByRole('dialog')).toBeHidden();
    await expect(page).toHaveURL(/#\/parties$/);

    // Repeated back press from Parties goes back to Dues (no loop back to ?new=1!)
    await triggerAndroidBack(page);
    await expect(page).toHaveURL(/#\/dues/);

    await page.close();
  });
});
