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

const ROOM_LEAK_PATTERN =
  /\bRoom\s+\d+\b|\bFloor\s+\d+\b|\broom_\d+\b|\broom-\d+\b|\bfloor_\d+\b|roomNumber|roomId|floorId|Assigned Room/i;

function attachRuntimeErrorCollectors(page: Page): {
  consoleErrors: string[];
  pageErrors: string[];
} {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });
  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
  });
  return { consoleErrors, pageErrors };
}

async function assertLandingLuxuryExperience(page: Page): Promise<void> {
  await expect(page.getByText('Casa Mabini Boutique Hotel').first()).toBeVisible();
  await expect(
    page.getByRole('heading', {
      name: /Quiet Rooms on A\. Mabini Since 1938\./i,
    }),
  ).toBeVisible();

  // 3 signature suite categories
  const suitesSection = page.getByRole('region', {
    name: 'Signature Suite Categories',
  });
  await expect(suitesSection).toBeVisible();
  await expect(
    suitesSection.getByRole('heading', { name: 'Standard Mabini' }),
  ).toBeVisible();
  await expect(
    suitesSection.getByRole('heading', { name: 'Deluxe Courtyard' }),
  ).toBeVisible();
  await expect(
    suitesSection.getByRole('heading', { name: 'Mabini Heritage Suite' }),
  ).toBeVisible();

  // Boutique count-up metrics
  const metricsSection = page.getByRole('region', {
    name: 'Casa Mabini boutique highlights',
  });
  await metricsSection.scrollIntoViewIfNeeded();
  await expect(metricsSection.getByText('14', { exact: true })).toBeVisible({
    timeout: 10_000,
  });
  await expect(metricsSection.getByText('3', { exact: true })).toBeVisible();
  await expect(metricsSection.getByText('₱2,800', { exact: true })).toBeVisible();
  await expect(metricsSection.getByText('100%', { exact: true })).toBeVisible();

  // Stamped PAID receipt card motif
  const folioSection = page.getByRole('region', {
    name: 'Transparent Flat-PHP Folio',
  });
  await folioSection.scrollIntoViewIfNeeded();
  await expect(
    folioSection.getByRole('heading', { name: 'Transparent Flat-PHP Folio' }),
  ).toBeVisible();

  const receiptCard = page.getByTestId('landing-receipt-card');
  await expect(receiptCard).toBeVisible();
  await expect(receiptCard).toContainText('Casa Mabini Boutique Hotel');
  await expect(receiptCard).toContainText('009-482-715-000');
  await expect(receiptCard).toContainText('OR-CM-MAB101');
  await expect(receiptCard).toContainText('₱5,600.00');

  const stamp = page.getByTestId('landing-paid-stamp');
  await expect(stamp).toBeVisible();
  await expect(stamp).toContainText('PAID');

  // Replay Stamp action keeps stamp rendered cleanly
  await page.getByRole('button', { name: 'Replay Stamp' }).click();
  await expect(page.getByTestId('landing-paid-stamp')).toBeVisible();
  await expect(page.getByTestId('landing-paid-stamp')).toContainText('PAID');

  // Staff-Only Room Visualization Firewall on public landing
  const mainText = await page.locator('main').innerText();
  expect(mainText).not.toMatch(ROOM_LEAK_PATTERN);
  const html = await page.content();
  expect(html).not.toMatch(/\broomId\b|\broomNumber\b|\bfloorId\b/);
}

test.describe('M6: Luxury Landing, Theme & WCAG AA, Responsive Viewport, Modern Check-In & Philippine Receipts', () => {
  test.beforeEach(async () => {
    await resetEmulatorState();
  });

  test('renders luxury landing page (/) cleanly on unseeded & seeded DB, supports reduced-motion, and enforces zero console/room-leak errors', async ({
    browser,
    page,
  }) => {
    test.setTimeout(90_000);

    // 1. Unseeded DB check
    const unseededErrors = attachRuntimeErrorCollectors(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');
    await assertLandingLuxuryExperience(page);
    await assertNoHorizontalOverflow(page, '/ (unseeded 1280x800)');

    await page.setViewportSize({ width: 390, height: 844 });
    await assertNoHorizontalOverflow(page, '/ (unseeded 390x844)');

    // Reduced motion check
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.reload();
    await assertLandingLuxuryExperience(page);
    const parallaxTransform = await page
      .getByTestId('hero-parallax-frame')
      .evaluate((el) => window.getComputedStyle(el).transform);
    expect(['none', 'matrix(1, 0, 0, 1, 0, 0)']).toContain(parallaxTransform);
    await page.emulateMedia({ reducedMotion: 'no-preference' });

    expect(unseededErrors.consoleErrors).toEqual([]);
    expect(unseededErrors.pageErrors).toEqual([]);

    // 2. Seeded DB check in fresh unauthenticated guest context
    await loginAsEmulatorRole(page, 'Front Desk');

    const guestContext = await browser.newContext({
      viewport: { width: 1280, height: 800 },
    });
    const guestPage = await guestContext.newPage();
    const seededErrors = attachRuntimeErrorCollectors(guestPage);

    await guestPage.goto('/');
    await assertLandingLuxuryExperience(guestPage);
    await assertNoHorizontalOverflow(guestPage, '/ (seeded 1280x800)');

    expect(seededErrors.consoleErrors).toEqual([]);
    expect(seededErrors.pageErrors).toEqual([]);
    await guestContext.close();
  });

  test('toggles Dark & Light themes with persistence, passes WCAG 2.2 AA & border visibility in both modes, and avoids overflow on desktop (1280x800) & mobile (390x844)', async ({
    browser,
    page,
  }) => {
    test.setTimeout(180_000);

    // Sign in as Front Desk (seeds demo property)
    await loginAsEmulatorRole(page, 'Front Desk');

    // Audit /admin/front-desk (Light + Dark + Reload Persistence + Boundaries + Desktop/Mobile Overflow)
    await page.setViewportSize({ width: 1280, height: 800 });
    await setThemeViaToggle(page, 'light');
    await assertNoHorizontalOverflow(page, '/admin/front-desk light 1280x800');
    await assertControlBoundariesVisible(page, '/admin/front-desk light');
    await assertNoSeriousOrCriticalA11y(page, '/admin/front-desk (light)');

    await setThemeViaToggle(page, 'dark');
    await page.reload();
    await expect(
      page.getByRole('heading', { name: 'Front Desk', exact: true }),
    ).toBeVisible();
    await expect(page.locator('html')).toHaveClass(/\bdark\b/);
    await assertNoHorizontalOverflow(page, '/admin/front-desk dark 1280x800');
    await assertControlBoundariesVisible(page, '/admin/front-desk dark');
    await assertNoSeriousOrCriticalA11y(page, '/admin/front-desk (dark)');

    await page.setViewportSize({ width: 390, height: 844 });
    await assertNoHorizontalOverflow(page, '/admin/front-desk dark 390x844');
    await setThemeViaToggle(page, 'light');
    await assertNoHorizontalOverflow(page, '/admin/front-desk light 390x844');

    // Audit /admin/holds
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/admin/holds');
    await expect(
      page.getByRole('heading', { name: /Messenger, Viber & Front-Desk Holds/ }),
    ).toBeVisible();
    await assertNoHorizontalOverflow(page, '/admin/holds light 1280x800');
    await assertNoSeriousOrCriticalA11y(page, '/admin/holds (light)');

    await setThemeViaToggle(page, 'dark');
    await page.reload();
    await expect(page.locator('html')).toHaveClass(/\bdark\b/);
    await assertNoSeriousOrCriticalA11y(page, '/admin/holds (dark)');
    await page.setViewportSize({ width: 390, height: 844 });
    await assertNoHorizontalOverflow(page, '/admin/holds dark 390x844');
    await setThemeViaToggle(page, 'light');

    // Audit /admin/housekeeping
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/admin/housekeeping');
    await expect(
      page.getByRole('heading', { name: 'Housekeeping Operations & Maintenance' }),
    ).toBeVisible({ timeout: 20_000 });
    await assertNoSeriousOrCriticalA11y(page, '/admin/housekeeping (light)');
    await setThemeViaToggle(page, 'dark');
    await assertNoSeriousOrCriticalA11y(page, '/admin/housekeeping (dark)');
    await setThemeViaToggle(page, 'light');

    // Audit /admin/revenue
    await page.goto('/admin/revenue');
    await expect(
      page.getByRole('heading', { name: /Revenue Management & Deterministic OR Controls/i }),
    ).toBeVisible({ timeout: 20_000 });
    await assertNoSeriousOrCriticalA11y(page, '/admin/revenue (light)');
    await setThemeViaToggle(page, 'dark');
    await assertNoSeriousOrCriticalA11y(page, '/admin/revenue (dark)');
    await setThemeViaToggle(page, 'light');

    // Sign out and audit /hk as Housekeeping
    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.waitForURL(/\/login/);
    await loginAsEmulatorRole(page, 'Housekeeping');

    await page.setViewportSize({ width: 1280, height: 800 });
    await assertNoHorizontalOverflow(page, '/hk light 1280x800');
    await assertNoSeriousOrCriticalA11y(page, '/hk (light)');
    await setThemeViaToggle(page, 'dark');
    await page.reload();
    await expect(page.locator('html')).toHaveClass(/\bdark\b/);
    await assertNoSeriousOrCriticalA11y(page, '/hk (dark)');
    await page.setViewportSize({ width: 390, height: 844 });
    await assertNoHorizontalOverflow(page, '/hk dark 390x844');

    // Audit Public Routes in fresh unauthenticated guest context
    const guestContext = await browser.newContext({
      viewport: { width: 1280, height: 800 },
    });
    const guestPage = await guestContext.newPage();

    // /login
    await guestPage.goto('/login');
    await expect(
      guestPage.getByRole('heading', { name: 'Casa Mabini Boutique Hotel' }),
    ).toBeVisible();
    await setThemeViaToggle(guestPage, 'light');
    await assertNoHorizontalOverflow(guestPage, '/login light 1280x800');
    await assertControlBoundariesVisible(guestPage, '/login light');
    await assertNoSeriousOrCriticalA11y(guestPage, '/login (light)');

    await setThemeViaToggle(guestPage, 'dark');
    await guestPage.reload();
    await expect(guestPage.locator('html')).toHaveClass(/\bdark\b/);
    await assertControlBoundariesVisible(guestPage, '/login dark');
    await assertNoSeriousOrCriticalA11y(guestPage, '/login (dark)');
    await guestPage.setViewportSize({ width: 390, height: 844 });
    await assertNoHorizontalOverflow(guestPage, '/login dark 390x844');
    await setThemeViaToggle(guestPage, 'light');

    // / (landing)
    await guestPage.setViewportSize({ width: 1280, height: 800 });
    await guestPage.goto('/');
    await assertNoSeriousOrCriticalA11y(guestPage, '/ (light)');
    await setThemeViaToggle(guestPage, 'dark');
    await guestPage.reload();
    await expect(guestPage.locator('html')).toHaveClass(/\bdark\b/);
    await assertNoSeriousOrCriticalA11y(guestPage, '/ (dark)');
    await setThemeViaToggle(guestPage, 'light');

    // /book
    await guestPage.goto('/book');
    await expect(
      guestPage.getByRole('heading', { name: 'Standard Mabini' }),
    ).toBeVisible({ timeout: 25_000 });
    await assertNoHorizontalOverflow(guestPage, '/book light 1280x800');
    await assertControlBoundariesVisible(guestPage, '/book light');
    await assertNoSeriousOrCriticalA11y(guestPage, '/book (light)');

    await setThemeViaToggle(guestPage, 'dark');
    await guestPage.reload();
    await expect(
      guestPage.getByRole('heading', { name: 'Standard Mabini' }),
    ).toBeVisible({ timeout: 25_000 });
    await expect(guestPage.locator('html')).toHaveClass(/\bdark\b/);
    await assertControlBoundariesVisible(guestPage, '/book dark');
    await assertNoSeriousOrCriticalA11y(guestPage, '/book (dark)');

    await guestPage.setViewportSize({ width: 390, height: 844 });
    await assertNoHorizontalOverflow(guestPage, '/book dark 390x844');
    await setThemeViaToggle(guestPage, 'light');

    // Create booking -> /dev/paymongo-simulator/[sessionId] -> /stay/[token]
    await guestPage.setViewportSize({ width: 1280, height: 800 });
    await guestPage.getByRole('button', { name: 'Select Standard Mabini' }).click();
    await guestPage.getByRole('button', { name: 'Continue to Guest Details' }).click();
    await guestPage.getByLabel('Full Name').fill('Emilio Jacinto');
    await guestPage.getByLabel('Email Address').fill('emilio@example.ph');
    await guestPage.getByLabel('Mobile Number').fill('+639175551234');
    await guestPage.getByRole('button', { name: /Continue to PayMongo/i }).click();

    await expect(
      guestPage.getByRole('link', { name: /Proceed to PayMongo Checkout/i }),
    ).toBeVisible({ timeout: 25_000 });
    await guestPage.getByRole('link', { name: /Proceed to PayMongo Checkout/i }).click();
    await guestPage.waitForURL(/\/dev\/paymongo-simulator\//);
    await expect(
      guestPage.getByRole('heading', { name: 'PayMongo API v2 Sandbox Simulator' }),
    ).toBeVisible();
    await expect(guestPage.getByRole('main').getByText(/₱/)).toBeVisible({
      timeout: 25_000,
    });

    await assertNoSeriousOrCriticalA11y(guestPage, '/dev/paymongo-simulator (light)');
    await setThemeViaToggle(guestPage, 'dark');
    await guestPage.reload();
    await expect(guestPage.locator('html')).toHaveClass(/\bdark\b/);
    await expect(guestPage.getByRole('main').getByText(/₱/)).toBeVisible({
      timeout: 25_000,
    });
    await assertNoSeriousOrCriticalA11y(guestPage, '/dev/paymongo-simulator (dark)');
    await setThemeViaToggle(guestPage, 'light');

    await guestPage.getByRole('button', { name: 'Simulate Payment Paid' }).click();
    await expect(guestPage.getByText('paid', { exact: true })).toBeVisible({
      timeout: 25_000,
    });
    await guestPage.getByRole('link', { name: 'Return to Your Stay' }).click();
    await guestPage.waitForURL(/\/stay\//);
    await expect(guestPage.getByText('Emilio Jacinto')).toBeVisible({
      timeout: 25_000,
    });

    await assertNoHorizontalOverflow(guestPage, '/stay/[token] light 1280x800');
    await assertNoSeriousOrCriticalA11y(guestPage, '/stay/[token] (light)');
    await setThemeViaToggle(guestPage, 'dark');
    await guestPage.reload();
    await expect(guestPage.locator('html')).toHaveClass(/\bdark\b/);
    await expect(guestPage.getByText('Emilio Jacinto')).toBeVisible({
      timeout: 25_000,
    });
    await assertNoSeriousOrCriticalA11y(guestPage, '/stay/[token] (dark)');

    await guestPage.setViewportSize({ width: 390, height: 844 });
    await assertNoHorizontalOverflow(guestPage, '/stay/[token] dark 390x844');
    await setThemeViaToggle(guestPage, 'light');
    await assertNoHorizontalOverflow(guestPage, '/stay/[token] light 390x844');

    await guestContext.close();
  });

  test('executes Check-In Desk workflow (MAB201 dirty -> ready -> checked_in) and verifies Philippine receipts (Staff, Simulator, Guest) across A4 & 80mm print emulation', async ({
    browser,
    page,
  }) => {
    test.setTimeout(150_000);

    await loginAsEmulatorRole(page, 'Front Desk');

    // 1. Mark Room 201 dirty on Floor 2 so Check-In Desk readiness flow is exercised end-to-end
    const floorSelect = page.locator('#fd-floor-select');
    const floor2Val = await floorSelect.locator('option').nth(1).getAttribute('value');
    expect(floor2Val).toBeTruthy();
    await floorSelect.selectOption(floor2Val!);

    const floorRegion = page.getByRole('region', { name: /Interactive floor plan/ });
    await floorRegion.getByRole('button', { name: /^Room 201\b/ }).click();
    const roomDrawer = page.getByRole('dialog');
    await expect(roomDrawer.getByRole('heading', { name: 'Room 201' })).toBeVisible();
    await roomDrawer.getByRole('button', { name: 'dirty', exact: true }).click();
    await expect(page.getByText('Room 201 marked dirty.')).toBeVisible();
    await roomDrawer.getByRole('button', { name: 'Close panel' }).click();

    // 2. Switch to Check-In Desk tab and verify MAB201 arrival readiness + Check In
    await page.getByRole('tab', { name: 'Check-In Desk' }).click();
    const mab201Card = page.getByTestId('arrival-card-booking_demo_arriving');
    await expect(mab201Card).toBeVisible();
    await expect(mab201Card).toContainText('MAB201');
    await expect(mab201Card).toContainText('Clara Villanueva');
    await expect(mab201Card).toContainText(/Room 201\s*·\s*Dirty/);

    const checkInBtn = mab201Card.getByRole('button', { name: 'Check In' });
    await expect(checkInBtn).toBeDisabled();

    await mab201Card.getByRole('button', { name: 'Mark Ready' }).click();
    await expect(page.getByText('Room 201 marked ready.')).toBeVisible();
    await expect(mab201Card).toContainText(/Room 201\s*·\s*Ready/);
    await expect(checkInBtn).toBeEnabled();

    await checkInBtn.click();
    await expect(page.getByText('Clara Villanueva checked in.')).toBeVisible({
      timeout: 30_000,
    });

    const inHouseMab201 = page.getByTestId('inhouse-card-booking_demo_arriving');
    await expect(inHouseMab201).toBeVisible();
    await expect(mab201Card).toHaveCount(0);

    // Reload and confirm checked_in state persisted
    await page.reload();
    await page.getByRole('tab', { name: 'Check-In Desk' }).click();
    await expect(page.getByTestId('inhouse-card-booking_demo_arriving')).toBeVisible();

    // 3. Open Printable Philippine Receipt from Staff (MAB101)
    const inHouseMab101 = page.getByTestId('inhouse-card-booking_demo_checked_in');
    await expect(inHouseMab101).toBeVisible();
    await inHouseMab101.getByRole('button', { name: 'Print Receipt' }).click();

    const staffReceiptDialog = page.getByRole('dialog');
    await expect(staffReceiptDialog).toBeVisible();
    await expect(staffReceiptDialog).toContainText('Casa Mabini Boutique Hotel');
    await expect(staffReceiptDialog).toContainText('009-482-715-000');
    await expect(
      staffReceiptDialog.getByText(/^(?:OR|AR)-[A-Z0-9-]+$/).first(),
    ).toBeVisible();
    await expect(staffReceiptDialog).toContainText('MAB101');
    await expect(staffReceiptDialog).toContainText('pay_dev_session_demo_mab101');
    await expect(staffReceiptDialog).toContainText(/₱\d/);
    await expect(
      staffReceiptDialog.locator('[data-testid="receipt-stamp"][data-stamp-status="PAID"]'),
    ).toBeVisible();

    const staffReceiptText = await staffReceiptDialog.innerText();
    expect(staffReceiptText).not.toMatch(VAT_OR_DISCOUNT_PATTERN);

    // A4 / Letter Folio & 80mm Thermal POS print emulation
    const a4Btn = staffReceiptDialog.getByRole('button', {
      name: 'A4 / Letter Folio',
    });
    const thermalBtn = staffReceiptDialog.getByRole('button', {
      name: '80mm Thermal POS',
    });
    await expect(a4Btn).toHaveAttribute('aria-pressed', 'true');
    await assertPrintPortalLayout(page, 'a4');

    await thermalBtn.click();
    await expect(thermalBtn).toHaveAttribute('aria-pressed', 'true');
    await assertPrintPortalLayout(page, 'thermal_80mm');

    await staffReceiptDialog.getByRole('button', { name: 'Close' }).click();
    await expect(staffReceiptDialog).toBeHidden();

    // 4. Guest /book -> Simulator Receipt -> /stay/[token] Receipt + Firewall + Print Emulation
    const guestContext = await browser.newContext({
      viewport: { width: 1280, height: 800 },
    });
    const guestPage = await guestContext.newPage();

    await guestPage.goto('/book');
    await expect(
      guestPage.getByRole('heading', { name: 'Standard Mabini' }),
    ).toBeVisible({ timeout: 25_000 });
    await guestPage.getByRole('button', { name: 'Select Standard Mabini' }).click();
    await guestPage.getByRole('button', { name: 'Continue to Guest Details' }).click();
    await guestPage.getByLabel(/Pay Full Stay Now/i).check();
    await guestPage.getByLabel('Full Name').fill('Apolinario Mabini');
    await guestPage.getByLabel('Email Address').fill('apolinario@example.ph');
    await guestPage.getByLabel('Mobile Number').fill('+639178889900');
    await guestPage.getByRole('button', { name: /Continue to PayMongo/i }).click();

    await expect(
      guestPage.getByRole('link', { name: /Proceed to PayMongo Checkout/i }),
    ).toBeVisible({ timeout: 25_000 });
    await guestPage.getByRole('link', { name: /Proceed to PayMongo Checkout/i }).click();
    await guestPage.waitForURL(/\/dev\/paymongo-simulator\//);

    await guestPage.getByRole('button', { name: 'Simulate Payment Paid' }).click();
    await expect(guestPage.getByText('paid', { exact: true })).toBeVisible({
      timeout: 25_000,
    });
    await expect(guestPage.getByText(/pay_dev_/)).toBeVisible({ timeout: 25_000 });
    const payRef = (await guestPage.getByText(/pay_dev_/).first().innerText()).trim();

    // Simulator Receipt
    await guestPage.getByRole('button', { name: /View & Print Receipt/i }).click();
    const simReceiptDialog = guestPage.getByRole('dialog');
    await expect(simReceiptDialog).toBeVisible();
    await expect(simReceiptDialog).toContainText('Casa Mabini Boutique Hotel');
    await expect(simReceiptDialog).toContainText('009-482-715-000');
    await expect(
      simReceiptDialog.getByText(/^OR-[A-Z0-9-]+$/).first(),
    ).toBeVisible();
    await expect(simReceiptDialog).toContainText(payRef);
    await expect(
      simReceiptDialog.locator('[data-testid="receipt-stamp"][data-stamp-status="PAID"]'),
    ).toBeVisible();

    const simReceiptText = await simReceiptDialog.innerText();
    expect(simReceiptText).not.toMatch(VAT_OR_DISCOUNT_PATTERN);
    expect(simReceiptText).not.toMatch(ROOM_LEAK_PATTERN);

    await simReceiptDialog.getByRole('button', { name: 'Close' }).click();
    await expect(simReceiptDialog).toBeHidden();

    // Return to /stay/[token] and inspect Guest Receipt + A4 & 80mm Print Emulation
    await guestPage.getByRole('link', { name: 'Return to Your Stay' }).click();
    await guestPage.waitForURL(/\/stay\//);
    await expect(guestPage.getByText('Apolinario Mabini')).toBeVisible({
      timeout: 25_000,
    });

    await guestPage.getByRole('button', { name: 'Print Stay Receipt' }).click();
    const guestReceiptDialog = guestPage.getByRole('dialog');
    await expect(guestReceiptDialog).toBeVisible();
    await expect(guestReceiptDialog).toContainText('Casa Mabini Boutique Hotel');
    await expect(guestReceiptDialog).toContainText('009-482-715-000');
    await expect(
      guestReceiptDialog.getByText(/^OR-[A-Z0-9-]+$/).first(),
    ).toBeVisible();
    await expect(guestReceiptDialog).toContainText(payRef);
    await expect(guestReceiptDialog).toContainText(/₱\d/);
    await expect(
      guestReceiptDialog.locator('[data-testid="receipt-stamp"][data-stamp-status="PAID"]'),
    ).toBeVisible();

    const guestReceiptText = await guestReceiptDialog.innerText();
    expect(guestReceiptText).not.toMatch(VAT_OR_DISCOUNT_PATTERN);
    expect(guestReceiptText).not.toMatch(ROOM_LEAK_PATTERN);

    await assertPrintPortalLayout(guestPage, 'a4');
    await guestReceiptDialog
      .getByRole('button', { name: '80mm Thermal POS' })
      .click();
    await assertPrintPortalLayout(guestPage, 'thermal_80mm');

    await guestReceiptDialog.getByRole('button', { name: 'Close' }).click();
    await guestContext.close();
  });
});
