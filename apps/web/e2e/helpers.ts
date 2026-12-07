import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

export type EmulatorRoleLabel = 'Owner' | 'Admin' | 'Front Desk' | 'Housekeeping';

export async function loginAsEmulatorRole(
  page: Page,
  roleLabel: EmulatorRoleLabel,
): Promise<void> {
  await page.goto('/login');
  await expect(
    page.getByRole('heading', { name: 'Emulator Role Switcher' }),
  ).toBeVisible();

  const roleButton = page
    .getByRole('region', { name: 'Firebase Emulator Role Switcher' })
    .getByRole('button', { name: new RegExp(`^${roleLabel}\\b`) });

  await roleButton.click();

  if (roleLabel === 'Housekeeping') {
    await page.waitForURL(/\/hk$/);
    await expect(
      page.getByRole('heading', { name: 'Housekeeping Turnover' }),
    ).toBeVisible();
  } else {
    await page.waitForURL(/\/admin\/front-desk/);
    await expect(
      page.getByRole('heading', { name: 'Front Desk Command Center' }),
    ).toBeVisible();
  }
}

export async function assertNoSeriousOrCriticalA11y(
  page: Page,
  label: string,
): Promise<void> {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();

  const seriousOrCritical = results.violations.filter(
    (v) => v.impact === 'serious' || v.impact === 'critical',
  );

  expect(
    seriousOrCritical,
    `Expected 0 serious/critical WCAG 2.2 violations on ${label}, found:\n${JSON.stringify(
      seriousOrCritical.map((v) => ({
        id: v.id,
        impact: v.impact,
        description: v.description,
        nodes: v.nodes.map((n) => ({ target: n.target, failureSummary: n.failureSummary })),
      })),
      null,
      2,
    )}`,
  ).toHaveLength(0);
}
