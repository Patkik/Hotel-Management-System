import { expect, test } from '@playwright/test';
import {
  assertNoSeriousOrCriticalA11y,
  loginAsEmulatorRole,
  resetEmulatorState,
} from './helpers';

test.describe('Holds Board & PayMongo Simulator', () => {
  test.beforeEach(async () => {
    await resetEmulatorState();
  });

  test('creates Messenger hold in <= 3 clicks, simulates payment paid, and verifies conversion', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await loginAsEmulatorRole(page, 'Front Desk');

    await page.getByRole('link', { name: 'Holds' }).click();
    await page.waitForURL(/\/admin\/holds/);
    await expect(
      page.getByRole('heading', { name: /Messenger, Viber & Front-Desk Holds/ }),
    ).toBeVisible();
    await expect(page).toHaveURL(/\/admin\/holds/);

    await assertNoSeriousOrCriticalA11y(page, '/admin/holds');

    // Create Messenger hold in <= 3 clicks
    let holdClicks = 0;
    const holdGuest = 'Andres Bonifacio';

    await page.getByRole('button', { name: 'New Hold' }).click();
    holdClicks += 1;

    const sheet = page.getByRole('dialog');
    await expect(sheet.getByRole('heading', { name: 'Create Payment Hold' })).toBeVisible();
    await sheet.locator('#hold-guest-name').fill(holdGuest);
    await sheet.locator('#hold-guest-contact').fill('@andres.bonifacio');

    await sheet.getByRole('button', { name: 'Create Hold & PayMongo Link' }).click();
    holdClicks += 1;
    expect(holdClicks).toBeLessThanOrEqual(3);

    // Wait for active hold row and click Simulator link
    const holdRow = page.locator('tbody tr').filter({ hasText: holdGuest }).first();
    await expect(holdRow).toBeVisible({ timeout: 35_000 });
    await expect(holdRow.getByText('active')).toBeVisible();

    await holdRow.getByRole('link', { name: 'Simulator' }).click();
    await page.waitForURL(/\/dev\/paymongo-simulator\//);

    await expect(
      page.getByRole('heading', { name: 'PayMongo API v2 Sandbox Simulator' }),
    ).toBeVisible();
    const simMain = page.getByRole('main');
    await expect(simMain.getByText(/₱/)).toBeVisible({ timeout: 35_000 });
    await expect(simMain.getByText(/^hold:/)).toBeVisible({ timeout: 35_000 });

    await assertNoSeriousOrCriticalA11y(page, '/dev/paymongo-simulator/[sessionId]');

    // Simulate checkout_session.payment.paid
    await page.getByRole('button', { name: 'Simulate Payment Paid' }).click();
    await expect(page.getByText('paid', { exact: true })).toBeVisible({ timeout: 35_000 });

    // Return to Holds Board and verify conversion
    await page.getByRole('link', { name: 'Back to Holds Board' }).click();
    await page.waitForURL(/\/admin\/holds/);
    const convertedRow = page.locator('tbody tr').filter({ hasText: holdGuest }).first();
    await expect(convertedRow.getByText('converted')).toBeVisible();

    // Verify converted booking appears on Front Desk via Ctrl+K search
    await page.getByRole('link', { name: 'Front Desk' }).click();
    await page.waitForURL(/\/admin\/front-desk/);
    await page.keyboard.press('Control+k');
    const palette = page.getByRole('dialog');
    await palette.getByPlaceholder(/Search room number/).fill('Bonifacio');
    await expect(palette.getByText(holdGuest)).toBeVisible();
    await palette.getByText(holdGuest).click();
    await expect(page).toHaveURL(/\?drawer=booking:/);
    await expect(page.getByRole('dialog').getByText(holdGuest).first()).toBeVisible();
  });
});
