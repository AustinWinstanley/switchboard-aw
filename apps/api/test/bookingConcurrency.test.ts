import type { Member, Resource, Tenant } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import request from 'supertest';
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
} from './helpers';

const PARALLEL = 8;
const times = <T>(count: number, run: (index: number) => Promise<T>) =>
  Promise.all(Array.from({ length: count }, (_, index) => run(index)));

describe('simultaneous booking requests', () => {
  let app: FastifyInstance;
  let tenant: Tenant;
  let admin: Member;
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
    room = await createResource(tenant, { hourlyCreditCost: 4 });
  });

  function book(as: Member, resource: Resource, hour = 10) {
    return request(app.server)
      .post('/api/bookings')
      .set(authHeader(as))
      .send({ resourceId: resource.id, startTime: nyTime(3, hour), endTime: nyTime(3, hour + 1) });
  }

  const confirmed = () => prisma.booking.findMany({ where: { status: 'confirmed' } });

  it('confirms only one of several requests for the same slot', async () => {
    const members = await times(PARALLEL, () => createMember(tenant, 'member'));

    const responses = await Promise.all(members.map((member) => book(member, room)));

    expect(responses.map((response) => response.status).sort()).toEqual([
      201,
      ...Array(PARALLEL - 1).fill(409),
    ]);
    for (const response of responses.filter(({ status }) => status === 409)) {
      expect(response.body.error).toMatchObject({
        code: 'BOOKING_CONFLICT',
        details: { conflictStart: nyTime(3, 10), conflictEnd: nyTime(3, 11) },
      });
    }

    const bookings = await confirmed();
    expect(bookings).toHaveLength(1);
    for (const member of members) {
      const expected = member.id === bookings[0]?.memberId ? 96 : 100;
      expect(await creditTotals(member.id)).toEqual({ balance: expected, ledger: expected });
    }
  });

  it('confirms only one when the web app and the public API compete for a slot', async () => {
    const generated = generateApiKey();
    await prisma.apiKey.create({
      data: {
        tenantId: tenant.id,
        name: 'Widget',
        prefix: generated.prefix,
        keyHash: generated.keyHash,
      },
    });
    const member = await createMember(tenant, 'member');
    const viaApi = () =>
      request(app.server)
        .post('/public/v1/bookings')
        .set('X-API-Key', generated.key)
        .send({
          resourceId: room.id,
          memberEmail: member.email,
          startTime: nyTime(3, 10),
          endTime: nyTime(3, 11),
        });

    const responses = await times(PARALLEL, (index) => (index % 2 ? viaApi() : book(member, room)));

    expect(responses.map((response) => response.status).sort()).toEqual([
      201,
      ...Array(PARALLEL - 1).fill(409),
    ]);
    expect(await confirmed()).toHaveLength(1);
    expect(await creditTotals(member.id)).toEqual({ balance: 96, ledger: 96 });
  });

  it('never spends more credits than the member has', async () => {
    const member = await createMember(tenant, 'member', { creditBalance: 4 });
    const rooms = await times(PARALLEL, () => createResource(tenant, { hourlyCreditCost: 4 }));

    const responses = await Promise.all(rooms.map((resource) => book(member, resource)));

    expect(responses.map((response) => response.status).sort()).toEqual([
      201,
      ...Array(PARALLEL - 1).fill(402),
    ]);
    expect(await confirmed()).toHaveLength(1);
    expect(await creditTotals(member.id)).toEqual({ balance: 0, ledger: 0 });
  });

  it('refunds a booking once however many cancellations arrive', async () => {
    const member = await createMember(tenant, 'member', { creditBalance: 10 });
    const { body: booking } = await book(member, room);

    const responses = await times(PARALLEL, () =>
      request(app.server)
        .post(`/api/admin/bookings/${booking.id}/cancel`)
        .set(authHeader(admin))
        .send({ reason: 'Maintenance' }),
    );

    expect(responses.map((response) => response.status).sort()).toEqual([
      200,
      ...Array(PARALLEL - 1).fill(409),
    ]);
    for (const response of responses.filter(({ status }) => status === 409)) {
      expect(response.body.error.code).toBe('BOOKING_ALREADY_CANCELLED');
    }
    expect(await creditTotals(member.id)).toEqual({ balance: 10, ledger: 10 });
  });

  it('handles a burst of requests for one resource without server errors', async () => {
    const members = await times(40, () => createMember(tenant, 'member'));

    const responses = await Promise.all(
      members.map((member, index) => book(member, room, 8 + (index % 12))),
    );

    const statuses = responses.map((response) => response.status);
    expect(statuses.filter((status) => status === 201)).toHaveLength(12);
    expect(statuses.filter((status) => status === 409)).toHaveLength(28);
  });
});
