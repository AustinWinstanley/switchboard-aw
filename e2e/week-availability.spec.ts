import { expect, test } from '@playwright/test';
import { MEMBER, freeDate, signIn } from './helpers';

test('choosing a resource loads its week in one request, without moving the form twice', async ({
  page,
}) => {
  await signIn(page, MEMBER.email);
  let requests = 0;
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(/\/availability/, async (route) => {
    requests += 1;
    await held;
    await route.continue();
  });

  await page.goto(`/bookings/new?date=${freeDate()}`);
  await page.getByLabel('Resource').selectOption({ label: 'Hot Desk A' });
  const strip = page.getByRole('region', { name: 'Week availability' });
  await expect(strip.getByText('Loading slots')).toBeAttached();
  const whileLoading = await strip.boundingBox();

  release();
  const slots = strip.getByRole('listitem').getByRole('button');
  await expect(slots.first()).toBeVisible();
  const loaded = await strip.boundingBox();
  expect(Math.abs(loaded!.height - whileLoading!.height)).toBeLessThanOrEqual(1);

  // The other days of the week are already here.
  await strip.locator('button[aria-pressed="false"]').first().click();
  await expect(slots.first()).toBeVisible();
  expect(requests).toBe(1);
});

test('availability that fails to load can be tried again', async ({ page }) => {
  await signIn(page, MEMBER.email);
  await page.route(/\/availability/, (route) =>
    route.fulfill({ status: 400, json: { error: { code: 'X', message: 'Not today' } } }),
  );
  await page.goto(`/bookings/new?date=${freeDate()}`);
  await page.getByLabel('Resource').selectOption({ label: 'Hot Desk A' });
  const strip = page.getByRole('region', { name: 'Week availability' });
  await expect(strip.getByRole('alert')).toContainText('Not today');

  await page.unroute(/\/availability/);
  await strip.getByRole('button', { name: 'Try again' }).click();
  await expect(strip.getByRole('listitem').getByRole('button').first()).toBeVisible();
});
