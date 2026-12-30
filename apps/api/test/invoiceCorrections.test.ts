import { readFileSync } from 'node:fs';
import type { InvoiceStatus, Member, Tenant } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '../src/db';
import { authHeader, createMember, createTenant, createTestApp, resetDatabase } from './helpers';

const sql = readFileSync(
  new URL(
    '../prisma/migrations/20261230220000_correct_invoice_totals/migration.sql',
    import.meta.url,
  ),
  'utf8',
);

/** Runs the migration again. It is all one transaction, as it is when Prisma deploys it. */
async function migrate(): Promise<void> {
  await prisma.$transaction(async (tx) => {
    // The first deploy created this table; the migration expects to create it.
    await tx.$executeRawUnsafe('DROP TABLE invoice_corrections');
    for (const step of sql.split(/^-- Step.*$/m).slice(1)) {
      for (const statement of step.includes('$$') ? [step] : step.split(/;\s*$/m)) {
        if (statement.trim() !== '') await tx.$executeRawUnsafe(statement);
      }
    }
  });
}

interface Figures {
  subtotal: number;
  tax: number;
  total: number;
}

interface StoredInvoice extends Figures {
  number: string;
  lines: number[];
  taxRate: number;
}

// The three kinds of mistake found in real invoices.
const SUBTOTAL_ONLY = {
  invoice: {
    number: 'SUB',
    lines: [17000, 664.48],
    subtotal: 17664.47,
    tax: 1567.72,
    total: 19232.2,
    taxRate: 0.08875,
  },
  corrected: { subtotal: 17664.48, tax: 1567.72, total: 19232.2 },
  difference: { subtotal: 0.01, tax: 0, total: 0 },
};
const EVERYTHING = {
  invoice: {
    number: 'ALL',
    lines: [19000, 894.26],
    subtotal: 19894.25,
    tax: 1765.61,
    total: 21659.86,
    taxRate: 0.08875,
  },
  corrected: { subtotal: 19894.26, tax: 1765.62, total: 21659.88 },
  difference: { subtotal: 0.01, tax: 0.01, total: 0.02 },
};
const TOTAL_ONLY = {
  invoice: {
    number: 'TOT',
    lines: [14134.83],
    subtotal: 14134.83,
    tax: 2826.97,
    total: 16961.79,
    taxRate: 0.2,
  },
  corrected: { subtotal: 14134.83, tax: 2826.97, total: 16961.8 },
  difference: { subtotal: 0, tax: 0, total: 0.01 },
};
const WRONG = [SUBTOTAL_ONLY, EVERYTHING, TOTAL_ONLY];

const figuresOf = ({ subtotal, tax, total }: Figures): Figures => ({ subtotal, tax, total });

describe('invoice corrections', () => {
  let app: FastifyInstance;
  let tenant: Tenant;
  let admin: Member;
  let month = 0;

  beforeAll(async () => {
    app = await createTestApp();
  });
  afterAll(async () => {
    await app.close();
  });
  beforeEach(async () => {
    await resetDatabase();
    month = 0;
    // Differs from every invoice's own rate, so using the workspace's rate would show up.
    tenant = await createTenant({ taxRate: 0.5, platformFee: 80 });
    admin = await createMember(tenant, 'admin');
  });

  async function store(
    { lines, ...invoice }: StoredInvoice,
    status: InvoiceStatus,
    owner = tenant,
  ): Promise<string> {
    month += 1;
    const { id } = await prisma.invoice.create({
      data: {
        ...invoice,
        status,
        tenantId: owner.id,
        periodStart: new Date(Date.UTC(2025, month - 1, 1)),
        periodEnd: new Date(Date.UTC(2025, month, 0)),
        currency: 'USD',
        taxLabel: 'Tax',
        issuedAt: status === 'draft' ? null : new Date(Date.UTC(2025, month, 2, 8)),
        paidAt: status === 'paid' ? new Date(Date.UTC(2025, month, 9, 8)) : null,
        lineItems: {
          create: lines.map((amount, sortOrder) => ({
            description: `Line ${sortOrder}`,
            quantity: 1,
            unitPrice: amount,
            amount,
            sortOrder,
          })),
        },
      },
    });
    return id;
  }

  /**
   * Every column of every invoice and line as Postgres prints them. `xmin` is the transaction that
   * last wrote the row, so even an update that sets the same values would show up.
   */
  async function storedRows(): Promise<unknown[]> {
    return Promise.all([
      prisma.$queryRaw`SELECT xmin::text AS written_by, i::text AS "row" FROM invoices i ORDER BY id`,
      prisma.$queryRaw`SELECT xmin::text AS written_by, l::text AS "row" FROM invoice_line_items l ORDER BY id`,
    ]);
  }

  describe('the migration', () => {
    it('leaves paid invoices and their lines byte for byte as they were', async () => {
      for (const { invoice } of WRONG) await store(invoice, 'paid');
      const before = await storedRows();

      await migrate();

      expect(await storedRows()).toEqual(before);
      expect(await prisma.invoiceCorrection.count()).toBe(WRONG.length);
    });

    it.each(WRONG)(
      'adds a correcting entry for paid invoice $invoice.number',
      async ({ invoice, corrected, difference }) => {
        const id = await store(invoice, 'paid');

        await migrate();

        expect(await prisma.invoiceCorrection.findMany()).toEqual([
          {
            id: expect.any(String),
            tenantId: tenant.id,
            invoiceId: id,
            invoiceNumber: invoice.number,
            number: `${invoice.number}-C1`,
            invoiceChanged: false,
            currency: 'USD',
            originalSubtotal: invoice.subtotal,
            originalTax: invoice.tax,
            originalTotal: invoice.total,
            correctedSubtotal: corrected.subtotal,
            correctedTax: corrected.tax,
            correctedTotal: corrected.total,
            subtotalDifference: difference.subtotal,
            taxDifference: difference.tax,
            totalDifference: difference.total,
            reason: expect.stringContaining('rounded'),
            createdAt: expect.any(Date),
          },
        ]);
      },
    );

    it.each(
      WRONG.flatMap((example) =>
        (['draft', 'issued'] as const).map((status) => ({ ...example, status })),
      ),
    )(
      'corrects $status invoice $invoice.number itself and records the old figures',
      async ({ invoice, corrected, difference, status }) => {
        const id = await store(invoice, status);
        const read = () =>
          prisma.invoice.findUniqueOrThrow({ where: { id }, include: { lineItems: true } });
        const before = await read();

        await migrate();

        expect(await read()).toEqual({ ...before, ...corrected });
        expect(await prisma.invoiceCorrection.findMany()).toEqual([
          expect.objectContaining({
            invoiceId: id,
            invoiceChanged: true,
            originalSubtotal: invoice.subtotal,
            originalTax: invoice.tax,
            originalTotal: invoice.total,
            totalDifference: difference.total,
          }),
        ]);
      },
    );

    it('records a negative difference when an invoice was too high', async () => {
      await store(
        { number: 'HIGH', lines: [10], subtotal: 10.01, tax: 2, total: 12.01, taxRate: 0.2 },
        'paid',
      );

      await migrate();

      expect(await prisma.invoiceCorrection.findFirst()).toMatchObject({
        subtotalDifference: -0.01,
        taxDifference: 0,
        totalDifference: -0.01,
      });
    });

    it('rounds half a cent of tax up, like new invoices', async () => {
      await store(
        { number: 'HALF', lines: [1.5], subtotal: 1.5, tax: 0.22, total: 1.72, taxRate: 0.15 },
        'issued',
      );

      await migrate();

      expect(await prisma.invoice.findFirst()).toMatchObject({ tax: 0.23, total: 1.73 });
    });

    it.each(['draft', 'issued', 'paid'] as const)(
      'does not touch %s invoices that add up, or that have no lines',
      async (status) => {
        await store(
          {
            number: 'RIGHT',
            lines: [0.1, 0.2],
            subtotal: 0.3,
            tax: 0.06,
            total: 0.36,
            taxRate: 0.2,
          },
          status,
        );
        await store(
          { number: 'EMPTY', lines: [], subtotal: 50, tax: 10, total: 60, taxRate: 0.2 },
          status,
        );
        const before = await storedRows();

        await migrate();

        expect(await storedRows()).toEqual(before);
        expect(await prisma.invoiceCorrection.count()).toBe(0);
      },
    );

    it('stops, changing nothing, if an invoice is wrong by more than rounding explains', async () => {
      await store(EVERYTHING.invoice, 'issued');
      await store(
        { number: 'ODD', lines: [100], subtotal: 90, tax: 18, total: 108, taxRate: 0.2 },
        'issued',
      );
      const before = await storedRows();

      await expect(migrate()).rejects.toThrow(/1 invoice\(s\).*more than rounding.*ODD/s);

      expect(await storedRows()).toEqual(before);
    });

    it('treats an invoice as paid if the payment commits while the migration waits', async () => {
      const id = await store(TOTAL_ONLY.invoice, 'issued');
      let migration: Promise<void> | undefined;

      await prisma.$transaction(async (tx) => {
        await tx.invoice.update({ where: { id }, data: { status: 'paid', paidAt: new Date() } });
        migration = migrate();
        await vi.waitFor(async () => {
          const [{ waiting }] = await prisma.$queryRaw<[{ waiting: bigint }]>`
            SELECT COUNT(*) AS waiting FROM pg_stat_activity
            WHERE datname = current_database() AND wait_event_type = 'Lock'`;
          expect(Number(waiting)).toBe(1);
        }, 3000);
      });
      await migration;

      expect(await prisma.invoice.findUnique({ where: { id } })).toMatchObject({
        status: 'paid',
        ...figuresOf(TOTAL_ONLY.invoice),
      });
      expect(await prisma.invoiceCorrection.findFirst()).toMatchObject({ invoiceChanged: false });
    });
  });

  describe('the API', () => {
    const get = (path: string, as = admin) =>
      request(app.server).get(`/api${path}`).set(authHeader(as));

    it('shows a paid invoice as issued, with its correction beside it', async () => {
      const { invoice, corrected, difference } = EVERYTHING;
      const id = await store(invoice, 'paid');
      await migrate();
      const expected = {
        ...figuresOf(invoice),
        correction: {
          number: 'ALL-C1',
          invoiceChanged: false,
          original: figuresOf(invoice),
          corrected,
          difference,
          reason: expect.any(String),
          createdAt: expect.any(String),
        },
      };

      expect((await get(`/invoices/${id}`)).body).toMatchObject(expected);
      expect((await get('/invoices')).body).toEqual([expect.objectContaining(expected)]);
    });

    it('still says the invoice was changed after it is paid', async () => {
      const { invoice, corrected } = TOTAL_ONLY;
      const id = await store(invoice, 'issued');
      await migrate();

      const paid = await request(app.server).post(`/api/invoices/${id}/pay`).set(authHeader(admin));

      expect(paid.status).toBe(200);
      expect(paid.body).toMatchObject({
        status: 'paid',
        ...corrected,
        correction: { invoiceChanged: true, original: figuresOf(invoice) },
      });
    });

    it('has no correction on an invoice that was right', async () => {
      const id = await store(
        { number: 'RIGHT', lines: [10], subtotal: 10, tax: 2, total: 12, taxRate: 0.2 },
        'paid',
      );
      await migrate();

      expect((await get(`/invoices/${id}`)).body.correction).toBeNull();
      expect((await get('/invoices')).body[0].correction).toBeNull();
    });

    it("does not show another workspace's corrections", async () => {
      const other = await createTenant({ invoicePrefix: 'OTH' });
      const id = await store(EVERYTHING.invoice, 'paid', other);
      await migrate();

      expect((await get(`/invoices/${id}`)).status).toBe(404);
      expect((await get('/invoices')).body).toEqual([]);
    });

    it('keeps the record of the old figures when an issued invoice is regenerated', async () => {
      const id = await store(TOTAL_ONLY.invoice, 'issued');
      await migrate();

      const response = await request(app.server)
        .post('/api/invoices/generate')
        .set(authHeader(admin))
        .send({ month: '2025-01' });

      expect(response.status).toBe(201);
      expect(response.body).toMatchObject({ total: 120, correction: null });
      expect(response.body.id).not.toBe(id);
      expect(await prisma.invoiceCorrection.findMany()).toEqual([
        expect.objectContaining({
          invoiceId: null,
          invoiceNumber: 'TOT',
          originalTotal: TOTAL_ONLY.invoice.total,
        }),
      ]);
    });
  });
});
