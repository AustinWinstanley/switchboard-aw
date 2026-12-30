import type { Member, Resource } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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

const BAD_TEXT = 'Text contains characters that cannot be stored';
const MAX_BALANCE = 2_147_483_647;

describe('bad input', () => {
  let app: FastifyInstance;
  let owner: Member;
  let member: Member;
  let room: Resource;
  let apiKey: string;

  beforeAll(async () => {
    app = await createTestApp();
    await resetDatabase();
    const tenant = await createTenant();
    owner = await createMember(tenant, 'owner');
    member = await createMember(tenant, 'member', { creditBalance: 50 });
    room = await createResource(tenant);
    const { key, prefix, keyHash } = generateApiKey();
    await prisma.apiKey.create({ data: { tenantId: tenant.id, name: 'Widget', prefix, keyHash } });
    apiKey = key;
  });
  afterAll(async () => {
    await app.close();
  });

  type Method = 'get' | 'post' | 'patch' | 'delete';

  /** `:room` and `:member` in the path stand for real ids. */
  function send(method: Method, path: string, body?: object) {
    const url = path.replace(':room', room.id).replace(':member', member.id);
    const headers = path.startsWith('/public') ? { 'X-API-Key': apiKey } : authHeader(owner);
    return request(app.server)[method](url).set(headers).send(body);
  }

  it.each<[Method, string, string, object?]>([
    ['get', '/public/v1/resources?type=boat', 'type must be one of room, desk, equipment'],
    ['get', '/public/v1/resources?type=desk&type=room', 'type must be one of'],
    ['get', '/api/admin/bookings?from=-000001-01-01', 'from must be an ISO 8601 date'],
    ['get', '/api/admin/bookings?to=-271821-04-20T00:00:00Z', 'to must be an ISO 8601 date'],
    ['get', '/api/admin/bookings?resourceId=a&resourceId=b', 'resourceId must be given only once'],
    ['get', '/api/admin/bookings?memberId=a&memberId=b', 'memberId must be given only once'],
    ['get', '/api/bookings?resourceId=a&resourceId=b', 'resourceId must be given only once'],
    ['get', '/api/admin/bookings?memberId=%00', BAD_TEXT],
    ['get', '/api/members?search=a%00', BAD_TEXT],
    ['get', '/api/resources/%00', BAD_TEXT],
    ['delete', '/api/members/%00', BAD_TEXT],
    ['patch', '/api/resources/:room', BAD_TEXT, { amenities: ['Desk', 'Lamp\u0000'] }],
    ['patch', '/api/members/:member', BAD_TEXT, { name: 'Half an emoji \ud83d' }],
    ['post', '/public/v1/bookings', BAD_TEXT, { title: 'a\u0000b' }],
    ['post', '/api/members/:member/credits', 'amount: ', { amount: 3_000_000_000 }],
    ['post', '/api/invoices/generate', 'Month must be formatted as YYYY-MM', { month: '0000-01' }],
    ['post', '/api/invoices/generate', 'Month must be formatted as YYYY-MM', { month: '9999-12' }],
  ])('%s %s is refused with "%s"', async (method, path, message, body) => {
    const response = await send(method, path, body);

    expect(response.status).toBe(400);
    expect(response.body.message ?? response.body.error.message).toContain(message);
  });

  it('refuses credits that would take a balance past what can be stored', async () => {
    const response = await send('post', '/api/members/:member/credits', { amount: MAX_BALANCE });

    expect(response.status).toBe(400);
    expect(response.body.error.message).toBe('A balance cannot be more than 2,147,483,647 credits');
    expect(await creditTotals(member.id)).toEqual({ balance: 50, ledger: 50 });
  });

  it.each(['/api/bookings', '/api/admin/bookings', '/api/members', '/api/tenant/emails'])(
    'treats an impossibly high page of %s like any other invalid page',
    async (path) => {
      const response = await send('get', `${path}?page=99999999999999999999`);

      expect(response.status).toBe(200);
      expect(response.body.page).toBe(1);
    },
  );

  it('checks deeply nested JSON without failing', async () => {
    const response = await request(app.server)
      .post('/api/bookings')
      .set({ ...authHeader(owner), 'Content-Type': 'application/json' })
      .send('['.repeat(200_000) + ']'.repeat(200_000));

    expect(response.status).toBe(400);
  });

  it('still accepts emoji and line breaks', async () => {
    const response = await send('post', '/api/bookings', {
      resourceId: room.id,
      startTime: nyTime(3, 10),
      endTime: nyTime(3, 11),
      title: 'Launch 🚀',
      notes: 'One\nTwo',
    });

    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({ title: 'Launch 🚀', notes: 'One\nTwo' });
  });
});
