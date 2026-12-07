import { expect, test } from '@playwright/test';
import { assertNoSeriousOrCriticalA11y, loginAsEmulatorRole } from './helpers';

test.describe('Housekeeping (/hk) & Guest Stay Firewall (/stay/[token])', () => {
  test('verifies /stay/[token] Staff-Only Room Firewall and /hk mobile room turnover + WCAG 2.2 a11y', async ({
    browser,
    page,
  }) => {
    await loginAsEmulatorRole(page, 'Front Desk');

    // Create a booking assigned to Room 301 (Standard Mabini, unoccupied) and capture stayToken
    await page.getByRole('button', { name: 'New Booking' }).click();
    const qbDialog = page.getByRole('dialog');
    await expect(qbDialog.getByRole('heading', { name: 'New Booking' })).toBeVisible();

    const roomSelect = qbDialog.locator('#qb-room');
    const room301Opt = roomSelect.locator('option', { hasText: 'Room 301' });
    await expect(room301Opt).toHaveCount(1);
    const room301Val = await room301Opt.getAttribute('value');
    expect(room301Val).toBeTruthy();
    await roomSelect.selectOption(room301Val!);

    await qbDialog.locator('#qb-guest-name').fill('Gabriela Silang');
    await qbDialog.locator('#qb-guest-email').fill('gabriela@example.com');
    await qbDialog.locator('#qb-guest-phone').fill('+639175558899');

    const createRespPromise = page.waitForResponse(
      (res) =>
        res.url().includes('createBooking') &&
        res.request().method() === 'POST' &&
        res.status() === 200,
    );
    await qbDialog.getByRole('button', { name: 'Confirm Booking' }).click();
    const createResp = await createRespPromise;
    const createJson = (await createResp.json()) as {
      result?: { stayToken?: string; confirmationCode?: string };
    };
    const stayToken = createJson.result?.stayToken;
    const confirmationCode = createJson.result?.confirmationCode;
    expect(stayToken).toBeTruthy();

    await qbDialog.getByRole('button', { name: 'Close panel' }).click();

    // 1. Guest Stay Portal (/stay/[token]) in unauthenticated browser context
    const guestContext = await browser.newContext();
    const guestPage = await guestContext.newPage();

    const stayCallablePromise = guestPage.waitForResponse(
      (res) =>
        res.url().includes('getPublicStayByToken') &&
        res.request().method() === 'POST' &&
        res.status() === 200,
    );
    await guestPage.goto(`/stay/${stayToken}?propertyId=prop_demo_manila`);
    const stayCallableResp = await stayCallablePromise;
    const stayCallableJson = (await stayCallableResp.json()) as {
      result?: Record<string, unknown>;
    };

    await expect(guestPage.getByText('Gabriela Silang')).toBeVisible();
    if (confirmationCode) {
      await expect(guestPage.getByText(confirmationCode)).toBeVisible();
    }

    // Staff-Only Room Visualization Firewall: no roomId, roomNumber, or floorId exposed
    const publicResult = stayCallableJson.result ?? {};
    expect(publicResult).not.toHaveProperty('roomId');
    expect(publicResult).not.toHaveProperty('roomNumber');
    expect(publicResult).not.toHaveProperty('floorId');
    const bodyText = await guestPage.locator('main').innerText();
    expect(bodyText).not.toMatch(/Room\s+301\b/i);
    expect(bodyText).not.toMatch(/\bFloor\s+3\b/i);
    expect(bodyText).not.toMatch(/\broom-301\b/i);

    await assertNoSeriousOrCriticalA11y(guestPage, '/stay/[token]');
    await guestContext.close();

    // 2. Mark Room 103 dirty via Front Desk RoomDrawer, then switch to Housekeeping on mobile viewport
    const floorRegion = page.getByRole('region', { name: /Interactive floor plan/ });
    await floorRegion.getByRole('button', { name: /^Room 103\b/ }).click();
    const roomDrawer = page.getByRole('dialog');
    await expect(roomDrawer.getByRole('heading', { name: 'Room 103' })).toBeVisible();
    await roomDrawer.getByRole('button', { name: 'dirty', exact: true }).click();
    await expect(page.getByText('Room 103 marked dirty.')).toBeVisible();
    await roomDrawer.getByRole('button', { name: 'Close panel' }).click();

    // Sign out and log in as Housekeeping on mobile viewport
    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.waitForURL(/\/login/);

    await page.setViewportSize({ width: 390, height: 844 });
    await loginAsEmulatorRole(page, 'Housekeeping');

    // Verify >= 44px touch targets on bottom nav and room action buttons
    const navButtons = page
      .getByRole('navigation', { name: 'Housekeeping views' })
      .getByRole('button');
    const navCount = await navButtons.count();
    expect(navCount).toBe(3);
    for (let i = 0; i < navCount; i += 1) {
      const box = await navButtons.nth(i).boundingBox();
      expect(box).not.toBeNull();
      expect(box!.height).toBeGreaterThanOrEqual(44);
    }

    const room103Card = page.locator('article').filter({ hasText: 'Room 103' }).first();
    await expect(room103Card).toBeVisible();

    for (const label of ['Dirty', 'Cleaning', 'Ready']) {
      const btnBox = await room103Card
        .getByRole('button', { name: label, exact: true })
        .boundingBox();
      expect(btnBox).not.toBeNull();
      expect(btnBox!.height).toBeGreaterThanOrEqual(44);
    }

    await assertNoSeriousOrCriticalA11y(page, '/hk');

    // Transition Room 103: dirty -> cleaning -> ready
    await room103Card.getByRole('button', { name: 'Cleaning', exact: true }).click();
    await expect(page.getByText('Room 103 marked cleaning.')).toBeVisible();
    await expect(room103Card.getByText('Cleaning', { exact: true }).first()).toBeVisible();

    await room103Card.getByRole('button', { name: 'Ready', exact: true }).click();
    await expect(page.getByText('Room 103 marked ready.')).toBeVisible();
    await expect(
      page.locator('article').filter({ hasText: 'Room 103' }),
    ).toHaveCount(0);
  });
});
