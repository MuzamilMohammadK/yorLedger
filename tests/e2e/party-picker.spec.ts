import { test, expect } from '@playwright/test';

test.describe('New bill party picker', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/test-party-picker.html');
    await expect(page.getByTestId('harness-ready')).toBeVisible();
    await expect(page.getByRole('dialog')).toBeVisible();
  });

  test('click/tap selects a Sale party, keeps modal open, moves focus to bill no, and saves with party_id', async ({ page }, testInfo) => {
    const combobox = page.getByRole('combobox', { name: /Who is this bill for/i });
    await expect(combobox).toBeVisible();
    await expect(page.getByRole('listbox', { name: /Who is this bill for/i })).toBeVisible();

    const option = page.getByRole('option', { name: /Bharati Emporium/i });
    if (testInfo.project.name === 'mobile') {
      await option.tap();
    } else {
      await option.click();
    }

    // Modal stays open, selected party card with Change button is shown, list collapses
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(page.getByRole('listbox', { name: /Who is this bill for/i })).toHaveCount(0);
    await expect(page.getByText('Bharati Emporium')).toBeVisible();
    await expect(page.getByText(/27BBBBB0000B1Z5/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Change' })).toBeVisible();

    // Focus moved to Invoice No
    const billNo = page.getByLabel('Invoice No');
    await expect(billNo).toBeFocused();

    // Fill item and save
    await page.getByPlaceholder('e.g. Silk saree').fill('Kanjivaram Silk');
    await page.locator('input[inputmode="numeric"]').nth(1).fill('1');
    await page.locator('input[inputmode="decimal"]').first().fill('1500');
    await page.getByRole('button', { name: 'Save bill' }).click();

    const payloads = await page.evaluate(() => (window as any).__savedPayloads);
    expect(payloads.length).toBe(1);
    expect(payloads[0].kind).toBe('SALE');
    expect(payloads[0].party_id).toBe('c-2');
  });

  test('keyboard ArrowDown + Enter selects a Purchase supplier and saves with party_id', async ({ page }) => {
    await page.getByRole('button', { name: /Bought|Purchase/i }).click();

    const combobox = page.getByRole('combobox', { name: /Who is this bill for/i });
    await combobox.focus();
    await combobox.press('ArrowDown'); // Kanchi Weavers (index 0)
    await combobox.press('ArrowDown'); // Varanasi Looms (index 1)
    await combobox.press('Enter');

    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(page.getByText('Varanasi Looms')).toBeVisible();
    await expect(page.getByText(/09DDDDD0000D1Z5/)).toBeVisible();

    const billNo = page.getByLabel('Invoice No');
    await expect(billNo).toBeFocused();
    await billNo.fill('88');

    await page.getByPlaceholder('e.g. Silk saree').fill('Banarasi Silk');
    await page.locator('input[inputmode="numeric"]').nth(1).fill('1');
    await page.locator('input[inputmode="decimal"]').first().fill('2000');
    await page.getByRole('button', { name: 'Save bill' }).click();

    const payloads = await page.evaluate(() => (window as any).__savedPayloads);
    expect(payloads.length).toBe(1);
    expect(payloads[0].kind).toBe('PURCHASE');
    expect(payloads[0].party_id).toBe('s-2');
  });

  test('Job work customer combobox selects a customer on click and saves', async ({ page }) => {
    await page.getByRole('button', { name: /Job work/i }).click();

    const custInput = page.getByRole('combobox', { name: /Customer name/i });
    await custInput.click();
    await custInput.fill('Ananya');

    const option = page.getByRole('option', { name: /Ananya Silks/i });
    await expect(option).toBeVisible();
    await option.click();

    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(custInput).toHaveValue('Ananya Silks');

    await page.getByLabel('Invoice No').fill('55');
    await page.getByText('-- Select Saree --').click();
    await page.getByText('Zari Polish').first().click();
    await page.locator('.jw-row input[inputmode="numeric"]').first().fill('1');
    await page.locator('.jw-row input[inputmode="decimal"]').first().fill('500');
    await page.getByRole('button', { name: 'Save bill' }).click();

    const payloads = await page.evaluate(() => (window as any).__savedPayloads);
    expect(payloads.length).toBe(1);
    expect(payloads[0].kind).toBe('JOB_WORK');
    expect(payloads[0].customer_name).toBe('Ananya Silks');
    expect(payloads[0].customer_phone).toBe('9876500001');
  });

  test('filter, scroll, empty state, Change button, and required validation work', async ({ page }) => {
    // Saving without party blocks submit and shows error under party field
    await page.getByRole('button', { name: 'Save bill' }).click();
    await expect(page.locator('.text-rose-600', { hasText: /Who is this bill for/i })).toBeVisible();

    // Filter to non-matching query shows empty state + Add new party
    const combobox = page.getByRole('combobox', { name: /Who is this bill for/i });
    await combobox.fill('NonExistentPartyXYZ');
    await expect(page.getByText(/No .* found/i)).toBeVisible();
    await expect(page.getByRole('button', { name: /Add new party/i })).toBeVisible();

    // Clear filter, scroll to last customer Esha Textiles, and click it
    await combobox.fill('');
    const esha = page.getByRole('option', { name: /Esha Textiles/i });
    await esha.scrollIntoViewIfNeeded();
    await esha.click();
    await expect(page.getByText('Esha Textiles')).toBeVisible();

    // Change button reopens combobox
    await page.getByRole('button', { name: 'Change' }).click();
    await expect(page.getByRole('combobox', { name: /Who is this bill for/i })).toBeVisible();
    await expect(page.getByRole('listbox', { name: /Who is this bill for/i })).toBeVisible();
  });
});
