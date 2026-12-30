import type { Booking, Member, Resource, Tenant } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/db';
import { generateApiKey } from '../src/lib/apiKeys';
import {
  authHeader,
  createMember,
  createResource,
  createTenant,
  createTestApp,
  creditTotals,
  nyTime,
  resetDatabase,
  waitForBlockedQuery,
} from './helpers';

describe('resource capacity', () => {
  let app: FastifyInstance;
  let tenant: Tenant;
  let admin: Member;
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
    admin = await createMember(tenant, 'admin');
    member = await createMember(tenant, 'member', { creditBalance: 20 });
    room = await createResource(tenant, { name: 'Boardroom', capacity: 4, hourlyCreditCost: 4 });
  });

  const slot = () => ({
    resourceId: room.id,
    startTime: nyTime(3, 10),
    endTime: nyTime(3, 11),
  });
  const tooSmallFor = (attendees: number, capacity = 4) =>
    `Boardroom is too small for ${attendees} attendees. Its capacity is ${capacity}.`;

  async function bookOwn(attendeeCount: number): Promise<Response> {
    return request(app.server)
      .post('/api/bookings')
      .set(authHeader(member))
      .send({ ...slot(), attendeeCount });
  }

  async function bookOnBehalf(attendeeCount: number): Promise<Response> {
    return request(app.server)
      .post('/api/bookings')
      .set(authHeader(admin))
      .send({ ...slot(), attendeeCount, memberId: member.id });
  }

  async function bookViaApi(attendeeCount: number): Promise<Response> {
    const { key, prefix, keyHash } = generateApiKey();
    await prisma.apiKey.create({ data: { tenantId: tenant.id, name: 'Widget', prefix, keyHash } });
    return request(app.server)
      .post('/public/v1/bookings')
      .set('X-API-Key', key)
      .send({ ...slot(), attendeeCount, memberEmail: member.email });
  }

  const setCapacity = (capacity: number) =>
    prisma.resource.update({ where: { id: room.id }, data: { capacity } });

  describe.each([
    ['a member', bookOwn],
    ['an admin booking for a member', bookOnBehalf],
    ['the public API', bookViaApi],
  ])('for %s', (_, book) => {
    it('accepts exactly as many attendees as fit', async () => {
      const response = await book(4);

      expect(response.status).toBe(201);
      expect(response.body.attendeeCount).toBe(4);
    });

    it.each([5, 501])('refuses %s attendees and charges nothing', async (attendees) => {
      const response = await book(attendees);

      expect(response.status).toBe(400);
      // The public API puts the message at the top level.
      expect(response.body.message ?? response.body.error.message).toBe(tooSmallFor(attendees));
      expect(await prisma.booking.count()).toBe(0);
      expect(await creditTotals(member.id)).toEqual({ balance: 20, ledger: 20 });
    });
  });

  it('lets a large room be filled', async () => {
    await setCapacity(300);

    expect((await bookOwn(300)).status).toBe(201);
  });

  describe('when editing a booking', () => {
    let booking: Booking;

    beforeEach(async () => {
      const response = await bookOwn(2);
      booking = await prisma.booking.findUniqueOrThrow({ where: { id: response.body.id } });
    });

    async function edit(changes: object, as = member): Promise<Response> {
      return request(app.server)
        .patch(`/api/bookings/${booking.id}`)
        .set(authHeader(as))
        .send(changes);
    }

    it('accepts exactly as many attendees as fit', async () => {
      const response = await edit({ attendeeCount: 4 });

      expect(response.status).toBe(200);
      expect(response.body.attendeeCount).toBe(4);
    });

    it('refuses more, for members and admins, and changes nothing', async () => {
      for (const editor of [member, admin]) {
        const response = await edit({ title: 'Party', attendeeCount: 5 }, editor);

        expect(response.status).toBe(400);
        expect(response.body.error).toEqual({
          code: 'VALIDATION_ERROR',
          message: tooSmallFor(5),
        });
      }
      expect(await prisma.booking.findUnique({ where: { id: booking.id } })).toEqual(booking);
    });

    it('still allows other edits to a booking that is already over capacity', async () => {
      await prisma.booking.update({ where: { id: booking.id }, data: { attendeeCount: 12 } });

      // The edit dialog always sends the attendee count, changed or not.
      const renamed = await edit({ title: 'Board meeting', attendeeCount: 12 });
      expect(renamed.status).toBe(200);
      expect(renamed.body).toMatchObject({ title: 'Board meeting', attendeeCount: 12 });

      expect((await edit({ attendeeCount: 10 })).status).toBe(400);
      expect((await edit({ attendeeCount: 4 })).status).toBe(200);
    });
  });

  describe('when the capacity is being reduced at the same moment', () => {
    /** Commits the smaller capacity only once the request is waiting for it. */
    async function whileReducing(send: () => Promise<Response>): Promise<Response> {
      let pending: Promise<Response> | undefined;
      await prisma.$transaction(async (tx) => {
        await tx.resource.update({ where: { id: room.id }, data: { capacity: 3 } });
        pending = send();
        await waitForBlockedQuery();
      });
      return pending as Promise<Response>;
    }

    it('refuses a new booking that no longer fits', async () => {
      const response = await whileReducing(() => bookOwn(4));

      expect(response.status).toBe(400);
      expect(response.body.error.message).toBe(tooSmallFor(4, 3));
    });

    it('refuses an edit that no longer fits', async () => {
      const { id } = (await bookOwn(2)).body as { id: string };

      const response = await whileReducing(async () =>
        request(app.server)
          .patch(`/api/bookings/${id}`)
          .set(authHeader(member))
          .send({ attendeeCount: 4 }),
      );

      expect(response.status).toBe(400);
      expect(response.body.error.message).toBe(tooSmallFor(4, 3));
    });
  });
});
