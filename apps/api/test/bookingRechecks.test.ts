import type { Member, Prisma, Resource, Tenant } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/db';
import { generateApiKey } from '../src/lib/apiKeys';
import { cancelBooking, fullRefund } from '../src/services/bookingWrites';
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

describe('changes made while a booking is in progress', () => {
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
    member = await createMember(tenant, 'member', { name: 'Robin Vale', creditBalance: 20 });
    room = await createResource(tenant, { name: 'Boardroom', hourlyCreditCost: 4 });
  });

  const slot = () => ({
    resourceId: room.id,
    startTime: nyTime(3, 10),
    endTime: nyTime(3, 11),
  });

  async function bookOnBehalf(): Promise<Response> {
    return request(app.server)
      .post('/api/bookings')
      .set(authHeader(admin))
      .send({ ...slot(), memberId: member.id });
  }

  async function bookViaApi(): Promise<Response> {
    const { key, prefix, keyHash } = generateApiKey();
    await prisma.apiKey.create({ data: { tenantId: tenant.id, name: 'Widget', prefix, keyHash } });
    return request(app.server)
      .post('/public/v1/bookings')
      .set('X-API-Key', key)
      .send({ ...slot(), memberEmail: member.email });
  }

  /**
   * Makes a change but commits it only once the request, which has already read the
   * old values, is waiting for the changed row.
   */
  async function meanwhile(
    change: (tx: Prisma.TransactionClient) => Promise<unknown>,
    send: () => Promise<Response>,
  ): Promise<Response> {
    let pending: Promise<Response> | undefined;
    await prisma.$transaction(async (tx) => {
      await change(tx);
      pending = send();
      await waitForBlockedQuery();
    });
    return pending as Promise<Response>;
  }

  const deactivateMember = (tx: Prisma.TransactionClient) =>
    tx.member.update({ where: { id: member.id }, data: { isActive: false } });
  const changeRoom = (data: Prisma.ResourceUpdateInput) => (tx: Prisma.TransactionClient) =>
    tx.resource.update({ where: { id: room.id }, data });

  async function expectNothingBooked() {
    expect(await prisma.booking.count()).toBe(0);
    expect(await creditTotals(member.id)).toEqual({ balance: 20, ledger: 20 });
  }

  it.each([4, 0])(
    'refuses a member who was just deactivated, at %s credits an hour',
    async (hourlyCreditCost) => {
      await prisma.resource.update({ where: { id: room.id }, data: { hourlyCreditCost } });

      const response = await meanwhile(deactivateMember, bookOnBehalf);

      expect(response.status).toBe(400);
      expect(response.body.error).toEqual({
        code: 'VALIDATION_ERROR',
        message: 'Robin Vale is no longer an active member',
      });
      await expectNothingBooked();
    },
  );

  it('answers the public API with its usual 404 for a member who was just deactivated', async () => {
    const response = await meanwhile(deactivateMember, bookViaApi);

    expect(response.status).toBe(404);
    expect(response.body.message).toBe(`No active member with email ${member.email}`);
    await expectNothingBooked();
  });

  it('refuses a resource that was just taken out of use', async () => {
    const response = await meanwhile(changeRoom({ isActive: false }), bookOnBehalf);

    expect(response.status).toBe(400);
    expect(response.body.error.message).toBe('Boardroom is not available for booking');
    await expectNothingBooked();
  });

  it('answers the public API with its usual 404 for a resource just taken out of use', async () => {
    const response = await meanwhile(changeRoom({ isActive: false }), bookViaApi);

    expect(response.status).toBe(404);
    expect(response.body.message).toBe('Resource not found');
    await expectNothingBooked();
  });

  it('charges the price that is current when the booking is made', async () => {
    const response = await meanwhile(changeRoom({ hourlyCreditCost: 6 }), bookOnBehalf);

    expect(response.status).toBe(201);
    expect(response.body.creditCost).toBe(6);
    expect(await creditTotals(member.id)).toEqual({ balance: 14, ledger: 14 });
  });

  it('refuses an edit to a booking that was just cancelled', async () => {
    const { id } = (await bookOnBehalf()).body as { id: string };
    const booking = await prisma.booking.findUniqueOrThrow({ where: { id } });

    const response = await meanwhile(
      (tx) =>
        cancelBooking(tx, {
          booking,
          cancelledById: admin.id,
          reason: null,
          refundPolicy: fullRefund,
        }),
      async () =>
        request(app.server)
          .patch(`/api/bookings/${id}`)
          .set(authHeader(member))
          .send({ title: 'Too late' }),
    );

    expect(response.status).toBe(400);
    expect(response.body.error.message).toBe('Cancelled bookings cannot be edited');
    expect(await prisma.booking.findUnique({ where: { id } })).toMatchObject({
      status: 'cancelled',
      title: null,
    });
  });
});
