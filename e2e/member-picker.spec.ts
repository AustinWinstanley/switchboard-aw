import { expect, test } from '@playwright/test';
import { ADMIN, MEMBER, signIn } from './helpers';

test.describe('member picker', () => {
  test('filters all bookings by a member found by email', async ({ page }) => {
    await signIn(page, ADMIN.email);
    await page.goto('/admin/bookings');

    const picker = page.getByRole('combobox', { name: 'Member', exact: true });
    await picker.fill(MEMBER.email.toUpperCase());
    await page.getByRole('option', { name: MEMBER.name }).click();

    await expect(picker).toHaveValue(MEMBER.name);
    await expect(page).toHaveURL(/memberId=/);
    const names = page.getByRole('table').locator('tbody td:nth-child(3)');
    await expect(names.first()).toHaveText(MEMBER.name);
    expect(new Set(await names.allTextContents())).toEqual(new Set([MEMBER.name]));

    // The name comes from the member in the URL, not from the list of options.
    await page.reload();
    await expect(picker).toHaveValue(MEMBER.name);

    await page.getByRole('button', { name: 'Clear filters' }).click();
    await expect(picker).toHaveValue('');
  });

  test('works with the keyboard and shows the chosen member’s balance', async ({ page }) => {
    await signIn(page, ADMIN.email);
    await page.goto('/bookings/new');
    await expect(page.getByText('Your balance')).toBeVisible();

    const picker = page.getByRole('combobox', { name: 'Book for member' });
    await picker.fill('lindq');
    await expect(page.getByRole('listbox').getByRole('option')).toHaveCount(1);
    await picker.press('ArrowDown');
    await picker.press('Enter');

    await expect(picker).toHaveValue(MEMBER.name);
    await expect(page.getByRole('listbox')).toBeHidden();
    await expect(page.getByText(`${MEMBER.name}'s balance`)).toBeVisible();

    // Leaving without choosing keeps the current member.
    await picker.fill('nobody at all');
    await expect(page.getByText('No members match')).toBeVisible();
    await picker.press('Escape');
    await expect(picker).toHaveValue(MEMBER.name);

    // Typing after the chosen name starts a new search.
    await picker.press('End');
    await picker.pressSequentially('lindq');
    await expect(page.getByRole('listbox').getByRole('option')).toHaveCount(1);
    await picker.press('Escape');

    // The first option goes back to booking for yourself.
    await picker.press('ArrowDown');
    await page.getByRole('option', { name: `Myself (${ADMIN.name})` }).click();
    await expect(page.getByText('Your balance')).toBeVisible();
  });
});
