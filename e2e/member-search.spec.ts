import { expect, test } from '@playwright/test';
import { ADMIN, MEMBER, signIn } from './helpers';

test.describe('member search', () => {
  test('searches, sorts and pages the members list on the server', async ({ page }) => {
    await signIn(page, ADMIN.email);
    await page.goto('/members');
    const rows = page.getByRole('table').locator('tbody tr');
    const names = rows.locator('td:first-child');
    const search = page.getByRole('searchbox', { name: 'Search members' });

    // The seed has 23 members in this workspace.
    await expect(page.getByText(/^Showing 1–20 of \d+$/)).toBeVisible();
    await expect(rows).toHaveCount(20);
    const firstName = await names.first().innerText();

    // Sorting covers every page: the last name overall comes first.
    await page.getByRole('button', { name: 'Next' }).click();
    await expect(page.getByText(/^Showing 21–/)).toBeVisible();
    const lastName = await names.last().innerText();
    await page.getByRole('columnheader', { name: 'Name' }).getByRole('button').click();
    await expect(names.first()).toHaveText(lastName);
    await expect(page.getByText(/^Showing 1–20 of/)).toBeVisible();
    await page.getByRole('columnheader', { name: 'Name' }).getByRole('button').click();
    await expect(names.first()).toHaveText(firstName);

    // A new search starts from the first page.
    await page.getByRole('button', { name: 'Next' }).click();
    await expect(page.getByText(/^Showing 21–/)).toBeVisible();
    await search.fill(MEMBER.email.toUpperCase());
    await expect(page.getByText('Showing 1–1 of 1')).toBeVisible();
    await expect(names).toHaveText([MEMBER.name]);

    await search.fill('nobody at all');
    await expect(page.getByText('No members match “nobody at all”')).toBeVisible();

    // Clearing it does not go back to the page left before the search.
    await search.fill('');
    await expect(page.getByText(/^Showing 1–20 of/)).toBeVisible();
    await page.getByLabel('Per page').selectOption('50');
    await expect(page.getByText(/^Showing 1–(\d+) of \1$/)).toBeVisible();
  });

  test('a slow earlier search never replaces a newer one', async ({ page }) => {
    await signIn(page, ADMIN.email);
    await page.goto('/admin/bookings');
    let releaseSlow = () => {};
    const slow = new Promise<void>((resolve) => (releaseSlow = resolve));
    await page.route(/\/api\/members\?.*search=mar(&|$)/, async (route) => {
      await slow;
      await route.continue();
    });

    const picker = page.getByRole('combobox', { name: 'Member', exact: true });
    const options = page.getByRole('listbox').getByRole('option');
    await picker.click();
    await expect(options.nth(1)).toBeVisible();

    const slowRequest = page.waitForRequest(/search=mar(&|$)/);
    await picker.fill('mar');
    await slowRequest;
    // The earlier results stay on screen while the new ones load.
    await expect(options.first()).toBeVisible();
    await expect(page.getByText('Searching…')).toBeVisible();

    await picker.fill('lindq');
    await expect(options).toHaveCount(1);
    await expect(options).toContainText(MEMBER.name);

    const slowResponse = page.waitForResponse(/search=mar(&|$)/);
    releaseSlow();
    await (await slowResponse).finished();
    await expect(options).toHaveCount(1);
    await expect(options).toContainText(MEMBER.name);
  });
});
