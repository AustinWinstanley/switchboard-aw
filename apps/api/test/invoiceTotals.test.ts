import { describe, expect, it } from 'vitest';
import { calculateInvoiceTotals } from '../src/lib/invoiceTotals';

const cents = (amount: number) => Math.round(amount * 100);

describe('calculateInvoiceTotals', () => {
  it.each([
    { quantity: 1, unitPrice: 1.005, amount: 1.01, why: '1.005 * 100 is 100.49999999999999' },
    { quantity: 1.5, unitPrice: 0.29, amount: 0.44, why: '1.5 * 0.29 is 0.43499999999999994' },
    { quantity: 39.5, unitPrice: 58.15, amount: 2296.93, why: 'the exact product is 2296.925' },
    { quantity: 1, unitPrice: 0.004, amount: 0, why: 'below half a cent' },
    { quantity: 3, unitPrice: 37.35, amount: 112.05, why: 'already whole cents' },
  ])(
    'rounds $quantity x $unitPrice half up to $amount ($why)',
    ({ quantity, unitPrice, amount }) => {
      const result = calculateInvoiceTotals([{ quantity, unitPrice }], 0);
      expect(result.lineAmounts).toEqual([amount]);
      expect(result.subtotal).toBe(amount);
    },
  );

  it('adds up the rounded lines, not the raw products', () => {
    // Raw products are 0.125 each: they total 0.25, but the invoice prints 0.13 twice.
    const line = { quantity: 0.5, unitPrice: 0.25 };
    expect(calculateInvoiceTotals([line, line], 0)).toEqual({
      lineAmounts: [0.13, 0.13],
      subtotal: 0.26,
      tax: 0,
      total: 0.26,
    });
  });

  it('taxes the rounded subtotal and rounds half a cent up', () => {
    // 1.50 x 0.15 = 0.225
    expect(calculateInvoiceTotals([{ quantity: 1, unitPrice: 1.5 }], 0.15)).toMatchObject({
      subtotal: 1.5,
      tax: 0.23,
      total: 1.73,
    });
  });

  it('does not leak floating point noise into the sums', () => {
    const result = calculateInvoiceTotals(
      [
        { quantity: 1, unitPrice: 0.1 },
        { quantity: 1, unitPrice: 0.2 },
      ],
      0,
    );
    expect(result.subtotal).toBe(0.3);
    expect(result.total).toBe(0.3);
  });

  it('returns zeros for an invoice with no lines', () => {
    expect(calculateInvoiceTotals([], 0.2)).toEqual({
      lineAmounts: [],
      subtotal: 0,
      tax: 0,
      total: 0,
    });
  });

  it('matches exact integer arithmetic for many generated invoices', () => {
    // Fixed-seed generator, so a failure is always reproducible.
    let state = 105;
    const nextInt = (max: number) => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return Math.floor((state / 2 ** 32) * max);
    };

    for (let run = 0; run < 5000; run += 1) {
      const lines = Array.from({ length: nextInt(12) }, () => ({
        halfHours: 1 + nextInt(800),
        rateCents: 1 + nextInt(30000),
      }));
      const taxPerHundredThousand = nextInt(30001);

      const lineCents = lines.map((l) => Math.floor((l.halfHours * l.rateCents + 1) / 2));
      const subtotalCents = lineCents.reduce((sum, value) => sum + value, 0);
      const taxCents = Math.floor((subtotalCents * taxPerHundredThousand + 50000) / 100000);

      const result = calculateInvoiceTotals(
        lines.map((l) => ({ quantity: l.halfHours / 2, unitPrice: l.rateCents / 100 })),
        taxPerHundredThousand / 100000,
      );

      const context = `run ${run}: ${JSON.stringify({ lines, taxPerHundredThousand })}`;
      expect(result, context).toEqual({
        lineAmounts: lineCents.map((value) => value / 100),
        subtotal: subtotalCents / 100,
        tax: taxCents / 100,
        total: (subtotalCents + taxCents) / 100,
      });
      expect(cents(result.subtotal) + cents(result.tax), context).toBe(cents(result.total));
    }
  });
});
