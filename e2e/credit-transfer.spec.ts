import { expect, test, type Page } from '@playwright/test';
import { ADMIN, MEMBER, signIn } from './helpers';

async function openCredits(page: Page) {
  await page.goto('/settings');
  return page.getByRole('region', { name: 'Credits', exact: true });
}

async function balance(page: Page): Promise<number> {
  const text = await page
    .getByRole('banner')
    .getByText(/^\d+ credits?$/)
    .innerText();
  return Number.parseInt(text, 10);
}

test('a member can send credits, and both people see it', async ({ page, browser }) => {
  const note = `Transfer ${Date.now()}`;
  await signIn(page, MEMBER.email);
  const credits = await openCredits(page);
  const before = await balance(page);

  await credits.getByRole('button', { name: 'Send credits' }).click();
  const dialog = page.getByRole('dialog', { name: 'Send credits' });

  // Problems with the form are caught before the review step.
  await dialog.getByLabel('Recipient’s email').fill(MEMBER.email.toUpperCase());
  await dialog.getByLabel('Amount').fill(String(before + 1));
  await dialog.getByRole('button', { name: 'Review' }).click();
  await expect(dialog.getByText('You cannot send credits to yourself')).toBeVisible();
  await expect(dialog.getByText(`You only have ${before} credits`)).toBeVisible();

  await dialog.getByLabel('Recipient’s email').fill('nobody@example.com');
  await dialog.getByLabel('Amount').fill('1');
  await dialog.getByLabel('Note').fill(note);
  await dialog.getByRole('button', { name: 'Review' }).click();
  await dialog.getByRole('button', { name: 'Send 1 credit' }).click();
  await expect(dialog.getByRole('alert')).toContainText('No active member of this workspace');
  // The dialog still answers the keyboard after a failure.
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: 'Back' })).toBeFocused();

  await dialog.getByRole('button', { name: 'Back' }).click();
  await dialog.getByLabel('Recipient’s email').fill(ADMIN.email);
  await dialog.getByRole('button', { name: 'Review' }).click();
  await expect(dialog.getByRole('alert')).toBeHidden();
  await expect(dialog.getByText(ADMIN.email)).toBeVisible();
  // A double click must not send the credits twice.
  let requests = 0;
  page.on('request', (request) => {
    if (request.url().endsWith('/api/credits/transfer')) requests += 1;
  });
  await dialog.getByRole('button', { name: 'Send 1 credit' }).dblclick();

  await expect(page.getByText(`Sent 1 credit to ${ADMIN.name}`)).toBeVisible();
  await expect(dialog).toBeHidden();
  expect(requests).toBe(1);
  await expect(page.getByRole('banner').getByText(`${before - 1} credits`)).toBeVisible();
  const sent = credits.getByRole('row').filter({ hasText: note });
  await expect(sent).toContainText(`To ${ADMIN.name}`);
  await expect(sent).toContainText('-1');

  const other = await browser.newPage();
  await signIn(other, ADMIN.email);
  const received = (await openCredits(other)).getByRole('row').filter({ hasText: note });
  await expect(received).toContainText(`From ${MEMBER.name}`);
  await expect(received).toContainText('+1');
  await other.close();
});
