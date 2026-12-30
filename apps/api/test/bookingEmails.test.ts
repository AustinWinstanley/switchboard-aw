import type { Member, Resource, Tenant } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '../src/db';
import type * as mailer from '../src/mail/mailer';
import { sendMail } from '../src/mail/mailer';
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

vi.mock('../src/mail/mailer', async (importOriginal) => ({
  ...(await importOriginal<typeof mailer>()),
  sendMail: vi.fn(),
}));

describe('booking emails', () => {
  const sent = vi.mocked(sendMail);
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
    sent.mockReset();
    await resetDatabase();
    tenant = await createTenant();
    member = await createMember(tenant, 'member', { creditBalance: 10 });
    room = await createResource(tenant, { hourlyCreditCost: 4 });
  });

  function book(resource = room) {
    return request(app.server)
      .post('/api/bookings')
      .set(authHeader(member))
      .send({ resourceId: resource.id, startTime: nyTime(3, 10), endTime: nyTime(3, 11) });
  }

  async function cancel(bookingId: string) {
    const admin = await createMember(tenant, 'admin');
    return request(app.server)
      .post(`/api/admin/bookings/${bookingId}/cancel`)
      .set(authHeader(admin))
      .send({});
  }

  it('tells the member what is left after each of two simultaneous bookings', async () => {
    const otherRoom = await createResource(tenant, { hourlyCreditCost: 4 });

    await Promise.all([book(room), book(otherRoom)]);

    const costs = sent.mock.calls.map(([message]) => /Cost: .*/.exec(message.text)?.[0]).sort();
    expect(costs).toEqual([
      'Cost: 4 credits (2 credits remaining)',
      'Cost: 4 credits (6 credits remaining)',
    ]);
  });

  it('sends the confirmation only once the booking and its charge are saved', async () => {
    let seen: unknown;
    sent.mockImplementation(async () => {
      seen = {
        bookings: await prisma.booking.count({ where: { memberId: member.id } }),
        ...(await creditTotals(member.id)),
      };
    });

    await book();

    expect(seen).toEqual({ bookings: 1, balance: 6, ledger: 6 });
  });

  it('sends nothing when the booking is refused', async () => {
    await prisma.member.update({ where: { id: member.id }, data: { creditBalance: 3 } });

    const response = await book();

    expect(response.status).toBe(402);
    expect(response.body.error).toEqual({
      code: 'INSUFFICIENT_CREDITS',
      message: 'This booking costs 4 credits but the balance is 3 credits',
      details: { required: 4, balance: 3 },
    });
    expect(await prisma.booking.count()).toBe(0);
    expect(sent).not.toHaveBeenCalled();
  });

  it('keeps the booking, and later the cancellation, when the mail server is down', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    sent.mockRejectedValue(new Error('SMTP unavailable'));

    const booked = await book();
    expect(booked.status).toBe(201);
    expect(await creditTotals(member.id)).toEqual({ balance: 6, ledger: 6 });

    const cancelled = await cancel(booked.body.id);
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.status).toBe('cancelled');
    expect(await creditTotals(member.id)).toEqual({ balance: 10, ledger: 10 });
    vi.restoreAllMocks();
  });
});
