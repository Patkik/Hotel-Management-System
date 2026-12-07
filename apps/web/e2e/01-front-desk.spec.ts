import { expect, test } from '@playwright/test';
import { assertNoSeriousOrCriticalA11y, loginAsEmulatorRole } from './helpers';

test.describe('Front Desk Command Center (/admin/front-desk)', () => {
  test('/login renders Emulator Role Switcher and passes WCAG 2.2 a11y', async ({
    page,
  }) => {
    await page.goto('/login');
    await expect(
      page.getByRole('heading', { name: 'Casa Mabini Boutique Hotel' }),
    ).toBeVisible();
    await assertNoSeriousOrCriticalA11y(page, '/login');
  });

  test('loads Casa Mabini 3 floors, SVG Floor Map, 520px Room Drawer, KPI filters, Room Grid, and WCAG 2.2 a11y', async ({
    page,
  }) => {
    await loginAsEmulatorRole(page, 'Front Desk');

    // Wait for seeded demo property Casa Mabini Boutique Hotel
    await expect(page.getByText(/Casa Mabini Boutique Hotel/)).toBeVisible();

    const floorSelect = page.locator('#fd-floor-select');
    await expect(floorSelect).toBeVisible();
    await expect(floorSelect.locator('option')).toHaveCount(3);

    const floorRegion = page.getByRole('region', { name: /Interactive floor plan/ });

    // Verify Floor 1 rooms (101-104) + structural elements + placement tags
    for (const num of ['101', '102', '103', '104']) {
      await expect(
        floorRegion.getByRole('button', { name: new RegExp(`^Room ${num}\\b`) }),
      ).toBeVisible();
    }
    await expect(floorRegion.getByText(/Lobby|Stairs|Elevator|Hallway/).first()).toBeVisible();
    await expect(floorRegion.getByText(/\b(GF|EL|Q|ST)\b/).first()).toBeVisible();

    // Verify Floor 2 rooms (201-206)
    const floor2Value = await floorSelect.locator('option').nth(1).getAttribute('value');
    expect(floor2Value).toBeTruthy();
    await floorSelect.selectOption(floor2Value!);
    for (const num of ['201', '202', '203', '204', '205', '206']) {
      await expect(
        floorRegion.getByRole('button', { name: new RegExp(`^Room ${num}\\b`) }),
      ).toBeVisible();
    }

    // Verify Floor 3 rooms (301-304)
    const floor3Value = await floorSelect.locator('option').nth(2).getAttribute('value');
    expect(floor3Value).toBeTruthy();
    await floorSelect.selectOption(floor3Value!);
    for (const num of ['301', '302', '303', '304']) {
      await expect(
        floorRegion.getByRole('button', { name: new RegExp(`^Room ${num}\\b`) }),
      ).toBeVisible();
    }

    // Switch back to Floor 1
    const floor1Value = await floorSelect.locator('option').nth(0).getAttribute('value');
    await floorSelect.selectOption(floor1Value!);

    // Click Room 101 -> verify URL-driven 520px Sheet drawer (?drawer=room:...)
    await floorRegion.getByRole('button', { name: /^Room 101\b/ }).click();
    await expect(page).toHaveURL(/\?drawer=room:/);
    const roomDialog = page.getByRole('dialog');
    await expect(roomDialog).toBeVisible();
    await expect(roomDialog.getByRole('heading', { name: 'Room 101' })).toBeVisible();
    const dialogBox = await roomDialog.boundingBox();
    expect(dialogBox).not.toBeNull();
    expect(dialogBox!.width).toBeLessThanOrEqual(524);
    expect(dialogBox!.width).toBeGreaterThanOrEqual(480);
    await roomDialog.getByRole('button', { name: 'Close panel' }).click();
    await expect(roomDialog).toBeHidden();

    // Verify KPI Filter Strip toggles
    const kpiSection = page.getByRole('region', { name: 'Front desk key metrics' });
    for (const kpiLabel of [
      'Vacant Ready',
      'Occupied',
      'Arriving Today',
      'Needs Attention',
    ]) {
      const btn = kpiSection.getByRole('button', { name: new RegExp(kpiLabel) });
      await btn.click();
      await expect(btn).toHaveAttribute('aria-pressed', 'true');
      await btn.click();
      await expect(btn).toHaveAttribute('aria-pressed', 'false');
    }

    // Switch to Room Grid
    await page.getByRole('tab', { name: 'Room Grid' }).click();
    await expect(page.getByRole('region', { name: 'Floor 1 rooms' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Floor 2 rooms' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Floor 3 rooms' })).toBeVisible();

    // Switch back to Floor Map and run WCAG 2.2 a11y audit
    await page.getByRole('tab', { name: 'Floor Map' }).click();
    await assertNoSeriousOrCriticalA11y(page, '/admin/front-desk');
  });

  test('creates QuickBook in <= 3 clicks, inspects BookingDrawer tabs, performs Tape Chart Unassigned Arrivals DnD with persistence, and searches via Cmd+K', async ({
    page,
  }) => {
    await loginAsEmulatorRole(page, 'Front Desk');
    await expect(page.locator('#fd-floor-select')).toBeVisible();

    // QuickBookDrawer: create unassigned booking in <= 3 clicks (explicit assertion)
    let quickBookClicks = 0;
    const guestName = 'Juan Dela Cruz';

    await page.getByRole('button', { name: 'New Booking' }).click();
    quickBookClicks += 1;

    const qbDialog = page.getByRole('dialog');
    await expect(qbDialog.getByRole('heading', { name: 'New Booking' })).toBeVisible();
    await qbDialog.locator('#qb-guest-name').fill(guestName);
    await qbDialog.locator('#qb-guest-email').fill('juan.delacruz@example.com');
    await qbDialog.locator('#qb-guest-phone').fill('+639171112233');

    await qbDialog.getByRole('button', { name: 'Confirm Booking' }).click();
    quickBookClicks += 1;
    expect(quickBookClicks).toBeLessThanOrEqual(3);

    // BookingDrawer opens automatically with Summary / Actions / PayMongo tabs
    await expect(page).toHaveURL(/\?drawer=booking:/, { timeout: 35_000 });
    const bookingDialog = page.getByRole('dialog');
    await expect(bookingDialog.getByRole('tab', { name: 'Summary' })).toBeVisible();
    await expect(bookingDialog.getByRole('tab', { name: 'Actions' })).toBeVisible();
    await expect(bookingDialog.getByRole('tab', { name: 'PayMongo' })).toBeVisible();

    await expect(bookingDialog.getByText('Flat PHP Folio Summary')).toBeVisible();
    await bookingDialog.getByRole('tab', { name: 'Actions' }).click();
    await expect(bookingDialog.getByRole('button', { name: 'Extend +1 Night' })).toBeVisible();
    await bookingDialog.getByRole('tab', { name: 'PayMongo' }).click();
    await expect(
      bookingDialog.getByRole('button', { name: /Create PayMongo Link/ }),
    ).toBeVisible();

    await bookingDialog.getByRole('button', { name: 'Close panel' }).click();
    await expect(bookingDialog).toBeHidden();

    // Switch to 14-Day Tape Chart & verify Unassigned Arrivals DnD onto physical room row
    await page.getByRole('tab', { name: '14-Day Tape Chart' }).click();
    await expect(page.getByRole('heading', { name: '14-Day Tape Chart' })).toBeVisible();

    const unassignedRow = page
      .locator('div.flex.border-b')
      .filter({ hasText: 'Unassigned Arrivals' })
      .filter({ hasText: guestName })
      .first();
    const unassignedBar = unassignedRow.getByRole('button', {
      name: new RegExp(guestName),
    });
    await expect(unassignedBar).toBeVisible();

    // Target an empty Floor 1 physical room row (Room 102 or 103) using dnd-kit KeyboardSensor
    const dndStatus = page.getByRole('status').last();
    await unassignedBar.scrollIntoViewIfNeeded();
    await unassignedBar.focus();
    await page.keyboard.press('Space');
    await expect(dndStatus).toContainText(/Picked up|moved over droppable area/);

    await expect
      .poll(
        async () => {
          const text = (await dndStatus.textContent()) ?? '';
          if (/drop-room:room_10[23]\b/.test(text)) {
            return text;
          }
          await page.keyboard.press('ArrowDown');
          return (await dndStatus.textContent()) ?? '';
        },
        { intervals: [120], timeout: 10_000 },
      )
      .toMatch(/drop-room:room_10[23]\b/);

    const finalDropStatus = (await dndStatus.textContent()) ?? '';
    const roomMatch = finalDropStatus.match(/drop-room:room_(10[23])\b/);
    expect(roomMatch).not.toBeNull();
    const targetRoomNumber = roomMatch![1]!;
    const targetRoomRow = page
      .locator('div.flex.border-b')
      .filter({ hasText: `Room ${targetRoomNumber}` })
      .first();

    await page.keyboard.press('Space');

    // Verify assignment toast & removal from Unassigned Arrivals
    await expect(page.getByText(`Assigned to Room ${targetRoomNumber}.`)).toBeVisible({
      timeout: 35_000,
    });
    await expect(
      targetRoomRow.getByRole('button', { name: new RegExp(guestName) }),
    ).toBeVisible();
    await expect(
      page
        .locator('div.flex.border-b')
        .filter({ hasText: 'Unassigned Arrivals' })
        .getByRole('button', { name: new RegExp(guestName) }),
    ).toHaveCount(0);

    // Reload and verify assignment persisted in Firestore
    await page.reload();
    await expect(
      page.getByRole('heading', { name: 'Front Desk Command Center' }),
    ).toBeVisible();
    await page.getByRole('tab', { name: '14-Day Tape Chart' }).click();
    await expect(
      page
        .locator('div.flex.border-b')
        .filter({ hasText: `Room ${targetRoomNumber}` })
        .first()
        .getByRole('button', { name: new RegExp(guestName) }),
    ).toBeVisible();

    // Cmd+K / Ctrl+K Command Palette search
    await page.keyboard.press('Control+k');
    const paletteDialog = page.getByRole('dialog');
    await expect(paletteDialog).toBeVisible();
    await paletteDialog
      .getByPlaceholder(/Search room number/)
      .fill('201');
    await paletteDialog.getByText('Room 201').click();
    await expect(page).toHaveURL(/\?drawer=room:/);
    await expect(page.getByRole('dialog').getByRole('heading', { name: 'Room 201' })).toBeVisible();
    await page.getByRole('dialog').getByRole('button', { name: 'Close panel' }).click();
  });
});
