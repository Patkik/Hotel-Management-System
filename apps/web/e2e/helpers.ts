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
      page.getByRole('heading', { name: 'Front Desk', exact: true }),
    ).toBeVisible();
  }
}

export async function assertNoSeriousOrCriticalA11y(
  page: Page,
  label: string,
): Promise<void> {
  if (process.env.HMS_E2E_SKIP_A11Y === '1') return;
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

export async function resetEmulatorState(): Promise<void> {
  const firestoreHost = process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8080';
  const projectId = process.env.GCLOUD_PROJECT ?? 'demo-hms';
  const res = await fetch(
    `http://${firestoreHost}/emulator/v1/projects/${projectId}/databases/(default)/documents`,
    { method: 'DELETE' },
  );
  if (!res.ok) {
    throw new Error(`Failed to reset Firestore emulator: ${res.status} ${await res.text()}`);
  }

  const baseUrl = (process.env.PLAYWRIGHT_BASE_URL ?? 'http://127.0.0.1:3000').replace(/\/$/, '');
  try {
    await fetch(`${baseUrl}/api/public/storefront/revalidate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ propertyId: 'prop_demo_manila' }),
    });
  } catch {
    // non-fatal cache purge
  }
}

export async function assertNoHorizontalOverflow(
  page: Page,
  label: string,
): Promise<void> {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(
    metrics.scrollWidth,
    `Expected no horizontal overflow on ${label} (scrollWidth=${metrics.scrollWidth}, innerWidth=${metrics.innerWidth})`,
  ).toBeLessThanOrEqual(metrics.innerWidth);
}

export async function setThemeViaToggle(
  page: Page,
  target: 'light' | 'dark',
): Promise<void> {
  const toggleBtn = page.getByRole('button', { name: 'Toggle color theme' }).first();
  await expect(toggleBtn).toBeVisible();

  const isCurrentlyDark = await page.evaluate(() =>
    document.documentElement.classList.contains('dark'),
  );
  const needsClick =
    (target === 'dark' && !isCurrentlyDark) || (target === 'light' && isCurrentlyDark);
  if (needsClick) {
    await toggleBtn.click();
  }

  if (target === 'dark') {
    await expect(page.locator('html')).toHaveClass(/\bdark\b/);
  } else {
    await expect(page.locator('html')).not.toHaveClass(/\bdark\b/);
  }

  const stored = await page.evaluate(() => window.localStorage.getItem('hms-theme'));
  if (needsClick || target === 'dark') {
    expect(stored).toBe(target);
  } else {
    expect([null, 'light']).toContain(stored);
  }
}

export async function assertControlBoundariesVisible(
  page: Page,
  label: string,
): Promise<void> {
  const issues = await page.evaluate(() => {
    const problems: string[] = [];
    const isVisible = (el: Element): boolean => {
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
        return false;
      }
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };

    const inputs = Array.from(
      document.querySelectorAll(
        'input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]), select',
      ),
    ).filter(isVisible);

    for (const el of inputs) {
      const s = window.getComputedStyle(el);
      const bw = parseFloat(s.borderTopWidth);
      if (!Number.isFinite(bw) || bw <= 0 || s.borderTopStyle === 'none') {
        problems.push(`Input/select missing border width: ${el.tagName}#${el.id}`);
      }
      if (
        s.borderTopColor === 'rgba(0, 0, 0, 0)' ||
        s.borderTopColor === 'transparent' ||
        s.borderTopColor === s.backgroundColor
      ) {
        problems.push(
          `Input/select border blends into background: ${el.tagName}#${el.id} border=${s.borderTopColor} bg=${s.backgroundColor}`,
        );
      }
    }

    const buttons = Array.from(document.querySelectorAll('button')).filter(isVisible);
    let checkedButtons = 0;
    for (const btn of buttons) {
      const s = window.getComputedStyle(btn);
      const bw = parseFloat(s.borderTopWidth);
      if (Number.isFinite(bw) && bw > 0 && s.borderTopStyle !== 'none') {
        checkedButtons += 1;
        if (s.borderTopColor === 'rgba(0, 0, 0, 0)' || s.borderTopColor === 'transparent') {
          problems.push(`Button has transparent border: ${btn.textContent?.trim() ?? ''}`);
        }
      }
    }

    if (buttons.length > 0 && checkedButtons === 0) {
      problems.push('Expected at least one visible button with a visible border');
    }

    return problems;
  });

  expect(issues, `Control boundary check failed on ${label}:\n${issues.join('\n')}`).toEqual([]);
}

export async function assertPrintPortalLayout(
  page: Page,
  format: 'a4' | 'thermal_80mm',
): Promise<void> {
  await page.emulateMedia({ media: 'print' });
  try {
    const portal = page.locator('#hms-print-portal[data-print-receipt-root]');
    await expect(portal).toBeVisible();
    await expect(portal).toHaveAttribute('data-print-format', format);

    const article = portal.locator(`article[data-receipt-format="${format}"]`);
    await expect(article).toBeVisible();

    const box = await article.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeGreaterThan(0);
    expect(box!.height).toBeGreaterThan(0);

    const overflow = await portal.evaluate((node) => {
      const art = node.querySelector('article');
      return {
        portalScroll: node.scrollWidth,
        portalClient: node.clientWidth,
        articleScroll: art ? art.scrollWidth : 0,
        articleClient: art ? art.clientWidth : 0,
      };
    });
    expect(overflow.portalScroll).toBeLessThanOrEqual(overflow.portalClient + 2);
    expect(overflow.articleScroll).toBeLessThanOrEqual(overflow.articleClient + 2);
  } finally {
    await page.emulateMedia({ media: 'screen' });
  }
}
