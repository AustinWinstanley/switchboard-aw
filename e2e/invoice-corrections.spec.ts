import { expect, test, type Page } from '@playwright/test';
import { ADMIN, signIn } from './helpers';

const ORIGINAL = { subtotal: 19894.25, tax: 1765.61, total: 21659.86 };
const CORRECTED = { subtotal: 19894.26, tax: 1765.62, total: 21659.88 };

/**
 * Seeded invoices are right, so a correction is added to HPW-202609 in the API's responses.
 * `invoiceChanged` is false for an invoice that was already paid when the mistake was found.
 */
async function addCorrection(page: Page, invoiceChanged: boolean): Promise<void> {
  const correct = (invoice: { number: string }) =>
    invoice.number !== 'HPW-202609'
      ? invoice
      : {
          ...invoice,
          ...(invoiceChanged ? CORRECTED : ORIGINAL),
          correction: {
            number: 'HPW-202609-C1',
            invoiceChanged,
            original: ORIGINAL,
            corrected: CORRECTED,
            difference: { subtotal: 0.01, tax: 0.01, total: 0.02 },
            reason: 'The figures were rounded separately.',
            createdAt: '2026-12-30T15:00:00.000Z',
          },
        };
  await page.route(/\/api\/invoices(\/[^/]+)?$/, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({
      response,
      json: Array.isArray(body) ? body.map(correct) : correct(body),
    });
  });
}

async function openInvoices(page: Page): Promise<void> {
  await signIn(page, ADMIN.email);
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Invoices' })
    .click();
}

test.describe('invoice corrections', () => {
  test('a paid invoice is shown as issued, with the corrected figures beside it', async ({
    page,
  }) => {
    await addCorrection(page, false);
    await openInvoices(page);

    const row = page.getByRole('row').filter({ hasText: 'HPW-202609' });
    await expect(row).toContainText('$21,659.86');
    await expect(row).toContainText('Corrected: $19,894.26');
    await expect(row).toContainText('Corrected: $1,765.62');
    await expect(row).toContainText('Corrected: $21,659.88');

    await row.getByRole('link', { name: 'HPW-202609' }).click();
    await expect(page.getByRole('row', { name: 'Total $21,659.86', exact: true })).toBeVisible();
    await expect(page.getByRole('row', { name: 'Corrected total $21,659.88' })).toBeVisible();

    const correction = page.getByRole('region', { name: 'Correction HPW-202609-C1' });
    await expect(correction).toContainText('already paid');
    await expect(correction).toContainText('This correction does not charge or refund anything');
    await expect(
      correction.getByRole('row', { name: 'Total $21,659.86 $21,659.88 +$0.02' }),
    ).toBeVisible();
  });

  test('an invoice that was corrected itself shows its previous figures', async ({ page }) => {
    await addCorrection(page, true);
    await openInvoices(page);

    const row = page.getByRole('row').filter({ hasText: 'HPW-202609' });
    await expect(row).toContainText('$21,659.88');
    await expect(row).not.toContainText('Corrected:');

    await row.getByRole('link', { name: 'HPW-202609' }).click();
    await expect(page.getByRole('row', { name: 'Total $21,659.88', exact: true })).toBeVisible();
    await expect(page.getByRole('row', { name: 'Corrected total' })).toHaveCount(0);

    const correction = page.getByRole('region', { name: 'Correction HPW-202609-C1' });
    await expect(correction).toContainText('now shows the corrected figures');
    await expect(correction).toContainText('$21,659.86');
  });

  test('an invoice that was right has no correction', async ({ page }) => {
    await openInvoices(page);
    await expect(page.getByRole('row').filter({ hasText: 'HPW-202610' })).not.toContainText(
      'Corrected',
    );

    await page.getByRole('link', { name: 'HPW-202610' }).click();
    await expect(page.getByRole('heading', { name: 'Invoice HPW-202610' })).toBeVisible();
    await expect(page.getByRole('region', { name: /^Correction/ })).toHaveCount(0);
  });
});
