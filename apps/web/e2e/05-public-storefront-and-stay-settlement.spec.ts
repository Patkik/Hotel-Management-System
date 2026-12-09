import { expect, test } from '@playwright/test';
import {
  assertNoHorizontalOverflow,
  assertNoSeriousOrCriticalA11y,
  loginAsEmulatorRole,
  resetEmulatorState,
  setThemeViaToggle,
} from './helpers';

test.describe('Public Guest Storefront (/book) & Stay Portal (/stay/[token])', () => {
  test.beforeEach(async () => {
    await resetEmulatorState();
  });

  test('books category-only stay with 50% PayMongo deposit, settles balance on /stay/[token], and enforces Staff-Only Room Firewall + WCAG 2.2 a11y', async ({
    browser,
    page,
  }) => {
    test.setTimeout(90_000);

    // Seed demo property via staff emulator login first
    await loginAsEmulatorRole(page, 'Front Desk');

    // Open fresh unauthenticated guest browser context
    const guestContext = await browser.newContext();
    const guestPage = await guestContext.newPage();

    await guestPage.goto('/book');
    await expect(
      guestPage.getByRole('heading', { name: 'Casa Mabini Boutique Hotel' }),
    ).toBeVisible();
    await expect(
      guestPage.getByRole('heading', { name: 'Standard Mabini' }),
    ).toBeVisible({ timeout: 25_000 });

    // Staff-Only Room Visualization Firewall on /book
    const storefrontText = await guestPage.locator('main').innerText();
    expect(storefrontText).not.toMatch(/\bRoom\s+101\b/i);
    expect(storefrontText).not.toMatch(/\bFloor\s+1\b/i);

    await assertNoSeriousOrCriticalA11y(guestPage, '/book');

    // Select Standard Mabini, toggle Quiet preference, advance to Step 3, select 50% deposit
    await guestPage
      .getByRole('button', { name: 'Select Standard Mabini' })
      .click();
    await guestPage.getByRole('button', { name: 'Quiet' }).click();
    await guestPage
      .getByRole('button', { name: 'Continue to Guest Details' })
      .click();
    await guestPage.getByLabel(/Pay 50% Deposit Now/i).check();

    await guestPage.getByLabel('Full Name').fill('Melchora Aquino');
    await guestPage.getByLabel('Email Address').fill('melchora@example.ph');
    await guestPage.getByLabel('Mobile Number').fill('+639179990011');

    await guestPage
      .getByRole('button', { name: /Continue to PayMongo/i })
      .click();

    await expect(
      guestPage.getByRole('heading', {
        name: /Reservation Created: Complete PayMongo Payment/i,
      }),
    ).toBeVisible({ timeout: 25_000 });

    const stayPortalHref = await guestPage
      .getByRole('link', { name: /Open Guest Stay Portal/i })
      .getAttribute('href');
    expect(stayPortalHref).toMatch(/^\/stay\//);

    // Pay 50% deposit via PayMongo Emulator Simulator
    await guestPage
      .getByRole('link', { name: /Proceed to PayMongo Checkout/i })
      .click();
    await guestPage.waitForURL(/\/dev\/paymongo-simulator\//);
    await expect(
      guestPage.getByRole('heading', {
        name: 'PayMongo API v2 Sandbox Simulator',
      }),
    ).toBeVisible();

    await guestPage
      .getByRole('button', { name: 'Simulate Payment Paid' })
      .click();
    await expect(guestPage.getByText('paid', { exact: true })).toBeVisible({
      timeout: 25_000,
    });

    await guestPage.getByRole('link', { name: 'Return to Your Stay' }).click();
    await guestPage.waitForURL(/\/stay\//);

    // Verify confirmed + partially paid + payment ledger + policy + firewall
    await expect(guestPage.getByText('confirmed', { exact: true })).toBeVisible({
      timeout: 25_000,
    });
    await expect(
      guestPage.getByText('partially paid', { exact: true }),
    ).toBeVisible();
    await expect(guestPage.getByText('14:00 / 12:00')).toBeVisible();
    await expect(guestPage.getByText('Quiet')).toBeVisible();

    const ledgerSection = guestPage.getByRole('region', {
      name: 'PayMongo payment ledger',
    });
    await expect(ledgerSection.locator('li')).toHaveCount(1);

    const stayTextAfterDeposit = await guestPage.locator('main').innerText();
    expect(stayTextAfterDeposit).not.toMatch(/\bRoom\s+\d+\b/i);
    expect(stayTextAfterDeposit).not.toMatch(/\bFloor\s+\d+\b/i);

    await assertNoSeriousOrCriticalA11y(guestPage, '/stay/[token] (partial)');

    // Settle remaining balance via PayMongo
    await guestPage.getByRole('button', { name: /Pay Balance/i }).click();
    const balanceCheckoutLink = guestPage.getByRole('link', {
      name: /Proceed to PayMongo Checkout/i,
    });
    await expect(balanceCheckoutLink).toBeVisible({ timeout: 25_000 });
    await balanceCheckoutLink.click();

    await guestPage.waitForURL(/\/dev\/paymongo-simulator\//);
    await guestPage
      .getByRole('button', { name: 'Simulate Payment Paid' })
      .click();
    await expect(guestPage.getByText('paid', { exact: true })).toBeVisible({
      timeout: 25_000,
    });

    await guestPage.getByRole('link', { name: 'Return to Your Stay' }).click();
    await guestPage.waitForURL(/\/stay\//);

    await expect(
      guestPage.getByText('paid', { exact: true }).first(),
    ).toBeVisible({ timeout: 25_000 });
    await expect(ledgerSection.locator('li')).toHaveCount(2);
    await expect(
      guestPage.getByRole('button', { name: /Pay Balance/i }),
    ).toHaveCount(0);

    await assertNoSeriousOrCriticalA11y(guestPage, '/stay/[token] (paid)');
    await guestContext.close();
  });

  test('cancels reservation on /stay/[token] and restores category inventory on /book', async ({
    browser,
    page,
  }) => {
    test.setTimeout(90_000);

    await loginAsEmulatorRole(page, 'Front Desk');

    const guestContext = await browser.newContext();
    const guestPage = await guestContext.newPage();

    await guestPage.goto('/book');
    await expect(
      guestPage.getByRole('heading', { name: 'Deluxe Courtyard' }),
    ).toBeVisible({ timeout: 25_000 });

    const deluxeCard = guestPage
      .locator('article')
      .filter({ hasText: 'Deluxe Courtyard' })
      .first();
    const initialRemainingText = await deluxeCard
      .getByText(/\d+ rooms? left/)
      .innerText();

    await guestPage
      .getByRole('button', { name: 'Select Deluxe Courtyard' })
      .click();
    await guestPage
      .getByRole('button', { name: 'Continue to Guest Details' })
      .click();
    await guestPage.getByLabel('Full Name').fill('Josefa Escoda');
    await guestPage.getByLabel('Email Address').fill('josefa@example.ph');
    await guestPage.getByLabel('Mobile Number').fill('+639187776655');
    await guestPage
      .getByRole('button', { name: /Continue to PayMongo/i })
      .click();

    await expect(
      guestPage.getByRole('link', { name: /Open Guest Stay Portal/i }),
    ).toBeVisible({ timeout: 25_000 });
    await guestPage
      .getByRole('link', { name: /Open Guest Stay Portal/i })
      .click();
    await guestPage.waitForURL(/\/stay\//);

    await expect(
      guestPage.getByRole('button', { name: 'Cancel Reservation' }),
    ).toBeVisible({ timeout: 25_000 });
    await guestPage
      .getByRole('button', { name: 'Cancel Reservation' })
      .click();
    await guestPage
      .getByRole('button', { name: 'Confirm Cancellation' })
      .click();

    await expect(
      guestPage.getByText('cancelled', { exact: true }),
    ).toBeVisible({ timeout: 25_000 });
    await expect(
      guestPage.getByRole('button', { name: /Pay Balance/i }),
    ).toHaveCount(0);

    // Return to /book and confirm remaining inventory count is restored
    await guestPage.getByRole('link', { name: 'Book Another Stay' }).click();
    await guestPage.waitForURL(/\/book/);
    await expect(
      deluxeCard.getByText(initialRemainingText, { exact: true }),
    ).toBeVisible({ timeout: 25_000 });

    await guestContext.close();
  });

  test('auto-seeds prop_demo_manila on unseeded /book, pre-fills suite from /, includes flat-PHP add-ons on stay receipt, and remembers guest details', async ({
    browser,
  }) => {
    test.setTimeout(120_000);

    // Explicitly do NOT log in via /login: verify direct /book auto-seeds fresh emulator
    const guestContext = await browser.newContext({
      viewport: { width: 1280, height: 800 },
    });
    const guestPage = await guestContext.newPage();

    await guestPage.goto('/book');
    await expect(
      guestPage.getByRole('heading', { name: 'Standard Mabini' }),
    ).toBeVisible({ timeout: 25_000 });
    await expect(
      guestPage.getByText(/Property 'prop_demo_manila' not found/i),
    ).toHaveCount(0);

    // Navigate via Landing (/) -> Select Suite pre-filling ?category=cat_standard & dates
    await guestPage.goto('/');
    await expect(
      guestPage.getByRole('heading', { name: /Quiet Rooms on/i }),
    ).toBeVisible();
    await guestPage.getByRole('link', { name: 'Select Suite' }).first().click();
    await guestPage.waitForURL(/\/book\?category=cat_standard&checkIn=/);

    await expect(
      guestPage.getByText(/Pre-selected from Casa Mabini overview/i),
    ).toBeVisible({ timeout: 25_000 });
    await expect(
      guestPage.getByRole('heading', { name: /Customize Stay: Standard Mabini/i }),
    ).toBeVisible();

    // Audit Step 2 in Light & Dark modes with reload persistence so CSS transitions settle cleanly
    await setThemeViaToggle(guestPage, 'light');
    await assertNoSeriousOrCriticalA11y(guestPage, '/book Step 2 (light)');
    await setThemeViaToggle(guestPage, 'dark');
    await guestPage.reload();
    await expect(
      guestPage.getByRole('heading', { name: /Customize Stay: Standard Mabini/i }),
    ).toBeVisible({ timeout: 25_000 });
    await expect(guestPage.locator('html')).toHaveClass(/\bdark\b/);
    await assertNoSeriousOrCriticalA11y(guestPage, '/book Step 2 (dark)');
    await setThemeViaToggle(guestPage, 'light');
    await assertNoHorizontalOverflow(guestPage, '/book Step 2 (1280x800)');

    // Select Breakfast (4 servings) + Late Check-Out Fee (and confirm NAIA Airport Transfer is removed)
    await expect(
      guestPage.getByText('NAIA Airport Transfer', { exact: false }),
    ).toHaveCount(0);
    await guestPage.getByRole('button', { name: /Match 4 servings/i }).click();
    await guestPage
      .getByRole('button', { name: /Increase Late Check-Out Fee/i })
      .click();
    await expect(
      guestPage
        .getByRole('complementary', { name: 'Booking itinerary summary' })
        .getByText('₱7,600.00'),
    ).toBeVisible();

    await guestPage
      .getByRole('button', { name: 'Continue to Guest Details' })
      .click();
    await assertNoSeriousOrCriticalA11y(guestPage, '/book Step 3 (light)');

    // 1-click Fill Demo Guest + Remember my details checked
    await guestPage.getByRole('button', { name: 'Fill Demo Guest' }).click();
    await expect(guestPage.getByLabel('Full Name')).toHaveValue('Clara Recto');
    await expect(
      guestPage.getByLabel(/Remember my details on this device/i),
    ).toBeChecked();

    await guestPage.getByRole('button', { name: /Continue to PayMongo/i }).click();
    await expect(
      guestPage.getByRole('heading', {
        name: /Reservation Created: Complete PayMongo Payment/i,
      }),
    ).toBeVisible({ timeout: 25_000 });
    await expect(
      guestPage.getByText('Filipino / Continental Breakfast', { exact: false }),
    ).toBeVisible();
    await expect(
      guestPage.getByText('Late Check-Out Fee', { exact: false }),
    ).toBeVisible();

    // Complete PayMongo Simulator payment & verify Stay Portal + Printable Receipt
    await guestPage
      .getByRole('link', { name: /Proceed to PayMongo Checkout/i })
      .click();
    await guestPage.waitForURL(/\/dev\/paymongo-simulator\//);
    await guestPage
      .getByRole('button', { name: 'Simulate Payment Paid' })
      .click();
    await expect(guestPage.getByText('paid', { exact: true })).toBeVisible({
      timeout: 25_000,
    });
    await guestPage.getByRole('link', { name: 'Return to Your Stay' }).click();
    await guestPage.waitForURL(/\/stay\//);

    await expect(
      guestPage.getByText('Filipino / Continental Breakfast', { exact: false }),
    ).toBeVisible({ timeout: 25_000 });
    await expect(
      guestPage.getByText('Late Check-Out Fee', { exact: false }),
    ).toBeVisible();

    const stayText = await guestPage.locator('main').innerText();
    expect(stayText).not.toMatch(/\bRoom\s+\d+\b|\bFloor\s+\d+\b/i);
    expect(stayText).not.toMatch(/senior citizen|pwd discount|12%\s*vat|vatable/i);

    await guestPage.getByRole('button', { name: 'Print Stay Receipt' }).click();
    const receiptDialog = guestPage.getByRole('dialog');
    await expect(receiptDialog).toBeVisible();
    await expect(receiptDialog).toContainText('OR-CM-');
    await expect(receiptDialog).toContainText('Filipino / Continental Breakfast');
    await expect(receiptDialog).toContainText('Late Check-Out Fee');

    // Return to /book?category=cat_standard and verify saved guest recall
    await guestPage.goto('/book?category=cat_standard');
    await expect(
      guestPage.getByRole('heading', { name: /Customize Stay: Standard Mabini/i }),
    ).toBeVisible({ timeout: 25_000 });
    await guestPage
      .getByRole('button', { name: 'Continue to Guest Details' })
      .click();
    await expect(
      guestPage.getByText(/Autofilled from your saved details/i),
    ).toBeVisible();
    await expect(guestPage.getByLabel('Full Name')).toHaveValue('Clara Recto');

    await guestContext.close();
  });
});
