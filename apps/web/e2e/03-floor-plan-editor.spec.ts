import { expect, test } from '@playwright/test';
import {
  assertNoSeriousOrCriticalA11y,
  loginAsEmulatorRole,
  resetEmulatorState,
  setThemeViaToggle,
} from './helpers';

test.describe('Admin Floor-Plan Editor & Custom Room Categories', () => {
  test.beforeEach(async () => {
    await resetEmulatorState();
  });

  test('edits snap-to-grid canvas, saves floor plan, reloads, and verifies persistence + a11y', async ({
    page,
  }) => {
    await loginAsEmulatorRole(page, 'Admin');

    await page.getByRole('link', { name: 'Floor Plan' }).click();
    await page.waitForURL(/\/admin\/setup\/floor-plan/);
    await expect(page.getByRole('heading', { name: 'Floor-Plan Editor' })).toBeVisible();

    const canvas = page.getByRole('img', { name: /Editable floor canvas for Floor 1/ }).or(
      page.locator('svg[aria-label="Editable floor canvas for Floor 1"]'),
    );
    await expect(canvas).toBeVisible();

    await assertNoSeriousOrCriticalA11y(page, '/admin/setup/floor-plan');

    // Add a structural stairs element and drag it on the 20px snap-to-grid SVG canvas
    await page.getByRole('button', { name: '+ stairs' }).click();
    const labelInput = page.locator('#ed-el-label');
    await expect(labelInput).toBeVisible();
    await labelInput.fill('North Stairs');

    const elBox = canvas.getByRole('button', { name: /Element stairs North Stairs/ });
    await expect(elBox).toBeVisible();

    const initialX = Number(await page.locator('#ed-el-x').inputValue());
    const elRect = await elBox.boundingBox();
    expect(elRect).not.toBeNull();

    const cx = elRect!.x + elRect!.width / 2;
    const cy = elRect!.y + elRect!.height / 2;
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx + 60, cy, { steps: 10 });
    await page.mouse.up();

    const snappedX = Number(await page.locator('#ed-el-x').inputValue());
    expect(snappedX % 20).toBe(0);
    expect(snappedX).not.toBe(initialX);

    // Save Floor Plan and reload to confirm persistence
    await page.getByRole('button', { name: 'Save Floor Plan' }).click();
    await expect(page.getByText(/Saved .* \(\d+ rooms\)\./)).toBeVisible({ timeout: 35_000 });

    await page.reload();
    await expect(page.getByRole('heading', { name: 'Floor-Plan Editor' })).toBeVisible();

    const persistedEl = page
      .locator('svg[aria-label="Editable floor canvas for Floor 1"]')
      .getByRole('button', { name: /Element stairs North Stairs/ });
    await expect(persistedEl).toBeVisible();
    await persistedEl.click();

    const persistedX = Number(await page.locator('#ed-el-x').inputValue());
    expect(persistedX).toBe(snappedX);
  });

  test('admin creates a custom Room Category, assigns a room on Floor Plan, passes WCAG 2.2 AA, and exposes it live on /book', async ({
    browser,
    page,
  }) => {
    test.setTimeout(120_000);

    await loginAsEmulatorRole(page, 'Admin');
    await page.getByRole('link', { name: 'Room Categories', exact: true }).click();
    await page.waitForURL(/\/admin\/setup\/categories/);
    await expect(
      page.getByRole('heading', { name: 'Room Categories Setup' }),
    ).toBeVisible();

    await setThemeViaToggle(page, 'light');
    await assertNoSeriousOrCriticalA11y(page, '/admin/setup/categories (light)');
    await setThemeViaToggle(page, 'dark');
    await page.reload();
    await expect(
      page.getByRole('heading', { name: 'Room Categories Setup' }),
    ).toBeVisible();
    await assertNoSeriousOrCriticalA11y(page, '/admin/setup/categories (dark)');
    await setThemeViaToggle(page, 'light');

    // Create Luxury Penthouse category
    await page.getByRole('button', { name: /Add Room Category/i }).click();
    await page.getByLabel('Category Name').fill('Luxury Penthouse');
    await page.getByLabel(/Nightly Flat Rate \(PHP\)/i).fill('8500');
    await page.getByLabel('Max Guests').fill('4');
    await page
      .getByLabel('Description')
      .fill('Top-floor corner suite with private terrace');
    await page.getByRole('button', { name: 'balcony' }).click();
    await page.getByRole('button', { name: 'bathtub' }).click();
    await page.getByRole('button', { name: /Save Category/i }).click();

    await expect(
      page.getByRole('heading', { name: 'Luxury Penthouse' }),
    ).toBeVisible({ timeout: 25_000 });
    await expect(page.getByText('₱8,500.00 / night')).toBeVisible();

    // Assign a physical room on Floor Plan so inventory > 0
    await page
      .getByRole('link', { name: /Assign Rooms on Floor Plan/i })
      .click();
    await page.waitForURL(/\/admin\/setup\/floor-plan/);
    await expect(
      page.getByRole('heading', { name: 'Floor-Plan Editor' }),
    ).toBeVisible();

    await page.getByRole('button', { name: 'Add Room' }).click();
    await page.locator('#ed-room-cat').selectOption({ label: 'Luxury Penthouse' });
    await page.getByRole('button', { name: 'Save Floor Plan' }).click();
    await expect(page.getByText(/Saved Ground Floor \(\d+ rooms\)\./)).toBeVisible({
      timeout: 35_000,
    });

    // Unauthenticated guest sees Luxury Penthouse live on /book
    const guestContext = await browser.newContext();
    const guestPage = await guestContext.newPage();
    await guestPage.goto('/book');
    await expect(
      guestPage.getByRole('heading', { name: 'Luxury Penthouse' }),
    ).toBeVisible({ timeout: 25_000 });
    await expect(guestPage.getByText('₱17,000.00').first()).toBeVisible();

    await guestContext.close();
  });
});
