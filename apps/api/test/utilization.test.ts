import type { Member, Prisma, Resource, Tenant } from '@prisma/client';
import type { UtilizationReport } from '@switchboard/shared';
import type { FastifyInstance } from 'fastify';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '../src/db';
import {
  authHeader,
  createMember,
  createResource,
  createTenant,
  createTestApp,
  resetDatabase,
} from './helpers';

// A week with no clock change, Monday to Sunday. New York is at UTC-4.
const WEEK = { from: '2026-09-14', to: '2026-09-20' };

describe('utilization report', () => {
  let app: FastifyInstance;
  let tenant: Tenant;
  let admin: Member;
  let member: Member;
  /** Open 8:00 to 18:00, so 70 hours a week. */
  let room: Resource;

  beforeAll(async () => {
    app = await createTestApp();
  });
  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await resetDatabase();
    tenant = await createTenant({ timezone: 'America/New_York' });
    admin = await createMember(tenant, 'admin');
    member = await createMember(tenant, 'member');
    room = await createResource(tenant, { name: 'Atrium', availableFrom: 8, availableUntil: 18 });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** Written directly, so it can be in the past and outside opening hours. */
  function book(
    start: string,
    end: string,
    overrides: Partial<Prisma.BookingUncheckedCreateInput> = {},
  ) {
    return prisma.booking.create({
      data: {
        tenantId: tenant.id,
        resourceId: room.id,
        memberId: member.id,
        startTime: new Date(start),
        endTime: new Date(end),
        creditCost: 4,
        ...overrides,
      },
    });
  }

  const get = (query: Record<string, string> = {}, as = admin) =>
    request(app.server).get('/api/admin/utilization').query(query).set(authHeader(as));

  async function report(query: Record<string, string> = WEEK, as = admin) {
    const response = await get(query, as);
    expect(response.status).toBe(200);
    return response.body as UtilizationReport;
  }

  /** The room's percentage in each week of the report. */
  async function percentages(query?: Record<string, string>): Promise<number[]> {
    const { resources } = await report(query);
    return resources.find(({ id }) => id === room.id)!.weeks.map(({ percent }) => percent);
  }

  describe('percentages', () => {
    it('is the share of the opening hours that is booked', async () => {
      await book('2026-09-14T12:00:00Z', '2026-09-14T16:00:00Z'); // Monday, 4 hours
      await book('2026-09-20T19:00:00Z', '2026-09-20T22:00:00Z'); // Sunday, 3 hours

      expect(await report()).toEqual({
        timezone: 'America/New_York',
        from: '2026-09-14',
        to: '2026-09-20',
        weekStarts: ['2026-09-14'],
        resources: [
          {
            id: room.id,
            name: 'Atrium',
            isActive: true,
            weeks: [{ openMinutes: 4200, bookedMinutes: 420, percent: 10 }],
          },
        ],
      });
    });

    it('is rounded to one decimal', async () => {
      await book('2026-09-14T12:00:00Z', '2026-09-14T13:00:00Z');
      expect(await percentages()).toEqual([1.4]); // 1 / 70 = 1.428...
    });

    it('is 0 for a resource without bookings', async () => {
      expect(await percentages()).toEqual([0]);
    });

    it('is 100 when every opening hour is booked', async () => {
      for (let day = 14; day <= 20; day += 1) {
        await book(`2026-09-${day}T12:00:00Z`, `2026-09-${day}T22:00:00Z`);
      }
      expect(await percentages()).toEqual([100]);
    });

    it('ignores cancelled bookings', async () => {
      await book('2026-09-14T12:00:00Z', '2026-09-14T19:00:00Z', { status: 'cancelled' });
      expect(await percentages()).toEqual([0]);
    });

    it('counts only the part of a booking inside opening hours', async () => {
      await book('2026-09-14T11:00:00Z', '2026-09-14T13:00:00Z'); // 7:00 to 9:00
      await book('2026-09-15T21:30:00Z', '2026-09-15T23:00:00Z'); // 17:30 to 19:00
      const { resources } = await report();
      expect(resources[0].weeks[0].bookedMinutes).toBe(90);
    });

    // Overlaps from before the database refused them (SW-104) are still stored.
    it('counts time once when bookings overlap', async () => {
      await book('2026-09-14T12:00:00Z', '2026-09-14T18:00:00Z');
      await book('2026-09-14T13:00:00Z', '2026-09-14T14:00:00Z');
      await book('2026-09-14T17:00:00Z', '2026-09-14T19:00:00Z');
      expect(await percentages()).toEqual([10]);
    });
  });

  describe('days and weeks', () => {
    beforeEach(async () => {
      room = await createResource(tenant, { name: 'Lab', availableFrom: 0, availableUntil: 24 });
    });

    it('counts a booking across midnight in full', async () => {
      await book('2026-09-16T03:00:00Z', '2026-09-16T05:00:00Z'); // Tuesday 23:00 to 1:00
      const { resources } = await report();
      expect(resources.find(({ id }) => id === room.id)!.weeks[0].bookedMinutes).toBe(120);
    });

    it('splits a booking across the end of a week, in workspace time', async () => {
      await book('2026-09-21T03:00:00Z', '2026-09-21T06:00:00Z'); // Sunday 23:00 to Monday 2:00
      const { resources } = await report({ from: '2026-09-14', to: '2026-09-27' });
      const { weeks } = resources.find(({ id }) => id === room.id)!;
      expect(weeks.map(({ bookedMinutes }) => bookedMinutes)).toEqual([60, 120]);
    });

    it('includes the part inside the range of bookings that cross its edges', async () => {
      await book('2026-09-14T03:00:00Z', '2026-09-14T05:00:00Z');
      await book('2026-09-21T03:00:00Z', '2026-09-21T05:00:00Z');
      const { resources } = await report();
      expect(resources.find(({ id }) => id === room.id)!.weeks[0].bookedMinutes).toBe(120);
    });

    it.each([
      ['spring', { from: '2026-03-02', to: '2026-03-08' }, 167, '2026-03-08T05:00:00Z', 23],
      ['autumn', { from: '2026-10-26', to: '2026-11-01' }, 169, '2026-11-01T04:00:00Z', 25],
    ])(
      'uses the real length of the week in %s, when the clocks change',
      async (_name, range, openHours, sundayStart, sundayHours) => {
        const start = Date.parse(sundayStart);
        const end = new Date(start + sundayHours * 3_600_000).toISOString();
        await book(sundayStart, end);

        const { resources } = await report(range);
        expect(resources.find(({ id }) => id === room.id)!.weeks).toEqual([
          {
            openMinutes: openHours * 60,
            bookedMinutes: sundayHours * 60,
            percent: Math.round((sundayHours / openHours) * 1000) / 10,
          },
        ]);
      },
    );

    it('keeps opening hours on local time after a clock change', async () => {
      room = await createResource(tenant, { name: 'Pod', availableFrom: 8, availableUntil: 18 });
      await book('2026-10-31T12:00:00Z', '2026-10-31T13:00:00Z'); // Saturday 8:00, UTC-4
      await book('2026-11-01T13:00:00Z', '2026-11-01T14:00:00Z'); // Sunday 8:00, UTC-5
      const { resources } = await report({ from: '2026-10-26', to: '2026-11-01' });
      expect(resources.find(({ id }) => id === room.id)!.weeks[0]).toMatchObject({
        openMinutes: 4200,
        bookedMinutes: 120,
      });
    });
  });

  describe('range', () => {
    it('defaults to the last 8 full weeks in workspace time', async () => {
      // Still Sunday in New York, so the week of 14 September has not ended.
      vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-09-21T03:59:00Z') });
      expect(await report({})).toMatchObject({ from: '2026-07-20', to: '2026-09-13' });

      vi.setSystemTime(new Date('2026-09-21T04:00:00Z'));
      const { from, to, weekStarts } = await report({});
      expect([from, to]).toEqual(['2026-07-27', '2026-09-20']);
      expect(weekStarts).toHaveLength(8);
    });

    it('is extended to whole weeks', async () => {
      expect(await report({ from: '2026-09-16', to: '2026-09-21' })).toMatchObject({
        from: '2026-09-14',
        to: '2026-09-27',
        weekStarts: ['2026-09-14', '2026-09-21'],
      });
    });

    it('can be 26 weeks but not 27', async () => {
      const { weekStarts } = await report({ from: '2026-01-05', to: '2026-07-05' });
      expect(weekStarts).toHaveLength(26);

      const tooLong = await get({ from: '2026-01-05', to: '2026-07-06' });
      expect(tooLong.status).toBe(400);
      expect(tooLong.body.error.message).toBe('The report can cover at most 26 weeks');
    });

    it.each([
      ['only from', { from: '2026-09-14' }],
      ['only to', { to: '2026-09-14' }],
      ['a date that does not exist', { from: '2026-02-30', to: '2026-03-08' }],
      ['another format', { from: '14/09/2026', to: '2026-09-20' }],
      ['to before from', { from: '2026-09-16', to: '2026-09-15' }],
      ['the end of the calendar', { from: '9999-12-30', to: '9999-12-31' }],
    ])('is refused with %s', async (_name, query) => {
      const response = await get(query);
      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
    });
  });

  describe('resources', () => {
    it('lists them by name, and inactive ones only if they were used', async () => {
      const closed = { isActive: false, availableFrom: 8, availableUntil: 18 };
      const used = await createResource(tenant, { name: 'Annex', ...closed });
      await createResource(tenant, { name: 'Basement', ...closed });
      await book('2026-09-14T12:00:00Z', '2026-09-14T19:00:00Z', { resourceId: used.id });

      const { resources } = await report();
      expect(resources.map(({ name, isActive }) => [name, isActive])).toEqual([
        ['Annex', false],
        ['Atrium', true],
      ]);
      expect(resources.map(({ weeks }) => weeks[0].percent)).toEqual([10, 0]);
    });

    it('leaves out other workspaces', async () => {
      const other = await createTenant();
      const otherAdmin = await createMember(other, 'admin');
      await book('2026-09-14T12:00:00Z', '2026-09-14T19:00:00Z');

      expect((await report(WEEK, otherAdmin)).resources).toEqual([]);
    });
  });

  describe('permissions', () => {
    it('is open to owners', async () => {
      await report(WEEK, await createMember(tenant, 'owner'));
    });

    it('is refused to members', async () => {
      expect((await get(WEEK, member)).status).toBe(403);
    });

    it('needs a session', async () => {
      expect((await request(app.server).get('/api/admin/utilization')).status).toBe(401);
    });
  });
});
