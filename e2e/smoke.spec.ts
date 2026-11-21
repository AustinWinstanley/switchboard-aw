import { expect, test } from '@playwright/test';
import { ADMIN, MAILPIT_URL, MEMBER, freeDate, signIn } from './helpers';

test.describe('smoke', () => {
  test('a member can sign in and see the resource list', async ({ page }) => {
    await signIn(page, MEMBER.email);

    await expect(page.getByRole('article', { name: 'Atrium' })).toBeVisible();
    await expect(
      page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Members' }),
    ).toHaveCount(0);
  });

  test('a member can open the weekly calendar for a resource', async ({ page }) => {
    await signIn(page, MEMBER.email);

    await page
      .getByRole('article', { name: 'Atrium' })
      .getByRole('link', { name: 'View calendar' })
      .click();

    await expect(page.getByRole('heading', { name: 'Atrium' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Next week' })).toBeVisible();
    await expect(page.getByRole('group')).toHaveCount(7);
  });

  test('a member can book a desk and receives a confirmation email', async ({ page, request }) => {
    const date = freeDate();
    const hour = 9 + Math.floor(Math.random() * 8);
    const startTime = `${String(hour).padStart(2, '0')}:00`;
    const title = `Smoke ${Date.now()}`;

    await signIn(page, MEMBER.email);
    await page
      .getByRole('navigation', { name: 'Main' })
      .getByRole('link', { name: 'New booking' })
      .click();
    await expect(page.getByRole('heading', { name: 'New booking' })).toBeVisible();

    await page.getByLabel('Resource').selectOption({ label: 'Hot Desk A' });
    await page.getByLabel('Date').fill(date);
    await page.getByLabel('Start time').selectOption(startTime);
    await page.getByLabel('Duration').selectOption('60');
    await page.getByLabel('Title').fill(title);
    await page.getByRole('button', { name: 'Confirm booking' }).click();

    await expect(page.getByText('Booking confirmed')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'My bookings' })).toBeVisible();

    let messageId = '';
    await expect
      .poll(
        async () => {
          const response = await request.get(`${MAILPIT_URL}/api/v1/search`, {
            params: { query: `to:${MEMBER.email} "${title}"` },
          });
          const body = await response.json();
          messageId = body.messages?.[0]?.ID ?? '';
          return messageId;
        },
        { timeout: 15_000 },
      )
      .not.toBe('');

    await page.goto(`${MAILPIT_URL}/view/${messageId}`);
    await expect(page.getByText('Booking confirmed: Hot Desk A').first()).toBeVisible();
  });

  test('an admin can open an invoice', async ({ page }) => {
    await signIn(page, ADMIN.email);

    await page
      .getByRole('navigation', { name: 'Main' })
      .getByRole('link', { name: 'Invoices' })
      .click();
    await expect(page.getByRole('heading', { name: 'Invoices' })).toBeVisible();

    await page.getByRole('link', { name: 'HPW-202610' }).click();
    await expect(page.getByRole('heading', { name: 'Invoice HPW-202610' })).toBeVisible();
    await expect(page.getByRole('rowheader', { name: 'Total', exact: true })).toBeVisible();
    await expect(page.getByText('Switchboard platform subscription')).toBeVisible();
  });
});
