import { expect, test, type Page } from '@playwright/test';
import {
  assertControlBoundariesVisible,
  assertNoHorizontalOverflow,
  assertNoSeriousOrCriticalA11y,
  assertPrintPortalLayout,
  loginAsEmulatorRole,
  resetEmulatorState,
  setThemeViaToggle,
} from './helpers';

const VAT_OR_DISCOUNT_PATTERN =
  /VATable|12%\s*VAT|VAT\s*Amount|Zero-Rated|Senior\s*Citizen|PWD\s*Discount|SC\/PWD/i;

async function assertCustomPrintPortal(
  page: Page,
  format: 'a4' | 'thermal_80mm',
  articleSelector: string,
): Promise<void> {
  await page.emulateMedia({ media: 'print' });
  try {
    const portal = page.locator('#hms-print-portal[data-print-receipt-root]');
    await expect(portal).toBeVisible();
    await expect(portal).toHaveAttribute('data-print-format', format);

    const article = portal.locator(articleSelector);
    await expect(article).toBeVisible();

    const box = await article.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeGreaterThan(0);
    expect(box!.height).toBeGreaterThan(0);

    const overflow = await portal.evaluate((node, selector) => {
      const art = node.querySelector(selector);
      return {
        portalScroll: node.scrollWidth,
        portalClient: node.clientWidth,
        articleScroll: art ? art.scrollWidth : 0,
        articleClient: art ? art.clientWidth : 0,
      };
    }, articleSelector);
    expect(overflow.portalScroll).toBeLessThanOrEqual(overflow.portalClient + 2);
    expect(overflow.articleScroll).toBeLessThanOrEqual(overflow.articleClient + 2);
  } finally {
    await page.emulateMedia({ media: 'screen' });
  }
}

test.describe('Folio Extras, Night Audit (/admin/audit), Registration Card & Physical Key Log', () => {
  test.beforeEach(async () => {
    await resetEmulatorState();
  });

  test('verifies Guest Registration Card A4 print, Physical Key issuance/return, and Folio Extras itemized A4 & 80mm receipts on MAB101', async ({
    page,
  }) => {
    test.setTimeout(150_000);

    await loginAsEmulatorRole(page, 'Front Desk');

    // Switch to Check-In Desk tab
    await page.getByRole('tab', { name: 'Check-In Desk' }).click();
    const mab101Card = page.getByTestId('inhouse-card-booking_demo_checked_in');
    await expect(mab101Card).toBeVisible({ timeout: 25_000 });

    // 1. Printable Philippine Guest Registration Card (A4)
    await mab101Card.getByRole('button', { name: 'Registration Card' }).click();
    const regDialog = page.getByRole('dialog', {
      name: 'Philippine Guest Registration Card',
    });
    await expect(regDialog).toBeVisible();
    await expect(regDialog).toContainText('Casa Mabini Boutique Hotel');
    await expect(regDialog).toContainText('009-482-715-000');
    await expect(regDialog).toContainText('MAB101');
    await expect(regDialog).toContainText('Mateo Mendoza');
    await expect(regDialog).toContainText('Room 101');
    await expect(regDialog).toContainText(/Signature/i);

    await assertCustomPrintPortal(page, 'a4', 'article[data-registration-card="a4"]');
    await regDialog.getByRole('button', { name: 'Close' }).click();
    await expect(regDialog).toBeHidden();

    // 2. Physical Key Issuance & Return Log
    await mab101Card.getByRole('button', { name: 'Issue Key' }).click();
    await expect(mab101Card).toContainText('Keys Out: 1', { timeout: 25_000 });

    await mab101Card.getByRole('button', { name: 'Open Folio' }).click();
    const drawer = page.getByRole('dialog', { name: /Booking MAB101/i });
    await expect(drawer).toBeVisible();

    const keySection = drawer.getByRole('region', { name: 'Physical Key Log' });
    await expect(keySection).toContainText('issued');
    await expect(keySection).toContainText('1 key');

    await keySection.getByRole('button', { name: 'Return Key' }).click();
    await expect(keySection).toContainText('No Keys Issued', { timeout: 25_000 });
    await expect(keySection).toContainText('returned');

    // 3. Folio Extras & Incidentals + Quantity Adjustment
    const extrasSection = drawer.getByRole('region', {
      name: 'Folio Extras and Incidentals',
    });
    await extrasSection.locator('#folio-extra-category').selectOption('breakfast');
    await extrasSection.locator('#folio-extra-qty').fill('2');
    await extrasSection.getByRole('button', { name: 'Add Extra' }).click();

    await expect(extrasSection).toContainText('Filipino / Continental Breakfast', {
      timeout: 25_000,
    });
    await expect(extrasSection).toContainText('₱700.00');
    await expect(drawer).toContainText('₱9,100.00');

    await extrasSection
      .getByRole('button', { name: '+1 Qty for Filipino / Continental Breakfast' })
      .click();
    await expect(extrasSection).toContainText('₱1,050.00', { timeout: 25_000 });

    await extrasSection
      .getByRole('button', { name: 'Decrease quantity for Filipino / Continental Breakfast' })
      .click();
    await expect(extrasSection).toContainText('₱700.00', { timeout: 25_000 });

    // 4. Itemized Folio Receipt (A4 & 80mm Thermal POS)
    await drawer.getByRole('button', { name: 'Print Folio Receipt' }).click();
    const receiptDialog = page.getByRole('dialog', {
      name: 'Philippine Transaction Receipt',
    });
    await expect(receiptDialog).toBeVisible();
    await expect(receiptDialog).toContainText('Casa Mabini Boutique Hotel');
    await expect(receiptDialog).toContainText('Filipino / Continental Breakfast');
    await expect(receiptDialog).toContainText('₱700.00');
    await expect(receiptDialog).toContainText('₱9,100.00');

    const receiptText = await receiptDialog.innerText();
    expect(receiptText).not.toMatch(VAT_OR_DISCOUNT_PATTERN);

    await assertPrintPortalLayout(page, 'a4');
    await receiptDialog.getByRole('button', { name: '80mm Thermal POS' }).click();
    await assertPrintPortalLayout(page, 'thermal_80mm');

    await receiptDialog.getByRole('button', { name: 'Close' }).click();
    await expect(receiptDialog).toBeHidden();

    await drawer.getByRole('button', { name: 'Close panel' }).click();
    await expect(drawer).toBeHidden();
  });

  test('executes Night Audit (/admin/audit) with unsettled checked-out PayMongo settlement, Z-Reading A4 & 80mm print emulation, day lock, and Light/Dark WCAG 2.2 AA', async ({
    page,
  }) => {
    test.setTimeout(180_000);

    await loginAsEmulatorRole(page, 'Front Desk');

    // Prepare unsettled checked-out folio on MAB101
    await page.getByRole('tab', { name: 'Check-In Desk' }).click();
    const mab101Card = page.getByTestId('inhouse-card-booking_demo_checked_in');
    await expect(mab101Card).toBeVisible({ timeout: 25_000 });
    await mab101Card.getByRole('button', { name: 'Open Folio' }).click();

    const drawer = page.getByRole('dialog', { name: /Booking MAB101/i });
    await expect(drawer).toBeVisible();

    const extrasSection = drawer.getByRole('region', {
      name: 'Folio Extras and Incidentals',
    });
    await extrasSection.locator('#folio-extra-category').selectOption('breakfast');
    await extrasSection.locator('#folio-extra-qty').fill('2');
    await extrasSection.getByRole('button', { name: 'Add Extra' }).click();
    await expect(extrasSection).toContainText('₱700.00', { timeout: 25_000 });

    await drawer.getByRole('tab', { name: 'Actions' }).click();
    await drawer.getByRole('button', { name: 'Check Out' }).click();
    await expect(page.getByText('Guest checked out.')).toBeVisible({ timeout: 25_000 });
    await drawer.getByRole('button', { name: 'Close panel' }).click();
    await expect(drawer).toBeHidden();

    // Navigate to /admin/audit
    await page.goto('/admin/audit');
    await expect(
      page.getByRole('heading', { name: 'Night Audit & Shift Close' }),
    ).toBeVisible({ timeout: 25_000 });

    // Light & Dark WCAG 2.2 AA + boundaries + desktop/mobile zero overflow
    await page.setViewportSize({ width: 1280, height: 800 });
    await setThemeViaToggle(page, 'light');
    await assertNoHorizontalOverflow(page, '/admin/audit light 1280x800');
    await assertControlBoundariesVisible(page, '/admin/audit light');
    await assertNoSeriousOrCriticalA11y(page, '/admin/audit (light)');

    await setThemeViaToggle(page, 'dark');
    await page.reload();
    await expect(
      page.getByRole('heading', { name: 'Night Audit & Shift Close' }),
    ).toBeVisible({ timeout: 25_000 });
    await expect(page.locator('html')).toHaveClass(/\bdark\b/);
    await assertNoHorizontalOverflow(page, '/admin/audit dark 1280x800');
    await assertControlBoundariesVisible(page, '/admin/audit dark');
    await assertNoSeriousOrCriticalA11y(page, '/admin/audit (dark)');

    await page.setViewportSize({ width: 390, height: 844 });
    await assertNoHorizontalOverflow(page, '/admin/audit dark 390x844');
    await setThemeViaToggle(page, 'light');
    await assertNoHorizontalOverflow(page, '/admin/audit light 390x844');
    await page.setViewportSize({ width: 1280, height: 800 });

    // Extract active business date dynamically
    const activeDayButton = page.getByRole('button', {
      name: /^\d{4}-\d{2}-\d{2}\s*·\s*Active$/,
    });
    await expect(activeDayButton).toBeVisible();
    const activeDayText = (await activeDayButton.innerText()).trim();
    const match = /^(\d{4}-\d{2}-\d{2})/.exec(activeDayText);
    expect(match).not.toBeNull();
    const initialBusinessDate = match![1];

    // Verify Step 1 (MAB201) & Step 2 (MAB101 unsettled balance)
    const step1 = page.locator('section[aria-labelledby="step-1-heading"]');
    await expect(step1).toContainText('MAB201');
    await expect(step1).toContainText('Clara Villanueva');

    const step2 = page.locator('section[aria-labelledby="step-2-heading"]');
    await expect(step2).toContainText('MAB101');
    await expect(step2).toContainText('Mateo Mendoza');
    await expect(step2).toContainText('Balance ₱700.00');

    // Collect unsettled checked-out balance via PayMongo Simulator
    await step2.getByRole('button', { name: 'Collect via PayMongo' }).click();
    const simLink = step2.getByRole('link', { name: 'Open Payment Simulator' });
    await expect(simLink).toBeVisible({ timeout: 25_000 });
    await simLink.click();
    await page.waitForURL(/\/dev\/paymongo-simulator\//);

    await page.getByRole('button', { name: 'Simulate Payment Paid' }).click();
    await expect(page.getByText('paid', { exact: true })).toBeVisible({ timeout: 25_000 });

    // Return to /admin/audit and confirm ₱0.00 unsettled balance
    await page.goto('/admin/audit');
    await expect(
      page.getByRole('heading', { name: 'Night Audit & Shift Close' }),
    ).toBeVisible({ timeout: 25_000 });
    await expect(
      page.locator('section[aria-labelledby="step-2-heading"]'),
    ).toContainText('All checked-out folios have a ₱0.00 balance.', {
      timeout: 25_000,
    });

    // Open Daily Flash / Shift Z-Reading modal & verify A4 + 80mm thermal print emulation
    await page.getByRole('button', { name: 'Print Daily Flash / Z-Reading' }).first().click();
    const zDialog = page.getByRole('dialog', {
      name: 'Daily Flash / Shift Z-Reading',
    });
    await expect(zDialog).toBeVisible();
    await expect(zDialog).toContainText('Casa Mabini Boutique Hotel');
    await expect(zDialog).toContainText('009-482-715-000');
    await expect(zDialog).toContainText('₱700.00');

    const zText = await zDialog.innerText();
    expect(zText).not.toMatch(VAT_OR_DISCOUNT_PATTERN);

    await assertCustomPrintPortal(page, 'a4', 'article[data-zreading-format="a4"]');
    await zDialog.getByRole('button', { name: '80mm Thermal POS' }).click();
    await assertCustomPrintPortal(page, 'thermal_80mm', 'article[data-zreading-format="thermal_80mm"]');
    await zDialog.getByRole('button', { name: 'Close' }).click();
    await expect(zDialog).toBeHidden();

    // Execute Close Business Day & Roll Inventory
    await page.getByRole('button', { name: 'Close Business Day & Roll Inventory' }).click();
    const confirmRegion = page.getByRole('region', {
      name: 'Confirm Night Audit Shift Close',
    });
    await expect(confirmRegion).toBeVisible();
    await confirmRegion.getByRole('button', { name: 'Confirm Close & Lock Day' }).click();

    const lockedDayBtn = page.getByRole('button', {
      name: `${initialBusinessDate} · Locked`,
    });
    await expect(lockedDayBtn).toBeVisible({ timeout: 30_000 });

    // Switch to locked business day and confirm read-only state
    await lockedDayBtn.click();
    await expect(
      page.getByText(`Locked Business Day (${initialBusinessDate}): Read-Only Mode`),
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Business Day Locked' }),
    ).toBeDisabled();
  });
});
