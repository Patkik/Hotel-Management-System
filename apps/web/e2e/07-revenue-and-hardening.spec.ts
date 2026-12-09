import { expect, test } from '@playwright/test';
import { addDays } from '@hms/domain';
import {
  assertNoSeriousOrCriticalA11y,
  loginAsEmulatorRole,
  resetEmulatorState,
} from './helpers';

function manilaToday(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

test.describe('Wave 3 & 4: Revenue Management (/admin/revenue), Cached Storefront API & A11y', () => {
  test.beforeEach(async () => {
    await resetEmulatorState();
  });

  test('navigates to /admin/revenue, manages rate rules, runs deterministic OR controls & analytics, and passes WCAG 2.2 AA', async ({
    page,
  }) => {
    test.setTimeout(90_000);

    await loginAsEmulatorRole(page, 'Admin');
    await page.getByRole('link', { name: 'Revenue' }).click();
    await page.waitForURL(/\/admin\/revenue/);

    await expect(
      page.getByRole('heading', { name: /Revenue Management & Deterministic OR Controls/i }),
    ).toBeVisible({ timeout: 25_000 });

    const today = manilaToday();
    const ruleStart = addDays(today, 5);
    const ruleEnd = addDays(today, 7);

    // Tab 1: Create and delete seasonal rate calendar rule
    await page.getByLabel(/Rule Name/i).fill('E2E Sinulog Peak');
    await page.getByLabel(/Start Date/i).fill(ruleStart);
    await page.getByLabel(/End Date/i).fill(ruleEnd);
    await page.getByLabel(/Nightly Rate \(PHP\)/i).fill('3900');
    await page.getByLabel(/Priority/i).fill('40');
    await page.getByRole('button', { name: /Create Rate Rule/i }).click();

    await expect(page.getByText('E2E Sinulog Peak')).toBeVisible({ timeout: 20_000 });

    await page.getByRole('button', { name: /Delete rate rule E2E Sinulog Peak/i }).click();
    await expect(page.getByText('E2E Sinulog Peak')).toHaveCount(0, { timeout: 20_000 });

    // Tab 2: Deterministic OR Controls (default optIn=false -> buffer 0, then optIn=true)
    await page.getByRole('tab', { name: /OR Controls/i }).click();
    const optInBox = page.getByLabel(
      /Enable Deterministic Overbooking Optimization/i,
    );
    await expect(optInBox).not.toBeChecked();

    await page.getByRole('button', { name: /Evaluate OR Controls/i }).click();
    await expect(
      page.getByRole('heading', { name: 'Deterministic Evaluation Output' }),
    ).toBeVisible({ timeout: 20_000 });

    await optInBox.check();
    await page.getByRole('button', { name: /Evaluate OR Controls/i }).click();
    await expect(
      page.getByRole('heading', { name: 'Deterministic Evaluation Output' }),
    ).toBeVisible({ timeout: 20_000 });

    // Tab 3: Revenue Analytics TanStack Table
    await page.getByRole('tab', { name: /Analytics/i }).click();
    await expect(
      page.getByRole('heading', { name: /Category Revenue Breakdown/i }),
    ).toBeVisible({ timeout: 20_000 });
    await expect(
      page.getByRole('cell', { name: 'Standard Mabini' }),
    ).toBeVisible({ timeout: 20_000 });

    await assertNoSeriousOrCriticalA11y(page, '/admin/revenue');
  });

  test('serves short-TTL cached /api/public/storefront without leaking physical rooms/PII and renders rate plans on /book', async ({
    browser,
    page,
  }) => {
    test.setTimeout(90_000);

    await loginAsEmulatorRole(page, 'Front Desk');

    const guestContext = await browser.newContext();
    const guestPage = await guestContext.newPage();

    const checkIn = manilaToday();
    const checkOut = addDays(checkIn, 2);

    const apiRes = await guestPage.request.get(
      `/api/public/storefront?propertyId=prop_demo_manila&checkIn=${checkIn}&checkOut=${checkOut}`,
    );
    expect(apiRes.status()).toBe(200);
    expect(apiRes.headers()['cache-control'] ?? '').toContain('s-maxage=20');

    const body = (await apiRes.json()) as {
      property: { id: string; name: string };
      categories: unknown[];
      availability: unknown[];
      ratePlans: unknown[];
    };
    expect(body.property.id).toBe('prop_demo_manila');
    expect(body.categories).toHaveLength(3);
    expect(body.availability.length).toBeGreaterThan(0);
    expect(body.ratePlans.length).toBeGreaterThanOrEqual(6);

    const serialized = JSON.stringify(body);
    expect(serialized).not.toMatch(
      /roomNumber|floorId|roomSchedules|stayTokenHash|mateo\.mendoza|clara\.v|gabriel\.soriano/i,
    );

    await guestPage.goto('/book');
    await expect(
      guestPage.getByRole('heading', { name: 'Standard Mabini' }),
    ).toBeVisible({ timeout: 25_000 });
    await expect(guestPage.getByText(/Cancellation policy:/i)).toBeVisible();
    await expect(guestPage.getByText('Available Fare Tiers').first()).toBeVisible();
    await expect(guestPage.getByText('Flexible Best Available Rate').first()).toBeVisible();

    await guestPage.getByRole('button', { name: 'Select Standard Mabini' }).click();
    await expect(
      guestPage.getByRole('heading', { name: /Customize Stay: Standard Mabini/i }),
    ).toBeVisible();

    await assertNoSeriousOrCriticalA11y(guestPage, '/book (wave4)');
    await guestContext.close();
  });
});
