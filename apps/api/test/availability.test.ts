import type { Member, Prisma, Resource, Tenant } from '@prisma/client';
import type {
  AvailabilityResponse,
  ResourceListItem,
  WeekAvailabilityResponse,
} from '@switchboard/shared';
import type { FastifyInstance } from 'fastify';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '../src/db';
import { HOUR_MS, formatLocal } from '../src/lib/time';
import {
  authHeader,
  createMember,
  createResource,
  createTenant,
  createTestApp,
  resetDatabase,
} from './helpers';

describe('what is booked on a resource', () => {
  let app: FastifyInstance;
  let tenant: Tenant;
  let member: Member;
  let desk: Resource;

  beforeAll(async () => {
    app = await createTestApp();
  });
  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await resetDatabase();
    tenant = await createTenant({ timezone: 'Europe/London' });
    member = await createMember(tenant, 'member', { name: 'Robin Vale' });
    desk = await createResource(tenant, { availableFrom: 0, availableUntil: 24 });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function bookingAt(
    start: string,
    end: string,
    overrides: Partial<Prisma.BookingUncheckedCreateInput> = {},
  ) {
    return prisma.booking.create({
      data: {
        tenantId: tenant.id,
        resourceId: desk.id,
        memberId: member.id,
        startTime: new Date(start),
        endTime: new Date(end),
        creditCost: 4,
        ...overrides,
      },
    });
  }

  describe('availability for a day', () => {
    async function day(date: string, as = member): Promise<AvailabilityResponse> {
      const response = await request(app.server)
        .get(`/api/resources/${desk.id}/availability`)
        .query({ date })
        .set(authHeader(as));
      expect(response.status).toBe(200);
      return response.body;
    }

    /** Local start times of the booked slots. `available` also depends on the current time. */
    function booked({ slots, timezone }: AvailabilityResponse): string[] {
      return slots
        .filter((slot) => slot.bookedBy !== null)
        .map((slot) => formatLocal(new Date(slot.start), timezone, 'HH:mm'));
    }

    it('marks each half hour a booking covers', async () => {
      await bookingAt('2027-07-07T09:00:00Z', '2027-07-07T10:30:00Z');

      const result = await day('2027-07-07');

      expect(booked(result)).toEqual(['10:00', '10:30', '11:00']);
      expect(result).toMatchObject({ bookedMinutes: 90, openMinutes: 24 * 60 });
      expect(result.slots).toHaveLength(48);
    });

    it('counts a booking that began the day before', async () => {
      await bookingAt('2027-07-06T22:00:00Z', '2027-07-07T00:30:00Z');

      expect(booked(await day('2027-07-06'))).toEqual(['23:00', '23:30']);
      expect(booked(await day('2027-07-07'))).toEqual(['00:00', '00:30', '01:00']);
    });

    it('counts a booking that covers the whole day and more', async () => {
      await bookingAt('2027-07-06T12:00:00Z', '2027-07-09T12:00:00Z');
      expect((await day('2027-07-07')).bookedMinutes).toBe(24 * 60);
    });

    it('leaves out bookings that only touch the ends of the day', async () => {
      await bookingAt('2027-07-06T22:00:00Z', '2027-07-06T23:00:00Z');
      await bookingAt('2027-07-07T23:00:00Z', '2027-07-08T00:00:00Z');
      expect(booked(await day('2027-07-07'))).toEqual([]);
    });

    it('only looks at opening hours', async () => {
      await prisma.resource.update({
        where: { id: desk.id },
        data: { availableFrom: 9, availableUntil: 17 },
      });
      await bookingAt('2027-07-07T07:00:00Z', '2027-07-07T08:30:00Z');

      const result = await day('2027-07-07');

      expect(booked(result)).toEqual(['09:00']);
      expect(result.openMinutes).toBe(8 * 60);
    });

    it('covers 23 hours when clocks go forward and 25 when they go back', async () => {
      // 00:30 to 02:30 local, which is one hour long because 01:00 to 02:00 does not exist.
      await bookingAt('2027-03-28T00:30:00Z', '2027-03-28T01:30:00Z');
      // 01:00 to 02:00 local, both times round.
      await bookingAt('2027-10-31T00:00:00Z', '2027-10-31T02:00:00Z');

      const spring = await day('2027-03-28');
      const autumn = await day('2027-10-31');

      expect(spring.openMinutes).toBe(23 * 60);
      expect(booked(spring)).toEqual(['00:30', '02:00']);
      expect(autumn.openMinutes).toBe(25 * 60);
      expect(booked(autumn)).toEqual(['01:00', '01:30', '01:00', '01:30']);
    });

    it('counts an overnight booking on the night the clocks change', async () => {
      await bookingAt('2027-10-30T22:30:00Z', '2027-10-31T00:30:00Z');
      expect(booked(await day('2027-10-30'))).toEqual(['23:30']);
      expect(booked(await day('2027-10-31'))).toEqual(['00:00', '00:30', '01:00']);
    });

    it('ignores cancelled bookings and other resources', async () => {
      const other = await createResource(tenant);
      await bookingAt('2027-07-07T09:00:00Z', '2027-07-07T10:00:00Z', { status: 'cancelled' });
      await bookingAt('2027-07-07T09:00:00Z', '2027-07-07T10:00:00Z', { resourceId: other.id });
      expect(booked(await day('2027-07-07'))).toEqual([]);
    });

    it('names the person only to admins and to themselves', async () => {
      await bookingAt('2027-07-07T09:00:00Z', '2027-07-07T09:30:00Z');
      const nameSeenBy = async (viewer: Member) =>
        (await day('2027-07-07', viewer)).slots.find((slot) => slot.bookedBy)?.bookedBy;

      expect(await nameSeenBy(member)).toBe('Robin Vale');
      expect(await nameSeenBy(await createMember(tenant, 'admin'))).toBe('Robin Vale');
      expect(await nameSeenBy(await createMember(tenant, 'member'))).toBe('Booked');
    });

    it('is not available to another workspace', async () => {
      const outsider = await createMember(await createTenant(), 'admin');
      const response = await request(app.server)
        .get(`/api/resources/${desk.id}/availability`)
        .query({ date: '2027-07-07' })
        .set(authHeader(outsider));
      expect(response.status).toBe(404);
    });
  });

  describe('availability for a week', () => {
    function getWeek(weekStart?: string, as = member) {
      return request(app.server)
        .get(`/api/resources/${desk.id}/availability/week`)
        .query({ weekStart })
        .set(authHeader(as));
    }

    it.each([
      ['an ordinary week', '2027-07-05', '2027-07-11'],
      ['the week clocks go forward', '2027-03-22', '2027-03-28'],
      ['the week clocks go back', '2027-10-25', '2027-10-31'],
    ])('gives the same answer as asking day by day in %s', async (_, monday, sunday) => {
      // Runs in from the week before, across a midnight, across the clock change, and out again.
      const mondayMidnight = Date.parse(monday);
      await bookingAt(
        new Date(mondayMidnight - 3 * HOUR_MS).toISOString(),
        new Date(mondayMidnight + HOUR_MS / 2).toISOString(),
      );
      await bookingAt(`${monday}T22:00:00Z`, `${monday}T23:59:00Z`);
      await bookingAt(`${sunday}T00:30:00Z`, `${sunday}T02:00:00Z`);
      await bookingAt(`${sunday}T22:00:00Z`, `${sunday}T23:59:00Z`);

      const response = await getWeek(monday);
      const byDay = [];
      for (let offset = 0; offset < 7; offset += 1) {
        const date = new Date(mondayMidnight + offset * 24 * HOUR_MS);
        const single = await request(app.server)
          .get(`/api/resources/${desk.id}/availability`)
          .query({ date: date.toISOString().slice(0, 10) })
          .set(authHeader(member));
        byDay.push(single.body);
      }

      expect(response.status).toBe(200);
      const body = response.body as WeekAvailabilityResponse;
      expect(body.weekStart).toBe(monday);
      expect(body.days.map((day) => day.date).at(-1)).toBe(sunday);
      expect(body.days).toEqual(byDay);
      expect(body.days.filter((day) => day.bookedMinutes > 0).length).toBeGreaterThanOrEqual(2);
    });

    it('starts on Monday whichever day is asked for', async () => {
      expect((await getWeek('2027-07-08')).body.weekStart).toBe('2027-07-05');
    });

    it('starts from the current local week by default', async () => {
      // Already Monday 12 July in London, still Sunday in UTC.
      vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-07-11T23:30:00Z') });
      expect((await getWeek()).body.weekStart).toBe('2027-07-12');
    });

    it('rejects a date that does not exist', async () => {
      expect((await getWeek('2027-02-30')).status).toBe(400);
    });

    it('hides names from other members and the resource from other workspaces', async () => {
      await bookingAt('2027-07-07T09:00:00Z', '2027-07-07T09:30:00Z');
      const stranger = await createMember(tenant, 'member');
      const outsider = await createMember(await createTenant(), 'admin');

      const seen = JSON.stringify((await getWeek('2027-07-05', stranger)).body);

      expect(seen).toContain('"bookedBy":"Booked"');
      expect(seen).not.toContain('Robin Vale');
      expect((await getWeek('2027-07-05', outsider)).status).toBe(404);
    });
  });

  describe('usage in the resource list', () => {
    // A Wednesday. The local week runs from 4 July 23:00 UTC to 11 July 23:00 UTC.
    const NOW = new Date('2027-07-07T12:00:00Z');

    async function usage(): Promise<Record<string, unknown>> {
      vi.useFakeTimers({ toFake: ['Date'], now: NOW });
      const response = await request(app.server).get('/api/resources').set(authHeader(member));
      expect(response.status).toBe(200);
      return Object.fromEntries(
        (response.body as ResourceListItem[]).map((item) => [
          item.name,
          [item.upcomingBookings, item.nextBookingAt, item.bookedHoursThisWeek],
        ]),
      );
    }

    it('counts upcoming bookings and this week’s hours for each resource', async () => {
      const quiet = await createResource(tenant, { name: 'Quiet' });
      const busy = await createResource(tenant, { name: 'Busy' });
      await prisma.resource.update({ where: { id: desk.id }, data: { name: 'Desk' } });

      // Half of this one is in last week.
      await bookingAt('2027-07-04T22:00:00Z', '2027-07-05T00:00:00Z');
      await bookingAt('2027-07-07T12:00:00Z', '2027-07-07T13:30:00Z');
      await bookingAt('2027-07-08T09:00:00Z', '2027-07-08T10:00:00Z', { status: 'cancelled' });
      // Half of this one is in next week.
      await bookingAt('2027-07-11T22:00:00Z', '2027-07-12T00:00:00Z');
      await bookingAt('2027-07-20T09:00:00Z', '2027-07-20T10:00:00Z', { resourceId: busy.id });
      await bookingAt('2027-07-07T11:00:00Z', '2027-07-07T13:00:00Z', { resourceId: busy.id });

      expect(await usage()).toEqual({
        Desk: [2, '2027-07-07T12:00:00.000Z', 3.5],
        Busy: [1, '2027-07-20T09:00:00.000Z', 2],
        [quiet.name]: [0, null, 0],
      });
    });
  });
});
