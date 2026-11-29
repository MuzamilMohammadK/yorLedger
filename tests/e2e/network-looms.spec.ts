// GST network + own looms, end to end on the emulators:
//  1. a GSTIN that is already registered is refused on the register form
//  2. seller makes a sale bill to the buyer's GSTIN -> buyer sees it and adds it as a purchase
//  3. buyer sets up a loom: yarn in (5 kg) -> sarees off the loom (~4.9 kg) with the weight check,
//     status change, and the loom account
import { test, expect, Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { calculateGstinChecksum } from '../../shared/dist/index.js';
import { assertEmulatorsReady, clearEmulators, createAdmin, loginAsOwner, seedApprovedShop } from './helpers.js';

const gstin = (first14: string) => first14 + calculateGstinChecksum(first14);
const GA = gstin('37AAACH7409R1Z');
const GB = gstin('37AABCD1234E1Z');

let shot = 0;
async function snap(page: Page, name: string) {
  shot++;
  const dir = fileURLToPath(new URL(`../../test-results/screens/${test.info().project.name}-network/`, import.meta.url));
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: `${dir}${String(shot).padStart(2, '0')}-${name}.png`, fullPage: true });
}

test.beforeEach(async () => {
  await assertEmulatorsReady();
  await clearEmulators();
});

test('GST network and own looms', async ({ browser }, info) => {
  shot = 0;
  const use = info.project.use;
  await seedApprovedShop({ shopId: 'seller', email: 'seller@shop.test', password: 'Shop@12345', name: 'Seller Silks', gstin: GA, state_code: '37', phone: '9848022338' });
  await seedApprovedShop({ shopId: 'buyer', email: 'buyer@shop.test', password: 'Shop@12345', name: 'Buyer Sarees', gstin: GB, state_code: '37', phone: '9848011111' });

  await test.step('1. a registered GSTIN is refused on the register form', async () => {
    const p = await (await browser.newContext({ ...use })).newPage();
    await p.goto('/#/register-shop');
    await p.getByLabel('GSTIN').fill(GA);
    await expect(p.getByText(/already registered on YorLedger/)).toBeVisible();
    await snap(p, 'gstin-taken');
    await p.context().close();
  });

  await test.step('2. seller bills the buyer GSTIN', async () => {
    const s = await (await browser.newContext({ ...use })).newPage();
    await loginAsOwner(s, 'seller@shop.test', 'Shop@12345');
    await expect(s.getByText(/Welcome back/)).toBeVisible();
    await s.goto('/#/parties?new=1');
    const dialog = s.getByRole('dialog');
    await dialog.getByTestId('party-type-customer').click();
    await s.getByLabel('Shop / business name').fill('Buyer Sarees');
    await s.getByLabel('Owner name').fill('Buyer owner');
    await s.getByPlaceholder('98480 12345').fill('9848011111');
    await s.getByLabel('GSTIN (if they have one)').fill(GB);
    await s.getByLabel('Address').fill('Market Road');
    await s.getByRole('button', { name: 'Save party' }).click();
    await expect(dialog.getByText('Buyer Sarees').first()).toBeVisible();
    await s.keyboard.press('Escape');

    await s.goto('/#/ledger');
    await s.getByRole('tab', { name: 'Sales' }).click();
    const pane = s.locator('[role="tabpanel"][aria-hidden="false"]');
    const combo = pane.getByRole('combobox', { name: /Who is this bill for/i });
    await combo.fill('Buyer');
    await pane.getByRole('option', { name: /Buyer Sarees/ }).first().click();
    await pane.getByPlaceholder('e.g. Silk saree').fill('Dharmavaram pattu saree');
    await pane.getByLabel('Qty', { exact: true }).fill('4');
    await pane.getByLabel('Price (₹)', { exact: true }).fill('9000');
    await pane.getByRole('button', { name: 'Save bill' }).click();
    await expect(pane.getByTestId('bill-saved')).toBeVisible();
    await snap(s, 'seller-bill-saved');
    await s.context().close();
  });

  const b = await (await browser.newContext({ ...use })).newPage();
  await test.step('3. buyer sees the bill and adds it as a purchase, once', async () => {
    await loginAsOwner(b, 'buyer@shop.test', 'Shop@12345');
    await expect(b.getByText(/Welcome back/)).toBeVisible();
    await expect(b.getByText(/1 bill from your suppliers on YorLedger/)).toBeVisible();
    await expect(b.getByRole('heading', { name: 'Check these entries' })).toBeVisible();
    await snap(b, 'buyer-dashboard');
    await b.getByText(/1 bill from your suppliers on YorLedger/).click();
    await expect(b.getByRole('heading', { name: 'Bills received' })).toBeVisible();
    await expect(b.getByText('Seller Silks')).toBeVisible();
    await expect(b.getByText('Not in your books', { exact: true })).toBeVisible();
    await b.getByRole('button', { name: 'Add to purchases' }).click();
    await expect(b.getByText('In your purchases')).toBeVisible();
    await expect(b.getByRole('button', { name: 'Add to purchases' })).toHaveCount(0);
    await snap(b, 'buyer-imported');
  });

  await test.step('4. buyer adds yarn stock', async () => {
    await b.goto('/#/stock?tab=materials');
    await b.getByRole('button', { name: /Add raw material/i }).first().click();
    await b.getByPlaceholder(/Mulberry Silk Yarn/).fill('Mulberry silk yarn');
    await b.getByPlaceholder('Rate per kg').fill('4000');
    await b.getByRole('button', { name: 'Add Material' }).click();
    await expect(b.getByText('Mulberry silk yarn').first()).toBeVisible();
  });

  await test.step('5. own loom: yarn in, sarees out with weight check, status', async () => {
    await b.goto('/#/stock?tab=looms');
    await b.getByRole('button', { name: 'Add loom' }).click();
    await b.getByLabel('Loom number').fill('1');
    await b.getByRole('radio', { name: 'Working' }).click();
    await b.getByLabel('Worker name').fill('Ramu');
    await b.getByLabel(/Wage ₹ per day/).fill('600');
    await b.getByLabel('One saree (kg)').fill('0.8');
    await snap(b, 'loom-form');
    await b.getByRole('button', { name: 'Save loom' }).click();
    await b.getByRole('button', { name: /Loom 1/ }).click();

    await b.getByRole('button', { name: 'Give yarn' }).click();
    await b.getByLabel('Yarn', { exact: true }).selectOption({ index: 1 });
    await b.getByLabel('Weight (kg)').fill('5');
    await b.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(b.getByText('Yarn still on loom: 5.000 kg')).toBeVisible();

    await b.getByRole('button', { name: 'Sarees off loom' }).click();
    await b.getByLabel('How many sarees').fill('6');
    await b.getByLabel('Total weight (kg)').fill('4.9');
    await b.getByLabel('Waste yarn (kg)').fill('0.06');
    await expect(b.getByText(/0\.040 kg yarn still on loom/)).toBeVisible();
    await snap(b, 'loom-output-check');
    await b.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(b.getByText('Yarn still on loom: 0.040 kg', { exact: false })).toBeVisible();

    await b.getByRole('button', { name: 'Mark under repair' }).click();
    await b.getByLabel(/What is wrong/).fill('Reed broken');
    await b.getByRole('button', { name: 'Change status' }).click();
    await expect(b.getByText(/Under repair since \d{2}\/\d{2}\/\d{4}/)).toBeVisible();
    await snap(b, 'loom-account');
  });

  await test.step('6. woven sarees reach finished stock', async () => {
    await b.goto('/#/stock?tab=tally');
    await expect(b.getByText('Silk Saree').filter({ visible: true }).first()).toBeVisible();
    await snap(b, 'finished-stock');
  });

  await test.step('7. admin: risk & fraud scan and admin team invite', async () => {
    await createAdmin('boss@shop.test', 'Admin@12345');
    const a = await (await browser.newContext({ ...use })).newPage();
    await a.goto('/#/admin-login');
    await a.getByLabel('Email', { exact: true }).fill('boss@shop.test');
    await a.getByLabel('Password', { exact: true }).fill('Admin@12345');
    await a.getByRole('button', { name: 'Sign in', exact: true }).click();
    const nav = async (name: string) => {
      const menu = a.getByRole('button', { name: 'Open menu' });
      await expect(menu.or(a.getByRole('button', { name })).first()).toBeVisible();
      if (await menu.isVisible()) await menu.click();
      await a.getByRole('button', { name }).first().click();
    };
    await nav('Risk & fraud');
    await a.getByRole('button', { name: 'Scan all shops' }).click();
    await expect(a.getByText('Shops scanned')).toBeVisible();
    await expect(a.getByText('Seller Silks').first()).toBeVisible();
    await expect(a.getByText('Buyer Sarees').first()).toBeVisible();
    await snap(a, 'admin-risk');

    await nav('Admin team');
    await a.getByLabel('Email').fill('viewer@shop.test');
    await a.getByLabel('Role').selectOption('viewer');
    await a.getByRole('button', { name: 'Invite' }).click();
    await expect(a.getByText('Invite saved for viewer@shop.test.')).toBeVisible();
    await expect(a.getByText('viewer@shop.test').first()).toBeVisible();
    await snap(a, 'admin-team');
    await a.context().close();
  });
});
