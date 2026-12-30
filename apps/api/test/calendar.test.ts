import type { Member, Resource, Tenant } from '@prisma/client';
import type { CalendarResponse } from '@switchboard/shared';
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
  resetDatabase,
} from './helpers';

describe('weekly calendar', () => {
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
    member = await createMember(tenant, 'member');
    desk = await createResource(tenant, { availableFrom: 0, availableUntil: 24 });
  });

  async function bookingAt(start: string, end: string): Promise<string> {
    const booking = await prisma.booking.create({
      data: {
        tenantId: tenant.id,
        resourceId: desk.id,
        memberId: member.id,
        startTime: new Date(start),
        endTime: new Date(end),
        creditCost: 4,
      },
    });
    return booking.id;
  }

  /** The booking ids on each day of the week that has any. */
  async function week(weekStart: string): Promise<Record<string, string[]>> {
    const response = await request(app.server)
      .get(`/api/resources/${desk.id}/calendar`)
      .query({ weekStart })
      .set(authHeader(member));
    expect(response.status).toBe(200);
    const { days } = response.body as CalendarResponse;
    return Object.fromEntries(
      days
        .filter((day) => day.bookings.length > 0)
        .map((day) => [day.date, day.bookings.map((booking) => booking.id)]),
    );
  }

  it('lists the week’s confirmed bookings in order with the member’s name', async () => {
    const later = await bookingAt('2027-07-07T12:00:00Z', '2027-07-07T13:00:00Z');
    const earlier = await bookingAt('2027-07-07T09:00:00Z', '2027-07-07T10:00:00Z');
    const cancelled = await bookingAt('2027-07-07T10:00:00Z', '2027-07-07T11:00:00Z');
    await prisma.booking.update({ where: { id: cancelled }, data: { status: 'cancelled' } });

    const response = await request(app.server)
      .get(`/api/resources/${desk.id}/calendar`)
      .query({ weekStart: '2027-07-05' })
      .set(authHeader(member));

    const [wednesday] = (response.body as CalendarResponse).days.slice(2);
    expect(wednesday.bookings.map(({ id }) => id)).toEqual([earlier, later]);
    expect(wednesday.bookings[0]).toEqual({
      id: earlier,
      memberId: member.id,
      memberName: member.name,
      title: null,
      startTime: '2027-07-07T09:00:00.000Z',
      endTime: '2027-07-07T10:00:00.000Z',
      attendeeCount: 1,
      status: 'confirmed',
      isMine: true,
    });
  });

  it('shows an 11:30pm summer booking on the day it starts', async () => {
    const id = await bookingAt('2027-07-07T22:30:00Z', '2027-07-07T23:30:00Z');

    expect(await week('2027-07-05')).toEqual({ '2027-07-07': [id] });
  });

  it('shows a booking that runs from Sunday into Monday only on the Sunday', async () => {
    const id = await bookingAt('2027-07-11T22:30:00Z', '2027-07-12T00:30:00Z');

    expect(await week('2027-07-05')).toEqual({ '2027-07-11': [id] });
    expect(await week('2027-07-12')).toEqual({});
  });

  it('puts bookings on either side of midnight on Monday in their own weeks', async () => {
    const sunday = await bookingAt('2027-07-11T22:00:00Z', '2027-07-11T23:00:00Z');
    const monday = await bookingAt('2027-07-11T23:00:00Z', '2027-07-12T00:00:00Z');

    expect(await week('2027-07-05')).toEqual({ '2027-07-11': [sunday] });
    expect(await week('2027-07-12')).toEqual({ '2027-07-12': [monday] });
  });

  it('keeps the right days in the week the clocks change', async () => {
    const saturday = await bookingAt('2027-10-30T22:30:00Z', '2027-10-30T23:30:00Z');
    const sunday = await bookingAt('2027-10-31T23:30:00Z', '2027-11-01T00:30:00Z');

    expect(await week('2027-10-25')).toEqual({
      '2027-10-30': [saturday],
      '2027-10-31': [sunday],
    });
  });

  it('works for a workspace on the other side of the date line from UTC', async () => {
    await prisma.tenant.update({
      where: { id: tenant.id },
      data: { timezone: 'Australia/Sydney' },
    });
    // 8:30am on Monday 12 July in Sydney is still Sunday in UTC.
    const id = await bookingAt('2027-07-11T22:30:00Z', '2027-07-11T23:30:00Z');

    expect(await week('2027-07-12')).toEqual({ '2027-07-12': [id] });
    expect(await week('2027-07-05')).toEqual({});
  });

  describe('who can see the details of a booking', () => {
    let id: string;

    beforeEach(async () => {
      await prisma.member.update({ where: { id: member.id }, data: { name: 'Robin Vale' } });
      id = await bookingAt('2027-07-07T09:00:00Z', '2027-07-07T10:00:00Z');
      await prisma.booking.update({
        where: { id },
        data: { title: 'Redundancy meeting', attendeeCount: 7 },
      });
    });

    async function seenBy(viewer: Member) {
      const response = await request(app.server)
        .get(`/api/resources/${desk.id}/calendar`)
        .query({ weekStart: '2027-07-05' })
        .set(authHeader(viewer));
      expect(response.status).toBe(200);
      const bookings = (response.body as CalendarResponse).days.flatMap((day) => day.bookings);
      return { bookings, raw: response.text };
    }

    it('tells another member only that the time is taken', async () => {
      const { bookings, raw } = await seenBy(await createMember(tenant, 'member'));

      expect(bookings).toEqual([
        {
          id,
          memberId: null,
          memberName: 'Booked',
          title: null,
          startTime: '2027-07-07T09:00:00.000Z',
          endTime: '2027-07-07T10:00:00.000Z',
          attendeeCount: null,
          status: 'confirmed',
          isMine: false,
        },
      ]);
      expect(raw).not.toContain('Robin Vale');
      expect(raw).not.toContain('Redundancy meeting');
      expect(raw).not.toContain(member.id);
    });

    const details = { memberName: 'Robin Vale', title: 'Redundancy meeting', attendeeCount: 7 };

    it('shows members their own bookings in full', async () => {
      const { bookings } = await seenBy(member);
      expect(bookings).toMatchObject([{ id, memberId: member.id, ...details, isMine: true }]);
    });

    it.each(['admin', 'owner'] as const)('shows an %s every booking in full', async (role) => {
      const { bookings } = await seenBy(await createMember(tenant, role));
      expect(bookings).toMatchObject([{ id, memberId: member.id, ...details, isMine: false }]);
    });
  });
});
