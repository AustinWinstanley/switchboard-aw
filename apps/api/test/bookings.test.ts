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

describe('bookings', () => {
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
    member = await createMember(tenant, 'member', { creditBalance: 20 });
    room = await createResource(tenant, { name: 'Boardroom', hourlyCreditCost: 4 });
  });

  function book(as: Member, overrides: Record<string, unknown> = {}) {
    return request(app.server)
      .post('/api/bookings')
      .set(authHeader(as))
      .send({
        resourceId: room.id,
        startTime: nyTime(3, 10),
        endTime: nyTime(3, 11, 30),
        attendeeCount: 3,
        title: 'Planning',
        ...overrides,
      });
  }

  it('creates a booking and charges credits', async () => {
    const response = await book(member);

    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({
      resourceName: 'Boardroom',
      memberId: member.id,
      status: 'confirmed',
      creditCost: 6,
      source: 'web',
    });

    const updated = await prisma.member.findUniqueOrThrow({ where: { id: member.id } });
    expect(updated.creditBalance).toBe(14);

    const charge = await prisma.creditLedger.findFirst({ where: { bookingId: response.body.id } });
    expect(charge).toMatchObject({ amount: -6, type: 'booking', memberId: member.id });
  });

  it('rejects a booking that overlaps an existing one', async () => {
    await book(member);
    const other = await createMember(tenant, 'member');
    const response = await book(other, { startTime: nyTime(3, 11), endTime: nyTime(3, 12) });

    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe('BOOKING_CONFLICT');
  });

  describe('reading a single booking', () => {
    let bookingId: string;

    beforeEach(async () => {
      const created = await book(member, { notes: 'Private notes' });
      bookingId = created.body.id;
    });

    function read(as: Member, id = bookingId) {
      return request(app.server).get(`/api/bookings/${id}`).set(authHeader(as));
    }

    it('returns a member their own booking', async () => {
      const response = await read(member);

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({ id: bookingId, notes: 'Private notes' });
    });

    it.each(['admin', 'owner'] as const)(
      'lets an %s read any booking in the workspace',
      async (role) => {
        const response = await read(await createMember(tenant, role));

        expect(response.status).toBe(200);
        expect(response.body.id).toBe(bookingId);
      },
    );

    it("does not let a member read someone else's booking", async () => {
      const response = await read(await createMember(tenant, 'member'));

      expect(response.status).toBe(403);
      expect(response.body.error.code).toBe('FORBIDDEN');
      expect(JSON.stringify(response.body)).not.toContain('Private notes');
    });

    it.each(['member', 'admin', 'owner'] as const)(
      'hides the booking from another workspace (%s), exactly like an unknown id',
      async (role) => {
        const outsider = await createMember(await createTenant(), role);
        const response = await read(outsider);
        const unknown = await read(outsider, 'no-such-booking');

        expect(response.status).toBe(404);
        expect(response.body.error.code).toBe('BOOKING_NOT_FOUND');
        expect(response.body).toEqual(unknown.body);
      },
    );
  });
});
