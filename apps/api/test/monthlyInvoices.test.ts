import type { Tenant } from '@prisma/client';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { disconnect, prisma } from '../src/db';
import { runMonthlyInvoices } from '../src/jobs/monthlyInvoices';
import { createTenant, resetDatabase } from './helpers';

const at = (iso: string) => new Date(iso);

describe('monthly invoice job', () => {
  beforeEach(resetDatabase);
  afterAll(disconnect);

  const workspace = (slug: string, overrides: Partial<Tenant> = {}) =>
    createTenant({
      slug,
      name: slug,
      invoicePrefix: slug.toUpperCase(),
      createdAt: at('2024-01-01T00:00:00Z'),
      ...overrides,
    });
  const invoiceNumbers = async () =>
    (await prisma.invoice.findMany({ orderBy: { number: 'asc' } })).map(({ number }) => number);
  const outcomes = async (reference: string) =>
    (await runMonthlyInvoices(at(reference))).map(
      ({ tenant, month, outcome }) => `${tenant} ${month} ${outcome}`,
    );

  it.each([
    {
      zone: 'America/New_York',
      why: 'behind UTC, and across a year boundary',
      month: '2024-12',
      stillOpen: '2025-01-01T04:59:59Z',
      ended: '2025-01-01T05:00:00Z',
    },
    {
      zone: 'Europe/London',
      why: 'an hour ahead of UTC in summer',
      month: '2025-07',
      stillOpen: '2025-07-31T22:59:59Z',
      ended: '2025-07-31T23:00:00Z',
    },
    {
      zone: 'Australia/Sydney',
      why: 'well ahead of UTC, and across a year boundary',
      month: '2024-12',
      stillOpen: '2024-12-31T12:59:59Z',
      ended: '2024-12-31T13:00:00Z',
    },
  ])('invoices $zone as soon as its month ends ($why)', async (example) => {
    await workspace('ws', { timezone: example.zone });
    const number = `WS-${example.month.replace('-', '')}`;

    await runMonthlyInvoices(at(example.stillOpen));
    expect(await invoiceNumbers()).toEqual([]);

    expect(await outcomes(example.ended)).toEqual([`ws ${example.month} generated`]);
    expect(await invoiceNumbers()).toEqual([number]);
  });

  it('changes nothing and sends no second email when it runs again', async () => {
    await workspace('ny');
    await runMonthlyInvoices(at('2025-01-01T05:00:00Z'));
    const invoices = () => prisma.invoice.findMany({ include: { lineItems: true } });
    const before = await invoices();
    await prisma.tenant.updateMany({ data: { platformFee: 500 } });

    expect(await outcomes('2025-01-01T06:00:00Z')).toEqual(['ny 2024-12 exists']);

    expect(await invoices()).toEqual(before);
    expect(await prisma.emailLog.count()).toBe(1);
  });

  it('creates one invoice and sends one email when several instances run together', async () => {
    await workspace('ny');

    const runs = await Promise.all(
      Array.from({ length: 5 }, () => runMonthlyInvoices(at('2025-01-01T05:00:00Z'))),
    );

    expect(
      runs
        .flat()
        .map(({ outcome }) => outcome)
        .sort(),
    ).toEqual(['exists', 'exists', 'exists', 'exists', 'generated']);
    expect(await invoiceNumbers()).toEqual(['NY-202412']);
    expect(await prisma.emailLog.count()).toBe(1);
  });

  it('gives way to an invoice that is saved while it is making its own', async () => {
    const tenant = await workspace('ny');
    let job: Promise<string[]> | undefined;

    const { id } = await prisma.$transaction(async (tx) => {
      const other = await tx.invoice.create({
        data: {
          tenantId: tenant.id,
          number: 'NY-202412',
          periodStart: at('2024-12-01T00:00:00Z'),
          periodEnd: at('2024-12-31T00:00:00Z'),
          currency: 'USD',
          subtotal: 1,
          tax: 0,
          total: 1,
          taxRate: 0,
          taxLabel: 'Tax',
        },
      });
      job = outcomes('2025-01-01T05:00:00Z');
      await vi.waitFor(async () => {
        const [{ waiting }] = await prisma.$queryRaw<[{ waiting: bigint }]>`
          SELECT COUNT(*) AS waiting FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event_type = 'Lock'`;
        expect(Number(waiting)).toBe(1);
      }, 3000);
      return other;
    });

    expect(await job).toEqual(['ny 2024-12 exists']);
    expect(await prisma.invoice.findMany()).toEqual([expect.objectContaining({ id, total: 1 })]);
    expect(await prisma.emailLog.count()).toBe(0);
  });

  it('carries on with the other workspaces when one fails', async () => {
    await workspace('a-broken', { timezone: 'Nowhere/Invalid' });
    // Invoice numbers are unique across workspaces, so the second of these two cannot be saved.
    await workspace('b-first', { invoicePrefix: 'SAME' });
    await workspace('c-clash', { invoicePrefix: 'SAME' });
    await workspace('d-last');

    const results = await runMonthlyInvoices(at('2025-01-01T05:00:00Z'));

    expect(results.map(({ tenant, outcome }) => `${tenant} ${outcome}`)).toEqual([
      'a-broken failed',
      'b-first generated',
      'c-clash failed',
      'd-last generated',
    ]);
  });

  it('catches up for three days, then reports the month as missed instead', async () => {
    await workspace('ny');

    expect(await outcomes('2025-01-04T05:00:01Z')).toEqual(['ny 2024-12 missed']);
    expect(await invoiceNumbers()).toEqual([]);
    expect(await prisma.emailLog.count()).toBe(0);

    expect(await outcomes('2025-01-04T05:00:00Z')).toEqual(['ny 2024-12 generated']);
  });

  it('does not invoice a workspace for a month before it existed', async () => {
    await workspace('new', { createdAt: at('2025-01-01T05:00:00Z') });
    await workspace('old', { createdAt: at('2025-01-01T04:59:59Z') });

    expect(await outcomes('2025-01-01T06:00:00Z')).toEqual(['old 2024-12 generated']);
  });
});
