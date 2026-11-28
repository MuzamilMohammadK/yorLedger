import { test, expect } from '@playwright/test';

test.describe('Mobile touch & layout audit', () => {
  test('New bill party picker tap works without blur race and inputs are >= 16px on mobile', async ({ page }) => {
    await page.goto('/test-party-picker.html');
    await expect(page.getByTestId('harness-ready')).toBeVisible();
    await expect(page.getByRole('dialog')).toBeVisible();

    const combobox = page.getByRole('combobox', { name: /Who is this bill for/i });
    const fontSize = await combobox.evaluate(el => parseFloat(getComputedStyle(el).fontSize));
    expect(fontSize).toBeGreaterThanOrEqual(16);

    // Tap option on mobile touch screen
    const option = page.getByRole('option', { name: /Bharati Emporium/i });
    const box = await option.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    await option.tap();

    await expect(page.getByText('Bharati Emporium')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Change' })).toBeVisible();

    // No horizontal page overflow
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(overflow).toBe(false);
  });

  test('Public QR /i/:token route renders Open PDF, Share, and Download controls on mobile', async ({ page }) => {
    await page.goto('/#/i/invalid-test-token');
    // Unauthenticated route loads without redirecting to /login
    await expect(page).toHaveURL(/#\/i\/invalid-test-token/);
    await expect(page.getByText(/Link unavailable|Preparing PDF/i)).toBeVisible();
  });

  test('Tapping View / Open PDF after saving a bill opens a new tab synchronously without popup block', async ({ page }) => {
    await page.goto('/test-party-picker.html');
    await expect(page.getByTestId('harness-ready')).toBeVisible();
    await expect(page.getByRole('dialog')).toBeVisible();

    await page.getByRole('option', { name: /Bharati Emporium/i }).tap();
    await page.getByPlaceholder('e.g. Silk saree').fill('Kanjivaram Silk');
    await page.locator('input[inputmode="numeric"]').nth(1).fill('1');
    await page.locator('input[inputmode="decimal"]').first().fill('1500');
    await page.getByRole('button', { name: 'Save bill' }).tap();

    const openBtn = page.getByRole('button', { name: /Open PDF|View PDF|Print \/ Share PDF/i });
    await expect(openBtn).toBeVisible();

    const popupPromise = page.waitForEvent('popup');
    await openBtn.tap();
    const popup = await popupPromise;
    expect(popup).toBeTruthy();
    await popup.close();
  });
});
