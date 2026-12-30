import type { Member, Resource, Tenant } from '@prisma/client';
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
  nyTime,
  resetDatabase,
} from './helpers';

describe('booking rules in the web app', () => {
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
    member = await createMember(tenant, 'member');
    room = await createResource(tenant, { availableFrom: 0, availableUntil: 24 });
  });

  function book(endHour: number, endMinute = 0) {
    return request(app.server)
      .post('/api/bookings')
      .set(authHeader(member))
      .send({
        resourceId: room.id,
        startTime: nyTime(3, 8),
        endTime: nyTime(3, endHour, endMinute),
      });
  }

  it.each([
    { limit: 4, allowed: 12 },
    { limit: 8, allowed: 16 },
    { limit: 10, allowed: 18 },
  ])('follows a workspace limit of $limit hours', async ({ limit, allowed }) => {
    await prisma.tenant.update({ where: { id: tenant.id }, data: { maxBookingHours: limit } });

    const tooLong = await book(allowed, 30);
    expect(tooLong.status).toBe(400);
    expect(tooLong.body.error).toEqual({
      code: 'VALIDATION_ERROR',
      message: `Bookings cannot be longer than ${limit} hours`,
    });

    expect((await book(allowed)).status).toBe(201);
  });

  it.each([
    [8, 15, 'Bookings must be at least 30 minutes long'],
    [8, 0, 'End time must be after start time'],
    [7, 0, 'End time must be after start time'],
  ])('still refuses an end at %s:%s', async (hour, minute, message) => {
    const response = await book(hour, minute);

    expect(response.status).toBe(400);
    expect(response.body.error).toEqual({ code: 'VALIDATION_ERROR', message });
  });

  it('lets admins, but not members, record a booking in the past', async () => {
    const admin = await createMember(tenant, 'admin');
    const bookYesterday = (as: Member) =>
      request(app.server)
        .post('/api/bookings')
        .set(authHeader(as))
        .send({ resourceId: room.id, startTime: nyTime(-1, 8), endTime: nyTime(-1, 9) });

    const refused = await bookYesterday(member);
    expect(refused.status).toBe(400);
    expect(refused.body.error.message).toBe('Bookings must start in the future');
    expect((await bookYesterday(admin)).status).toBe(201);
  });
});
