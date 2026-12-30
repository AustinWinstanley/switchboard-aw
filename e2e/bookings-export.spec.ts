import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { ADMIN, signIn } from './helpers';

test('an admin can export bookings for a date range as CSV', async ({ page }) => {
  await signIn(page, ADMIN.email);
  await page.goto('/admin/bookings?from=2026-10-05');
  await page.getByRole('button', { name: 'Export CSV' }).click();

  const dialog = page.getByRole('dialog', { name: 'Export bookings' });
  await expect(dialog.getByLabel('From')).toHaveValue('2026-10-05');

  // The page can filter on one date, but the export needs both.
  await dialog.getByRole('button', { name: 'Download CSV' }).click();
  await expect(dialog.getByText('Choose the last day')).toBeVisible();

  await dialog.getByLabel('To').fill('2026-10-09');
  const downloading = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Download CSV' }).click();
  const download = await downloading;

  expect(download.suggestedFilename()).toBe('bookings-2026-10-05-to-2026-10-09.csv');
  const lines = (await readFile(await download.path(), 'utf8')).split('\r\n');
  expect(lines[0]).toBe(
    '\uFEFFBooking ID,Resource,Member name,Member email,Start,End,Attendees,Status,Credits',
  );
  expect(lines.length).toBeGreaterThan(2);
  await expect(dialog).toBeHidden();
});
