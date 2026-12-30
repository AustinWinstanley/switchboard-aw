import { expect, test, type APIRequestContext } from '@playwright/test';
import { ADMIN, PASSWORD, freeDate, signIn } from './helpers';

const NEW_YORK_10AM = 'T15:00:00.000Z';
const NEW_YORK_11AM = 'T16:00:00.000Z';

/** A new member with one future booking, so the seeded members stay as they are. */
async function addMemberWithBooking(request: APIRequestContext) {
  const login = await request.post('/api/auth/login', {
    data: { email: ADMIN.email, password: PASSWORD },
  });
  const headers = { authorization: `Bearer ${(await login.json()).token}` };
  const unique = Date.now().toString(36);
  const name = `Leaving ${unique}`;
  const email = `leaving-${unique}@example.com`;

  const created = await request.post('/api/members', {
    headers,
    data: { name, email, password: PASSWORD, initialCredits: 500 },
  });
  expect(created.status()).toBe(201);
  const { id } = await created.json();

  const resources = await (await request.get('/api/resources', { headers })).json();
  const atrium = resources.find((resource: { name: string }) => resource.name === 'Atrium');
  const date = freeDate();
  const booking = await request.post('/api/bookings', {
    headers,
    data: {
      resourceId: atrium.id,
      memberId: id,
      startTime: `${date}${NEW_YORK_10AM}`,
      endTime: `${date}${NEW_YORK_11AM}`,
      title: `Goodbye ${unique}`,
    },
  });
  expect(booking.status()).toBe(201);
  return { id, name, email };
}

test.describe('deleting a member', () => {
  test('an admin deletes a member after confirming', async ({ page, request }) => {
    const member = await addMemberWithBooking(request);
    await signIn(page, ADMIN.email);
    await page.goto('/members');
    const search = page.getByRole('searchbox', { name: 'Search members' });
    await search.fill(member.email);
    await page.getByRole('button', { name: member.name }).click();

    const drawer = page.getByRole('dialog', { name: member.name, exact: true });
    const confirm = page.getByRole('dialog', { name: `Delete ${member.name}?` });
    await drawer.getByRole('button', { name: 'Delete member' }).click();
    await expect(confirm).toContainText('cannot be undone');

    // Backing out changes nothing and keeps the drawer open.
    await confirm.getByRole('button', { name: 'Cancel' }).click();
    await expect(confirm).toBeHidden();
    await expect(drawer).toBeVisible();

    await drawer.getByRole('button', { name: 'Delete member' }).click();
    await confirm.getByRole('button', { name: 'Delete member' }).click();
    await expect(page.getByText('Member deleted', { exact: true })).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByText(`No members match “${member.email}”`)).toBeVisible();

    // Their booking stays in the list without their name, and pickers no longer offer them.
    await page.goto(`/admin/bookings?memberId=${member.id}`);
    const row = page.getByRole('table').locator('tbody tr');
    await expect(row).toHaveCount(1);
    await expect(row).toContainText('Deleted member');
    await expect(row).toContainText('Cancelled');
    await expect(page.getByText(member.name)).toHaveCount(0);
    await page.goto('/bookings/new');
    await page.getByRole('combobox', { name: 'Book for member' }).fill('Deleted member');
    await expect(page.getByText('No members match')).toBeVisible();
  });

  test('is not offered for owners or for yourself when signed in as an admin', async ({ page }) => {
    await signIn(page, ADMIN.email);
    await page.goto('/members');
    const search = page.getByRole('searchbox', { name: 'Search members' });
    for (const email of ['owner@harborpine.example.com', ADMIN.email]) {
      await search.fill(email);
      await expect(page.getByText('Showing 1–1 of 1')).toBeVisible();
      await page.getByRole('table').locator('tbody button').click();
      await expect(page.getByRole('dialog').getByText('Credit ledger')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Delete member' })).toHaveCount(0);
      await page.getByRole('button', { name: 'Close' }).click();
    }
  });
});
