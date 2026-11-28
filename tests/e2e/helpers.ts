import { expect, Page } from '@playwright/test';

const AUTH_EMULATOR = 'http://127.0.0.1:9099';
const FIRESTORE_EMULATOR = 'http://127.0.0.1:8080';
const PROJECT_ID = 'demo-yorledger';

/** Fail fast if Auth or Firestore emulators are not reachable. */
export async function assertEmulatorsReady(timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const [authRes, fsRes] = await Promise.all([
        fetch(`${AUTH_EMULATOR}/`),
        fetch(`${FIRESTORE_EMULATOR}/`),
      ]);
      if (authRes.ok && fsRes.status < 500) return;
    } catch {
      // retry until deadline
    }
    await new Promise(r => setTimeout(r, 300));
  }
  throw new Error(`Firebase emulators not ready at ${AUTH_EMULATOR} / ${FIRESTORE_EMULATOR} within ${timeoutMs}ms`);
}

/** Clear Firestore and Auth emulator state so every test/retry starts clean. */
export async function clearEmulators(): Promise<void> {
  await Promise.all([
    fetch(`${FIRESTORE_EMULATOR}/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`, {
      method: 'DELETE'
    }),
    fetch(`${AUTH_EMULATOR}/emulator/v1/projects/${PROJECT_ID}/accounts`, {
      method: 'DELETE'
    })
  ]);
}

/** Open a shop from the Admin Shops list using the viewport-specific test id. */
export async function openShopFromList(admin: Page, shopName: string, isPhone: boolean): Promise<void> {
  const selector = isPhone ? '[data-testid^="shop-card-"]' : '[data-testid^="shop-row-"]';
  const item = admin.locator(selector).filter({ hasText: shopName });
  await expect(item).toHaveCount(1);
  await expect(item).toBeVisible();
  await item.click();
  await expect(admin.getByTestId('shop-review-panel')).toBeVisible();
}

/** Create an admin user in the Auth emulator with `{ admin: true }` custom claims. */
export async function createAdmin(email: string, password: string): Promise<void> {
  const r = await fetch(`${AUTH_EMULATOR}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-key`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, returnSecureToken: true })
  });
  const data = await r.json();
  if (!data.localId) {
    throw new Error(`Failed to create admin user in Auth emulator: ${JSON.stringify(data)}`);
  }
  await fetch(`${AUTH_EMULATOR}/identitytoolkit.googleapis.com/v1/projects/${PROJECT_ID}/accounts:update`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' },
    body: JSON.stringify({ localId: data.localId, customAttributes: JSON.stringify({ admin: true, adminRole: 'super_admin' }) })
  });
}

/** Sign in as an admin and navigate to the Shops review tab (works on phone & desktop). */
export async function loginAsAdminAndOpenShops(admin: Page, email: string, password: string): Promise<void> {
  await admin.goto('/#/admin-login');
  await admin.getByPlaceholder('admin@example.com').fill(email);
  await admin.getByPlaceholder('Enter administrator password').fill(password);
  await admin.getByRole('button', { name: /Authenticate/ }).click();

  const openMenu = admin.getByRole('button', { name: 'Open menu' });
  const shopsBtn = admin.getByRole('button', { name: 'Shops' });
  await expect(openMenu.or(shopsBtn).first()).toBeVisible();

  if (await openMenu.isVisible()) {
    await openMenu.click();
  }
  await shopsBtn.first().click();
}

/** Sign in as an existing shop owner through the login screen. */
export async function loginAsOwner(page: Page, email: string, password: string): Promise<void> {
  await page.goto('/#/login');
  await page.getByLabel(/Email/i).fill(email);
  await page.getByLabel(/Password/i).fill(password);
  await page.getByRole('button', { name: /Sign in|Log in/i }).click();
}

/** Forward browser console errors/warnings, pageerrors, failed requests, and non-2xx responses. */
export function attachDiagnostics(page: Page, label: string): { failedRequests: string[] } {
  const failedRequests: string[] = [];
  const isHarmlessNoise = (text: string) =>
    text.includes('Service Worker registration blocked by Playwright') ||
    text.includes('cleardot.gif');

  page.on('console', m => {
    if ((m.type() === 'error' || m.type() === 'warning') && !isHarmlessNoise(m.text())) {
      console.log(`[console.${m.type()} ${label}] ${m.text()}`);
    }
  });
  page.on('pageerror', e => {
    console.log(`[pageerror ${label}] ${e.message}`);
  });
  page.on('requestfailed', req => {
    const errText = req.failure()?.errorText ?? 'failed';
    if ((req.url().includes('/Listen/channel') && errText.includes('ERR_ABORTED')) || isHarmlessNoise(req.url())) {
      return;
    }
    const msg = `${req.method()} ${req.url()} -> ${errText}`;
    failedRequests.push(msg);
    console.log(`[requestfailed ${label}] ${msg}`);
  });
  page.on('response', async res => {
    if (res.status() >= 400) {
      if (res.url().includes('/Listen/channel') && res.status() === 400) return;
      let bodySnippet = '';
      try {
        bodySnippet = (await res.text()).slice(0, 2048);
      } catch {
        // body unavailable
      }
      const msg = `${res.status()} ${res.request().method()} ${res.url()}${bodySnippet ? ` | body: ${bodySnippet}` : ''}`;
      failedRequests.push(msg);
      console.log(`[http ${label}] ${msg}`);
    }
  });
  return { failedRequests };
}

/** Open the New Bill dialog from either phone or desktop navigation. */
export async function openNewBillDialog(page: Page): Promise<void> {
  const newBillBtn = page.getByRole('button', { name: /New bill/i }).filter({ visible: true }).first();
  if (await newBillBtn.isVisible()) {
    await newBillBtn.click();
  } else {
    await page.goto('/#/ledger');
  }
  await expect(page.getByRole('dialog')).toBeVisible();
}
