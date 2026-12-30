import { readFileSync } from 'node:fs';
import { Prisma, type Member, type Resource, type Tenant } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/db';
import {
  authHeader,
  createMember,
  createResource,
  createTenant,
  createTestApp,
  creditTotals,
  nyTime,
  resetDatabase,
} from './helpers';

describe('database constraints', () => {
  let app: FastifyInstance;
  let tenant: Tenant;
  let member: Member;
  let room: Resource;

  beforeAll(async () => {
    app = await createTestApp();
  });
  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await resetDatabase();
    tenant = await createTenant();
    member = await createMember(tenant, 'member', { creditBalance: 10 });
    room = await createResource(tenant, { name: 'Boardroom', hourlyCreditCost: 4 });
  });

  /** Writes a booking straight to the database, past every check in the application. */
  function insert(
    start: string,
    end: string,
    overrides: Partial<Prisma.BookingUncheckedCreateInput> = {},
    client: Prisma.TransactionClient = prisma,
  ) {
    return client.booking.create({
      data: {
        tenantId: tenant.id,
        resourceId: room.id,
        memberId: member.id,
        startTime: new Date(start),
        endTime: new Date(end),
        creditCost: 0,
        ...overrides,
      },
    });
  }

  const OVERLAP = /bookings_no_confirmed_overlap/;

  it('refuses overlapping confirmed bookings on a resource', async () => {
    await insert('2026-11-02T10:00:00Z', '2026-11-02T12:00:00Z');

    await expect(insert('2026-11-02T11:00:00Z', '2026-11-02T13:00:00Z')).rejects.toThrow(OVERLAP);
  });

  it('allows back-to-back bookings, other resources and cancelled bookings', async () => {
    const other = await createResource(tenant);
    await insert('2026-11-02T10:00:00Z', '2026-11-02T12:00:00Z');

    await insert('2026-11-02T12:00:00Z', '2026-11-02T13:00:00Z');
    await insert('2026-11-02T10:00:00Z', '2026-11-02T12:00:00Z', { resourceId: other.id });
    await insert('2026-11-02T10:00:00Z', '2026-11-02T12:00:00Z', { status: 'cancelled' });

    expect(await prisma.booking.count()).toBe(4);
  });

  it('refuses to confirm a cancelled booking again once its slot is taken', async () => {
    const cancelled = await insert('2026-11-02T10:00:00Z', '2026-11-02T12:00:00Z', {
      status: 'cancelled',
    });
    await insert('2026-11-02T10:00:00Z', '2026-11-02T12:00:00Z');

    await expect(
      prisma.booking.update({ where: { id: cancelled.id }, data: { status: 'confirmed' } }),
    ).rejects.toThrow(OVERLAP);
  });

  it('covers bookings from 1 November 2026 and leaves earlier ones alone', async () => {
    await insert('2026-10-31T22:00:00Z', '2026-10-31T23:30:00Z');
    await insert('2026-10-31T23:00:00Z', '2026-11-01T00:00:00Z');

    await insert('2026-11-01T00:00:00Z', '2026-11-01T01:00:00Z');
    await expect(insert('2026-11-01T00:00:00Z', '2026-11-01T01:00:00Z')).rejects.toThrow(OVERLAP);
  });

  it('refuses a negative credit balance', async () => {
    await expect(
      prisma.member.update({ where: { id: member.id }, data: { creditBalance: -1 } }),
    ).rejects.toThrow(/members_credit_balance_not_negative/);
  });

  it('answers 409 when only the constraint catches the clash', async () => {
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    let inserted = () => {};
    const ready = new Promise<void>((resolve) => (inserted = resolve));

    // A writer that ignores the resource lock. The request cannot see its uncommitted booking.
    const rogue = prisma.$transaction(async (tx) => {
      await insert(nyTime(3, 10), nyTime(3, 11), {}, tx);
      inserted();
      await held;
    });
    await ready;

    const pending = request(app.server)
      .post('/api/bookings')
      .set(authHeader(member))
      .send({ resourceId: room.id, startTime: nyTime(3, 10), endTime: nyTime(3, 11) })
      .then((response) => response);
    await expect.poll(blockedInserts, { timeout: 5000 }).toBe(1);
    release();
    await rogue;
    const response = await pending;

    expect(response.status).toBe(409);
    expect(response.body.error).toEqual({
      code: 'BOOKING_CONFLICT',
      message: 'Boardroom is already booked for some or all of that time',
    });
    expect(await creditTotals(member.id)).toEqual({ balance: 10, ledger: 10 });
  });

  async function blockedInserts(): Promise<number> {
    const [row] = await prisma.$queryRaw<Array<{ count: number }>>`
      SELECT count(*)::int AS count FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE 'INSERT%bookings%'`;
    return row?.count ?? 0;
  }

  describe('the migration', () => {
    const sql = readFileSync(
      new URL(
        '../prisma/migrations/20261230170000_booking_safety_constraints/migration.sql',
        import.meta.url,
      ),
      'utf8',
    );

    class RollBack extends Error {}

    /** Runs the migration against existing rows inside a transaction that is always undone. */
    async function migrateWith(prepare: (tx: Prisma.TransactionClient) => Promise<unknown>) {
      await prisma
        .$transaction(async (tx) => {
          await tx.$executeRawUnsafe(
            'ALTER TABLE bookings DROP CONSTRAINT bookings_no_confirmed_overlap',
          );
          await tx.$executeRawUnsafe(
            'ALTER TABLE members DROP CONSTRAINT members_credit_balance_not_negative',
          );
          await prepare(tx);
          for (const statement of sql.split(/^-- Step.*$/m).slice(1)) {
            await tx.$executeRawUnsafe(statement);
          }
          throw new RollBack();
        })
        .catch((err: unknown) => {
          if (!(err instanceof RollBack)) throw err;
        });
    }

    it('applies to valid data, including overlaps before the cutoff', async () => {
      await migrateWith(async (tx) => {
        await insert('2026-09-10T10:00:00Z', '2026-09-10T12:00:00Z', {}, tx);
        await insert('2026-09-10T11:00:00Z', '2026-09-10T13:00:00Z', {}, tx);
      });
    });

    it('stops and names the bookings that overlap', async () => {
      await expect(
        migrateWith(async (tx) => {
          await insert('2026-11-02T10:00:00Z', '2026-11-02T12:00:00Z', { id: 'first' }, tx);
          await insert('2026-11-02T11:00:00Z', '2026-11-02T13:00:00Z', { id: 'second' }, tx);
        }),
      ).rejects.toThrow(/1 pair\(s\) of confirmed bookings overlap.*first and second/s);
    });

    it('stops and names the members with a negative balance', async () => {
      await expect(
        migrateWith((tx) =>
          tx.member.update({ where: { id: member.id }, data: { creditBalance: -28 } }),
        ),
      ).rejects.toThrow(
        new RegExp(`1 member\\(s\\) have a negative credit balance.*${member.id}`, 's'),
      );
    });
  });
});
