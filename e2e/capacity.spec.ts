import { expect, test } from '@playwright/test';
import { MEMBER, freeDate, signIn } from './helpers';

test('the booking form shows the capacity and refuses more attendees', async ({ page }) => {
  await signIn(page, MEMBER.email);
  await page.goto('/bookings/new');

  await page.getByLabel('Resource').selectOption({ label: 'Hot Desk A' });
  await expect(page.getByText('Capacity: 1')).toBeVisible();

  await page.getByLabel('Date').fill(freeDate());
  await page.getByLabel('Start time').selectOption('10:00');
  await page.getByLabel('Attendees').fill('2');
  await page.getByRole('button', { name: 'Confirm booking' }).click();

  await expect(page.getByText('Hot Desk A has a capacity of 1')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'New booking' })).toBeVisible();
});
