import { expect, test } from '@playwright/test';
import { ADMIN, MEMBER, signIn } from './helpers';

test('an admin can see how much of each resource was booked per week', async ({ page }) => {
  await signIn(page, ADMIN.email);
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Utilization' })
    .click();

  await expect(page.getByRole('heading', { name: 'Utilization' })).toBeVisible();
  // The resource and the last 8 weeks.
  await expect(page.getByRole('columnheader')).toHaveCount(9);

  await page.getByRole('button', { name: 'Show' }).click();
  await expect(page.getByText('Choose the first day')).toBeVisible();

  // Wednesday to Wednesday, so the report is extended to both whole weeks.
  await page.getByLabel('From').fill('2026-10-07');
  await page.getByLabel('To').fill('2026-10-14');
  await page.getByRole('button', { name: 'Show' }).click();

  await expect(page.getByText('Showing Oct 5 – 18, 2026')).toBeVisible();
  await expect(page.getByRole('columnheader')).toHaveText(['Resource', 'Oct 5', 'Oct 12']);
  const percentage = /^(?!0%)\d+(\.\d)?%$/;
  await expect(page.getByRole('row', { name: /^Atrium/ }).getByRole('cell')).toHaveText([
    'Atrium',
    percentage,
    percentage,
  ]);
});

test('a member cannot open the utilization report', async ({ page }) => {
  await signIn(page, MEMBER.email);
  await expect(
    page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Utilization' }),
  ).toHaveCount(0);

  await page.goto('/utilization');
  await expect(page.getByRole('heading', { name: 'Utilization' })).toHaveCount(0);
});
