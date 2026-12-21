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

async function registerAndApproveShop(
  browser: any,
  info: any,
  admin: any,
  opts: { shopName: string; ownerName: string; gstinVal: string; phone: string; email: string }
) {
  const isPhone = info.project.name === 'phone';
  const ctx = await browser.newContext({ ...info.project.use });
  const page = await ctx.newPage();

  await page.goto('/#/register-shop');
  await page.getByLabel('Shop / business name').fill(opts.shopName);
  await page.getByLabel('Owner name').fill(opts.ownerName);
  await page.getByLabel('GSTIN').fill(opts.gstinVal);
  await page.getByLabel('Mobile number').fill(opts.phone);
  await page.getByLabel('Address').fill('Silk Market Road');
  await page.getByLabel('PIN code').fill('515671');
  await page.locator('input[type=file]').first().setInputFiles(fixture);
  await page.getByLabel('Email').fill(opts.email);
  await page.getByLabel(/^Password/).fill('Shop@12345');
  await page.getByLabel('Confirm password').fill('Shop@12345');
  await page.getByRole('button', { name: 'Register shop' }).click();
  await expect(page.getByText('Waiting for approval')).toBeVisible();

  await admin.goto('/#/admin');
  const openMenu = admin.getByRole('button', { name: 'Open menu' });
  const shopsBtn = admin.getByRole('button', { name: 'Shops' });
  await expect(openMenu.or(shopsBtn).first()).toBeVisible();
  if (await openMenu.isVisible()) {
    await openMenu.click();
  }
  await shopsBtn.first().click();
  await openShopFromList(admin, opts.shopName, isPhone);
  await admin.getByTestId('shop-approve-btn').click();
  await expect(admin.getByTestId('shop-detail-status')).toHaveText('APPROVED');

  await page.goto('/#/dashboard');
  await expect(page).toHaveURL(/#\/dashboard/);
  return { ctx, page };
}

test.describe('Inter-Shop Bill Receiving & Purchase Inbox', () => {
  test.beforeEach(async () => {
    await assertEmulatorsReady();
    await clearEmulators();
  });

  test('Shop A sends SALE invoice to Shop B, Shop B receives in real time and accepts into Purchase History', async ({ browser }, info) => {
    const uniq = `ix-${info.project.name}-${Date.now()}`;
    const adminEmail = `admin-${uniq}@shop.test`;
    const sellerGstin = gstin('37AAACH7409R1Z');
    const buyerGstin = gstin('27AAACR5055K1Z');

    await createAdmin(adminEmail, 'Admin@12345');
    const adminCtx = await browser.newContext({ ...info.project.use });
    const admin = await adminCtx.newPage();
    await loginAsAdminAndOpenShops(admin, adminEmail, 'Admin@12345');

    const sellerName = `Krishna Silks ${uniq}`;
    const buyerName = `Meera Textiles ${uniq}`;

    const seller = await registerAndApproveShop(browser, info, admin, {
      shopName: sellerName,
      ownerName: 'Krishna',
      gstinVal: sellerGstin,
      phone: '9848022331',
      email: `seller-${uniq}@shop.test`,
    });

    const buyer = await registerAndApproveShop(browser, info, admin, {
      shopName: buyerName,
      ownerName: 'Meera',
      gstinVal: buyerGstin,
      phone: '9848022332',
      email: `buyer-${uniq}@shop.test`,
    });

    // Seller creates a customer party and a SALE bill
    await seller.page.goto('/#/parties?new=1');
    const dialog = seller.page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await dialog.getByTestId('party-type-customer').click();
    await seller.page.getByLabel('Shop / business name').fill(buyerName);
    await seller.page.getByLabel('Owner name').fill(`${buyerName} owner`);
    await seller.page.getByPlaceholder('98480 12345').fill('9848022332');
    await seller.page.getByLabel('GSTIN (if they have one)').fill(buyerGstin);
    await seller.page.getByLabel('Address').fill('Market Road');
    await seller.page.getByRole('button', { name: 'Save party' }).click();
    await expect(dialog.getByText(buyerName).first()).toBeVisible();
    await seller.page.keyboard.press('Escape');

    await seller.page.goto('/#/ledger');
    await seller.page.getByRole('tab', { name: 'Sales' }).click();
    const salePane = seller.page.locator('[role="tabpanel"][aria-hidden="false"]');
    const combo = salePane.getByRole('combobox', { name: /Who is this bill for/i });
    await combo.fill(buyerName.split(' ')[0]);
    await salePane.getByRole('option', { name: new RegExp(buyerName) }).first().click();
    await salePane.getByPlaceholder('e.g. Silk saree').fill('Banarasi Silk Saree');
    await salePane.locator('input[inputmode="numeric"]').nth(1).fill('2');
    await salePane.locator('input[inputmode="decimal"]').first().fill('1500');
    await salePane.getByRole('button', { name: 'Save bill' }).click();
    await expect(salePane.getByTestId('bill-saved')).toBeVisible({ timeout: 15000 });

    // Automatic delivery occurs on SALE save without any manual Send button
    await expect(salePane.getByTestId('auto-delivery-status')).toContainText(buyerName, { timeout: 10000 });
    await expect(salePane.getByTestId('auto-delivery-status')).toContainText('Pending Acceptance');

    // Buyer sees badge update in real time without refresh and accepts
    if (info.project.name === 'desktop') {
      await expect(buyer.page.getByTestId('sidebar-received-badge')).toHaveText('1', { timeout: 10000 });
    }
    await buyer.page.goto('/#/received-bills');
    await expect(buyer.page.getByTestId('inbox-tab-PENDING')).toContainText('Pending (1)', { timeout: 10000 });
    await expect(buyer.page.getByText(sellerName)).toBeVisible();
    await buyer.page.locator('[data-testid^="exchange-row-"]').first().click();
    await buyer.page.getByTestId('accept-bill-btn').click();
    await buyer.page.getByTestId('confirm-accept-bill-btn').click();
    await expect(buyer.page.getByText(/Accepted invoice #.*created Purchase entry/i)).toBeVisible({ timeout: 10000 });

    // Verify accepted status & purchase history
    await expect(buyer.page.getByText(/Accepted/i).first()).toBeVisible({ timeout: 10000 });
    await buyer.page.goto('/#/history');
    await expect(buyer.page.getByText(sellerName).filter({ visible: true }).first()).toBeVisible();

    await seller.ctx.close();
    await buyer.ctx.close();
    await adminCtx.close();
  });
});
