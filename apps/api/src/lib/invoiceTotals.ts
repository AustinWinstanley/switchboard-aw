import { Prisma } from '@prisma/client';

export interface BillableLine {
  quantity: number;
  unitPrice: number;
}

export interface InvoiceTotals {
  /** Amount of each line, in the order the lines were given. */
  lineAmounts: number[];
  subtotal: number;
  tax: number;
  total: number;
}

/** Rounds to whole cents, with half a cent going up. */
function roundToCents(amount: Prisma.Decimal): Prisma.Decimal {
  return amount.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

/**
 * Works out the money on an invoice so that the printed figures always add up:
 * each line is rounded first, and everything after that builds on rounded amounts.
 *
 * Uses decimal arithmetic because binary floats lose half cents (1.5 x 0.29 is
 * 0.43499999999999994, which would round down to 0.43 instead of up to 0.44).
 */
export function calculateInvoiceTotals(lines: BillableLine[], taxRate: number): InvoiceTotals {
  const lineAmounts = lines.map((line) =>
    roundToCents(new Prisma.Decimal(line.quantity).times(line.unitPrice)),
  );
  const subtotal = lineAmounts.reduce((sum, amount) => sum.plus(amount), new Prisma.Decimal(0));
  const tax = roundToCents(subtotal.times(taxRate));

  return {
    lineAmounts: lineAmounts.map((amount) => amount.toNumber()),
    subtotal: subtotal.toNumber(),
    tax: tax.toNumber(),
    total: subtotal.plus(tax).toNumber(),
  };
}
