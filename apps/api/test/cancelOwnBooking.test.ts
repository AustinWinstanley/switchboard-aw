import type { Member, Resource, Tenant } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import request, { type Response } from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '../src/db';
import {
  authHeader,
  createMember,
  createResource,
  createTenant,
  createTestApp,
  creditTotals,
  resetDatabase,
} from './helpers';

const START = new Date('2027-07-10T16:00:00Z');
const END = new Date('2027-07-10T17:00:00Z');
const HOUR = 3_600_000;
const COST = 7;

describe('members cancelling their own bookings', () => {
  let app: FastifyInstance;
  let tenant: Tenant;
  let admin: Member;
  let member: Member;
  let other: Member;
  let room: Resource;
  let bookingId: string;

  beforeAll(async () => {
    app = await createTestApp();
  });
  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: START.getTime() - 100 * HOUR });
    await resetDatabase();
    tenant = await createTenant();
    admin = await createMember(tenant, 'admin');
    member = await createMember(tenant, 'member', { creditBalance: 20 });
    other = await createMember(tenant, 'member', { creditBalance: 20 });
    room = await createResource(tenant, { name: 'Boardroom', hourlyCreditCost: COST });
    const response = await book(member);
    expect(response.status).toBe(201);
    bookingId = response.body.id;
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  async function book(as: Member): Promise<Response> {
    return request(app.server)
      .post('/api/bookings')
      .set(authHeader(as))
      .send({ resourceId: room.id, startTime: START, endTime: END });
  }

  async function cancel(as: Member): Promise<Response> {
    return request(app.server).post(`/api/bookings/${bookingId}/cancel`).set(authHeader(as));
  }

  async function quote(as: Member): Promise<Response> {
    return request(app.server).get(`/api/bookings/${bookingId}/cancellation`).set(authHeader(as));
  }

  async function cancelAsAdmin(): Promise<Response> {
    return request(app.server)
      .post(`/api/admin/bookings/${bookingId}/cancel`)
      .set(authHeader(admin))
      .send({});
  }

  const timeBeforeStart = (ms: number) => vi.setSystemTime(START.getTime() - ms);
  const refunds = () => prisma.creditLedger.findMany({ where: { type: 'refund' } });

  async function expectStillBooked() {
    const booking = await prisma.booking.findUniqueOrThrow({ where: { id: bookingId } });
    expect(booking.status).toBe('confirmed');
    expect(await creditTotals(member.id)).toEqual({ balance: 13, ledger: 13 });
  }

  it.each([
    ['days ahead', 72 * HOUR, 7],
    ['exactly 24 hours ahead', 24 * HOUR, 7],
    ['just under 24 hours ahead', 24 * HOUR - 1, 3],
    ['just before it starts', 1, 3],
  ])('by default refunds a cancellation %s with the right amount', async (_, ahead, refund) => {
    timeBeforeStart(ahead);

    expect((await quote(member)).body).toEqual({
      refundCredits: refund,
      creditCost: COST,
      windowHours: 24,
    });
    const response = await cancel(member);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      booking: { id: bookingId, status: 'cancelled' },
      refundedCredits: refund,
    });
    const balance = 20 - COST + refund;
    expect(await creditTotals(member.id)).toEqual({ balance, ledger: balance });
  });

  it.each([
    { window: 48, percent: 25, ahead: 48 * HOUR, refund: 7 },
    { window: 48, percent: 25, ahead: 47 * HOUR, refund: 1 },
    { window: 24, percent: 100, ahead: HOUR, refund: 7 },
    { window: 24, percent: 0, ahead: HOUR, refund: 0 },
    { window: 0, percent: 0, ahead: 1, refund: 7 },
  ])(
    'follows a policy of $window hours and $percent%',
    async ({ window, percent, ahead, refund }) => {
      await prisma.tenant.update({
        where: { id: tenant.id },
        data: { cancellationWindowHours: window, lateCancelRefundPercent: percent },
      });
      timeBeforeStart(ahead);

      expect((await quote(member)).body).toMatchObject({
        refundCredits: refund,
        windowHours: window,
      });
      expect((await cancel(member)).body.refundedCredits).toBe(refund);
      expect((await refunds()).map((entry) => entry.amount)).toEqual(refund ? [refund] : []);
    },
  );

  it('shows the refund in the credit history straight away', async () => {
    await cancel(member);

    const history = await request(app.server).get('/api/credits').set(authHeader(member));
    expect(history.body.balance).toBe(20);
    expect(history.body.entries[0]).toMatchObject({
      type: 'refund',
      amount: COST,
      note: 'Refund: Boardroom',
    });
  });

  it('lets someone else book the slot straight away', async () => {
    expect((await book(other)).status).toBe(409);

    await cancel(member);

    expect((await book(other)).status).toBe(201);
  });

  it.each([
    ['starting now', 0],
    ['already under way', -HOUR / 2],
    ['over', -2 * HOUR],
  ])('refuses a booking that is %s', async (_, ahead) => {
    timeBeforeStart(ahead);

    for (const response of [await quote(member), await cancel(member)]) {
      expect(response.status).toBe(400);
      expect(response.body.error).toEqual({
        code: 'VALIDATION_ERROR',
        message: 'This booking has already started, so it can no longer be cancelled',
      });
    }
    await expectStillBooked();
  });

  it("refuses someone else's booking, even for an admin", async () => {
    for (const person of [other, admin]) {
      for (const response of [await quote(person), await cancel(person)]) {
        expect(response.status).toBe(403);
        expect(response.body.error.message).toBe('You can only cancel your own bookings');
      }
    }
    await expectStillBooked();
  });

  it('does not find bookings in another workspace', async () => {
    const stranger = await createMember(await createTenant(), 'member');

    expect((await quote(stranger)).status).toBe(404);
    expect((await cancel(stranger)).status).toBe(404);
    await expectStillBooked();
  });

  it('cancels and refunds once, however often it is asked', async () => {
    const together = await Promise.all(Array.from({ length: 6 }, () => cancel(member)));
    const later = [await cancel(member), await quote(member)];

    expect(together.map(({ status }) => status).sort()).toEqual([200, 409, 409, 409, 409, 409]);
    for (const response of later) {
      expect(response.status).toBe(409);
      expect(response.body.error.code).toBe('BOOKING_ALREADY_CANCELLED');
    }
    expect(await refunds()).toHaveLength(1);
    expect(await creditTotals(member.id)).toEqual({ balance: 20, ledger: 20 });
  });

  it('refunds once when the member and an admin cancel at the same moment', async () => {
    timeBeforeStart(HOUR);

    const [own, byAdmin] = await Promise.all([cancel(member), cancelAsAdmin()]);

    expect([own.status, byAdmin.status].sort()).toEqual([200, 409]);
    // The admin gives a full refund; the member's own late cancellation gives half.
    const balance = own.status === 200 ? 16 : 20;
    expect(await creditTotals(member.id)).toEqual({ balance, ledger: balance });
  });

  it('keeps full refunds for admin cancellations', async () => {
    timeBeforeStart(HOUR);

    expect((await cancelAsAdmin()).status).toBe(200);
    expect(await creditTotals(member.id)).toEqual({ balance: 20, ledger: 20 });
  });
});
