import type { Member, Resource, Tenant } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '../src/db';
import { generateApiKey } from '../src/lib/apiKeys';
import {
  authHeader,
  createMember,
  createResource,
  createTenant,
  createTestApp,
  resetDatabase,
} from './helpers';

describe('booking times in the public API', () => {
  let app: FastifyInstance;
  let tenant: Tenant;
  let member: Member;
  let desk: Resource;
  let key: string;

  beforeAll(async () => {
    app = await createTestApp();
  });
  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    // Only the clock is fixed; timers keep running so the server works as usual.
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-07-01T12:00:00Z') });
    await resetDatabase();
    tenant = await createTenant({ timezone: 'Europe/London' });
    member = await createMember(tenant, 'member');
    desk = await createResource(tenant, { availableFrom: 0, availableUntil: 24 });
    const generated = generateApiKey();
    key = generated.key;
    await prisma.apiKey.create({
      data: {
        tenantId: tenant.id,
        name: 'Website',
        prefix: generated.prefix,
        keyHash: generated.keyHash,
      },
    });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function book(startTime: string, endTime: string) {
    return request(app.server)
      .post('/public/v1/bookings')
      .set('X-API-Key', key)
      .send({ resourceId: desk.id, memberEmail: member.email, startTime, endTime });
  }

  it('stores a summer evening booking at the time the workspace means', async () => {
    const response = await book('2027-07-10T23:30:00', '2027-07-11T00:30:00');

    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({
      startTime: '2027-07-10T22:30:00.000Z',
      endTime: '2027-07-10T23:30:00.000Z',
    });
    const stored = await prisma.booking.findUniqueOrThrow({ where: { id: response.body.id } });
    expect(stored.startTime.toISOString()).toBe('2027-07-10T22:30:00.000Z');
  });

  it('marks the booking as converted, which web bookings never need', async () => {
    const viaApi = await book('2027-07-10T10:00:00', '2027-07-10T11:00:00');
    const viaWeb = await request(app.server).post('/api/bookings').set(authHeader(member)).send({
      resourceId: desk.id,
      startTime: '2027-07-10T12:00:00Z',
      endTime: '2027-07-10T13:00:00Z',
    });

    const marks = await prisma.booking.findMany({ select: { id: true, apiTimesUtc: true } });
    expect(new Map(marks.map((mark) => [mark.id, mark.apiTimesUtc]))).toEqual(
      new Map([
        [viaApi.body.id, true],
        [viaWeb.body.id, false],
      ]),
    );
  });

  it('honours an explicit offset', async () => {
    const response = await book('2027-07-10T23:30:00Z', '2027-07-11T02:30:00+02:00');

    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({
      startTime: '2027-07-10T23:30:00.000Z',
      endTime: '2027-07-11T00:30:00.000Z',
    });
  });

  it('decides what is in the past from the converted time', async () => {
    // It is 1pm in London.
    const past = await book('2027-07-01T12:30:00', '2027-07-01T13:30:00');
    expect(past.status).toBe(400);
    expect(past.body.message).toBe('Bookings must start in the future');

    const upcoming = await book('2027-07-01T13:30:00', '2027-07-01T14:30:00');
    expect(upcoming.status).toBe(201);
  });

  it.each([
    ['2027-07-10T10:00:30', '2027-07-10T11:00:00'],
    ['2027-07-10T10:00:00', '2027-07-10T11:00:00.0001'],
    ['2027-07-10T10:15:00', '2027-07-10T11:00:00'],
  ])('refuses %s to %s, which is off the half hour', async (start, end) => {
    const response = await book(start, end);

    expect(response.status).toBe(400);
    expect(response.body.message).toBe('Bookings must start and end on the hour or half hour');
  });

  it('answers 400 and says which value is wrong', async () => {
    const response = await book('2027-07-10T10:00:00', 'December 12 2027 10:00');

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      statusCode: 400,
      error: 'Bad Request',
      message: 'endTime must be a valid ISO 8601 date-time, such as 2027-02-10T14:00:00',
    });
    expect(await prisma.booking.count()).toBe(0);
  });

  it('answers 400 for a time skipped by the clock change', async () => {
    vi.setSystemTime(new Date('2027-03-01T12:00:00Z'));

    const response = await book('2027-03-28T01:30:00', '2027-03-28T03:00:00');

    expect(response.status).toBe(400);
    expect(response.body.message).toMatch(/^startTime 2027-03-28T01:30:00 does not exist/);
  });

  describe('follows the same rules as the web app', () => {
    beforeEach(async () => {
      await prisma.tenant.update({ where: { id: tenant.id }, data: { maxBookingHours: 4 } });
      await prisma.resource.update({
        where: { id: desk.id },
        data: { name: 'Workbench', availableFrom: 9, availableUntil: 18 },
      });
    });

    it('accepts bookings right up to the opening hours and the longest length', async () => {
      expect((await book('2027-07-10T09:00:00', '2027-07-10T13:00:00')).status).toBe(201);
      expect((await book('2027-07-10T14:00:00', '2027-07-10T18:00:00')).status).toBe(201);
    });

    it.each([
      [
        'longer than the workspace allows',
        '2027-07-10T09:00:00',
        '2027-07-10T13:30:00',
        'Bookings cannot be longer than 4 hours',
      ],
      [
        'before opening',
        '2027-07-10T08:30:00',
        '2027-07-10T10:00:00',
        'Workbench can only be booked between 9am and 6pm',
      ],
      [
        'after closing',
        '2027-07-10T17:00:00',
        '2027-07-10T18:30:00',
        'Workbench can only be booked between 9am and 6pm',
      ],
      [
        'overnight',
        '2027-07-10T23:00:00',
        '2027-07-11T01:00:00',
        'Workbench cannot be booked overnight',
      ],
      [
        'already started',
        '2027-07-01T13:00:00',
        '2027-07-01T14:00:00',
        'Bookings must start in the future',
      ],
    ])('refuses one that is %s', async (_, start, end, message) => {
      const response = await book(start, end);

      expect(response.status).toBe(400);
      expect(response.body).toEqual({ statusCode: 400, error: 'Bad Request', message });
      expect(await prisma.booking.count()).toBe(0);
    });
  });
});
