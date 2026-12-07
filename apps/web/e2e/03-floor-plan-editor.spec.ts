import { expect, test } from '@playwright/test';
import { assertNoSeriousOrCriticalA11y, loginAsEmulatorRole } from './helpers';

test.describe('Admin Floor-Plan Editor (/admin/setup/floor-plan)', () => {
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
});
