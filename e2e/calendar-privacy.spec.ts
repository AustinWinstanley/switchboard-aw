import { expect, test, type APIRequestContext } from '@playwright/test';
import { ADMIN, MEMBER, PASSWORD, freeDate, signIn } from './helpers';

const RESOURCE = 'Hot Desk B';

async function book(request: APIRequestContext, email: string, title: string, start: string) {
  const login = await request.post('/api/auth/login', { data: { email, password: PASSWORD } });
  const headers = { authorization: `Bearer ${(await login.json()).token}` };
  const resources = await (await request.get('/api/resources', { headers })).json();
  const { id } = resources.find((resource: { name: string }) => resource.name === RESOURCE);
  const response = await request.post('/api/bookings', {
    headers,
    data: {
      resourceId: id,
      startTime: start,
      endTime: new Date(Date.parse(start) + 60 * 60 * 1000).toISOString(),
      attendeeCount: 1,
      title,
    },
  });
  expect(response.status()).toBe(201);
  return id as string;
}

test('a member sees another person’s booking only as booked, and can open their own', async ({
  page,
  request,
}) => {
  const date = freeDate();
  const theirs = `Private ${Date.now()}`;
  const mine = `Mine ${Date.now()}`;
  const resourceId = await book(request, ADMIN.email, theirs, `${date}T16:00:00.000Z`);
  await book(request, MEMBER.email, mine, `${date}T18:00:00.000Z`);

  await signIn(page, MEMBER.email);
  await page.goto(`/resources/${resourceId}/calendar?week=${date}`);

  await expect(page.getByRole('button', { name: mine })).toBeVisible();
  await expect(page.getByText('Booked', { exact: true }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Booked' })).toHaveCount(0);
  await expect(page.getByText(theirs)).toHaveCount(0);
  await expect(page.getByText(ADMIN.name)).toHaveCount(0);

  await page.getByRole('button', { name: mine }).click();
  await expect(page.getByRole('dialog')).toContainText(MEMBER.name);
});
