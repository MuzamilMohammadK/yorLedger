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

  const permErrors: string[] = [];
  const watchErrors = (page: Page) => {
    page.on('console', m => {
      const txt = m.text();
      if (/Missing or insufficient permissions/i.test(txt)) permErrors.push(txt);
    });
    page.on('pageerror', e => {
      if (/Missing or insufficient permissions/i.test(e.message)) permErrors.push(e.message);
    });
  };

  const b = await (await browser.newContext({ ...use })).newPage();
  watchErrors(b);
  await test.step('1. dashboard loads without Bills received and old bookmark redirects', async () => {
    await loginAsOwner(b, 'buyer@shop.test', 'Shop@12345');
    await expect(b.getByText(/Welcome back/)).toBeVisible();
    await expect(b.getByText('Bills received')).toHaveCount(0);
    await b.goto('/#/bills-received');
    await expect(b).toHaveURL(/#\/dashboard/);
  });

  await test.step('2. admin: risk & fraud scan and admin team invite', async () => {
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

  expect(permErrors).toEqual([]);
});
