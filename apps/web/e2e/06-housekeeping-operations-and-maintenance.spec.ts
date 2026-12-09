import { expect, test } from '@playwright/test';
import {
  assertNoSeriousOrCriticalA11y,
  loginAsEmulatorRole,
  resetEmulatorState,
} from './helpers';

test.describe('Phase 4: Housekeeping Operations & Maintenance', () => {
  test.beforeEach(async () => {
    await resetEmulatorState();
  });

  test('Front Desk assigns rooms, schedules & clears OOO maintenance, and views audit log with 0 Axe violations', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1280, height: 840 });
    await loginAsEmulatorRole(page, 'Front Desk');

    await page.getByRole('link', { name: 'Housekeeping' }).click();
    await expect(page).toHaveURL(/\/admin\/housekeeping$/);
    await expect(
      page.getByRole('heading', { name: 'Housekeeping Operations & Maintenance' }),
    ).toBeVisible({ timeout: 20_000 });

    const room102Row = page.locator('tbody tr', { hasText: '102' }).first();
    await expect(room102Row).toBeVisible();

    // Assign Room 102 to Ana Santos
    await page.getByRole('checkbox', { name: 'Select room 102' }).check();
    await page.getByLabel('Assign housekeeper').selectOption('hk_demo_ana');
    await page.getByRole('button', { name: /Assign Selected/i }).click();

    await expect(page.getByText(/Assigned 1 room\(s\) to Ana Santos/i)).toBeVisible({
      timeout: 30_000,
    });
    await expect(room102Row).toContainText('Ana Santos');

    // Schedule OOO maintenance on free Room 104
    const room104Row = page.locator('tbody tr', { hasText: '104' }).first();
    await room104Row
      .getByRole('button', { name: 'Schedule Maintenance' })
      .click();

    await expect(
      page.getByRole('heading', { name: /Schedule Room Maintenance \(OOO\)/i }),
    ).toBeVisible();
    await page.getByLabel('Maintenance Notes').fill('Plumbing valve check');
    await page
      .getByRole('button', { name: 'Confirm Maintenance Block' })
      .click();

    await expect(
      page.getByText(/Room 104 blocked Out of Order for 1 night\(s\)\./i),
    ).toBeVisible({ timeout: 30_000 });
    await expect(room104Row).toContainText('Out of Order');
    await expect(room104Row).toContainText('Plumbing valve check');

    // Clear OOO back to Dirty on Room 104
    await room104Row.getByRole('button', { name: 'Clear OOO' }).click();
    await expect(
      page.getByText(/Cleared maintenance block for Room 104\./i),
    ).toBeVisible({ timeout: 30_000 });
    await expect(room104Row).toContainText('Dirty');

    // Audit log shows all three housekeeping operations
    await expect(page.getByText('housekeeping.rooms_assigned').first()).toBeVisible({
      timeout: 10_000,
    });
    await expect(page.getByText('housekeeping.maintenance_blocked').first()).toBeVisible();
    await expect(page.getByText('housekeeping.maintenance_cleared').first()).toBeVisible();

    await assertNoSeriousOrCriticalA11y(page, '/admin/housekeeping');
  });

  test('Mobile Housekeeping portal renders 44px+ bottom bar, Rush Arrivals, My Rooms empty action, and 0 Axe violations', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await loginAsEmulatorRole(page, 'Housekeeping');

    await expect(
      page.getByRole('heading', { name: 'Housekeeping Turnover' }),
    ).toBeVisible({ timeout: 20_000 });

    const nav = page.getByRole('navigation', { name: 'Housekeeping views' });
    const navButtons = nav.locator('button');
    expect(await navButtons.count()).toBe(3);

    for (let i = 0; i < 3; i++) {
      const box = await navButtons.nth(i).boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    }

    await nav.getByRole('button', { name: 'Rush Arrivals' }).click();
    await expect(
      page.getByText(/No rush arrivals waiting|Arrival /i).first(),
    ).toBeVisible();

    await nav.getByRole('button', { name: 'My Rooms' }).click();
    await expect(
      page.getByText('No rooms are currently assigned to your account.'),
    ).toBeVisible();
    await page.getByRole('button', { name: 'View All Dirty' }).click();
    await expect(
      page.locator('article').filter({ hasText: 'Room 102' }).first(),
    ).toBeVisible();

    await assertNoSeriousOrCriticalA11y(page, '/hk mobile');
  });
});
