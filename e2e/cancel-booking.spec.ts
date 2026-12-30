import { expect, test } from '@playwright/test';
import { MEMBER, freeDate, signIn } from './helpers';

test('a member can cancel their own booking and get the credits back', async ({ page }) => {
  const title = `Cancel me ${Date.now()}`;
  const hour = 9 + Math.floor(Math.random() * 8);
  await signIn(page, MEMBER.email);
  const balance = page.getByRole('banner').getByText(/^\d+ credits?$/);
  const before = (await balance.textContent()) ?? '';

  await page.goto('/bookings/new');
  await page.getByLabel('Resource').selectOption({ label: 'Hot Desk A' });
  await page.getByLabel('Date').fill(freeDate());
  await page.getByLabel('Start time').selectOption(`${String(hour).padStart(2, '0')}:00`);
  await page.getByLabel('Title').fill(title);
  await page.getByRole('button', { name: 'Confirm booking' }).click();
  await expect(balance).not.toHaveText(before);

  const row = page.getByRole('row').filter({ hasText: title });
  await row.getByRole('button', { name: 'Cancel' }).click();
  const dialog = page.getByRole('dialog', { name: 'Cancel this booking?' });
  await expect(dialog.getByText(/You will get the full \d+ credits? back/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel booking' }).click();

  await expect(page.getByText(/Booking cancelled\. \d+ credits? returned/)).toBeVisible();
  await expect(row.getByText('Cancelled')).toBeVisible();
  await expect(row.getByRole('button')).toHaveCount(0);
  await expect(balance).toHaveText(before);
});
