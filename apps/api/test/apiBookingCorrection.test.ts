import { readFileSync } from 'node:fs';
import type { Booking, Member, Prisma, Resource, Tenant } from '@prisma/client';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { disconnect, prisma } from '../src/db';
import { createMember, createResource, createTenant, resetDatabase } from './helpers';

const sql = readFileSync(
  new URL(
    '../prisma/migrations/20261230200000_correct_api_booking_times/migration.sql',
    import.meta.url,
  ),
  'utf8',
);

/** Runs the migration again. It is all one transaction, as it is when Prisma deploys it. */
async function migrate(): Promise<void> {
  await prisma.$transaction(async (tx) => {
    // The first deploy created this table; the migration expects to create it.
    await tx.$executeRawUnsafe('DROP TABLE booking_time_corrections');
    for (const statement of sql.split(/^-- Step.*$/m).slice(1)) {
      await tx.$executeRawUnsafe(statement);
    }
  });
}

describe('correcting past public API bookings', () => {
  let london: Tenant;
  let member: Member;
  let desk: Resource;

  beforeEach(async () => {
    await resetDatabase();
    london = await createTenant({ timezone: 'Europe/London' });
    member = await createMember(london, 'member');
    desk = await createResource(london, { name: 'Workbench' });
  });
  afterAll(disconnect);

  function stored(
    start: string,
    end: string,
    overrides: Partial<Prisma.BookingUncheckedCreateInput> = {},
  ): Promise<Booking> {
    return prisma.booking.create({
      data: {
        tenantId: london.id,
        resourceId: desk.id,
        memberId: member.id,
        startTime: new Date(`${start}:00Z`),
        endTime: new Date(`${end}:00Z`),
        creditCost: 4,
        source: 'api',
        ...overrides,
      },
    });
  }

  async function timesOf(booking: Booking): Promise<string[]> {
    const row = await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } });
    return [row.startTime, row.endTime].map((time) => time.toISOString().slice(0, 16));
  }

  it('moves a summer booking back to the local time that was asked for', async () => {
    const booking = await stored('2026-08-12T23:30', '2026-08-13T01:00');

    await migrate();

    expect(await timesOf(booking)).toEqual(['2026-08-12T22:30', '2026-08-13T00:00']);
  });

  it('keeps the original times, and only for bookings it moved', async () => {
    const summer = await stored('2026-08-12T23:30', '2026-08-13T01:00');
    await stored('2026-11-12T23:30', '2026-11-13T01:00');

    await migrate();

    const records = await prisma.bookingTimeCorrection.findMany();
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      bookingId: summer.id,
      originalStartTime: summer.startTime,
      originalEndTime: summer.endTime,
    });
  });

  it('changes nothing about the booking except its times and the marker', async () => {
    const before = await stored('2026-08-12T10:00', '2026-08-12T11:00', { title: 'Lathe' });

    await migrate();

    const after = await prisma.booking.findUniqueOrThrow({ where: { id: before.id } });
    expect(after).toEqual({
      ...before,
      startTime: new Date('2026-08-12T09:00:00Z'),
      endTime: new Date('2026-08-12T10:00:00Z'),
      apiTimesUtc: true,
    });
  });

  it('leaves alone winter, web, admin and already correct bookings', async () => {
    const rows = await Promise.all([
      stored('2026-12-12T23:30', '2026-12-13T01:00'),
      stored('2026-08-12T10:00', '2026-08-12T11:00', { source: 'web' }),
      stored('2026-08-12T12:00', '2026-08-12T13:00', { source: 'admin' }),
      stored('2026-08-12T14:00', '2026-08-12T15:00', { apiTimesUtc: true }),
    ]);
    const before = await Promise.all(rows.map(timesOf));

    await migrate();

    expect(await Promise.all(rows.map(timesOf))).toEqual(before);
    expect(await prisma.bookingTimeCorrection.count()).toBe(0);
  });

  it('does not move a booking twice', async () => {
    const booking = await stored('2026-08-12T10:00', '2026-08-12T11:00');

    await migrate();
    await migrate();

    expect(await timesOf(booking)).toEqual(['2026-08-12T09:00', '2026-08-12T10:00']);
  });

  it('uses each workspace’s own timezone', async () => {
    const other = async (timezone: string) => {
      const tenant = await createTenant({ timezone });
      const owner = await createMember(tenant, 'member');
      const room = await createResource(tenant);
      return stored('2026-08-12T10:00', '2026-08-12T11:00', {
        tenantId: tenant.id,
        memberId: owner.id,
        resourceId: room.id,
      });
    };
    const newYork = await other('America/New_York');
    const sydney = await other('Australia/Sydney');

    await migrate();

    expect(await timesOf(newYork)).toEqual(['2026-08-12T14:00', '2026-08-12T15:00']);
    expect(await timesOf(sydney)).toEqual(['2026-08-12T00:00', '2026-08-12T01:00']);
  });

  it('reads a repeated hour as the first one and keeps the length, as the API does', async () => {
    const ambiguous = await stored('2026-10-25T01:30', '2026-10-25T03:00');

    await migrate();

    expect(await timesOf(ambiguous)).toEqual(['2026-10-25T00:30', '2026-10-25T02:00']);
  });

  it('moves neighbouring bookings together', async () => {
    const newYork = await createTenant({ timezone: 'America/New_York' });
    const owner = await createMember(newYork, 'member');
    const room = await createResource(newYork);
    const place = { tenantId: newYork.id, memberId: owner.id, resourceId: room.id };
    // Each one lands where another used to be, which the overlap constraint covers.
    const rows = await Promise.all([
      stored('2026-12-02T05:00', '2026-12-02T10:00', place),
      stored('2026-12-02T10:00', '2026-12-02T15:00', place),
      stored('2026-12-02T15:00', '2026-12-02T20:00', place),
    ]);

    await migrate();

    expect(await Promise.all(rows.map(timesOf))).toEqual([
      ['2026-12-02T10:00', '2026-12-02T15:00'],
      ['2026-12-02T15:00', '2026-12-02T20:00'],
      ['2026-12-02T20:00', '2026-12-03T01:00'],
    ]);
    await expect(stored('2026-12-02T12:00', '2026-12-02T13:00', place)).rejects.toThrow(
      /bookings_no_confirmed_overlap/,
    );
  });

  it('allows an overlap before the constraint’s cutoff, because it is history', async () => {
    const api = await stored('2026-09-10T11:00', '2026-09-10T12:00');
    await stored('2026-09-10T10:00', '2026-09-10T11:00', { source: 'web' });

    await migrate();

    expect(await timesOf(api)).toEqual(['2026-09-10T10:00', '2026-09-10T11:00']);
  });

  it('stops, changing nothing, if a move would break the overlap constraint', async () => {
    const api = await stored('2027-07-10T11:00', '2027-07-10T12:00');
    const web = await stored('2027-07-10T10:00', '2027-07-10T11:00', { source: 'web' });

    await expect(migrate()).rejects.toThrow(
      new RegExp(`1 pair\\(s\\) of confirmed bookings would overlap.*${api.id} and ${web.id}`, 's'),
    );

    expect(await timesOf(api)).toEqual(['2027-07-10T11:00', '2027-07-10T12:00']);
  });

  it('stops, changing nothing, if a move would change what an issued invoice covers', async () => {
    const booking = await stored('2026-08-31T23:30', '2026-09-01T00:30');
    await prisma.invoice.create({
      data: {
        tenantId: london.id,
        number: 'TST-202608',
        periodStart: new Date('2026-08-01'),
        periodEnd: new Date('2026-08-31'),
        currency: 'GBP',
        subtotal: 0,
        tax: 0,
        total: 0,
        taxRate: 0,
        taxLabel: 'VAT',
      },
    });

    await expect(migrate()).rejects.toThrow(
      new RegExp(`1 booking\\(s\\) would move to another month.*${booking.id}`, 's'),
    );
    expect(await timesOf(booking)).toEqual(['2026-08-31T23:30', '2026-09-01T00:30']);
  });
});
