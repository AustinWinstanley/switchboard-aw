import type { Member, Tenant } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '../src/db';
import { generateApiKey } from '../src/lib/apiKeys';
import { authHeader, createMember, createTenant, createTestApp, resetDatabase } from './helpers';

// The numbers from the ticket, spelled out so a changed constant fails here.
const LIMIT = 60;
const WINDOW_SECONDS = 60;

interface TestKey {
  id: string;
  secret: string;
}

async function createKey(tenant: Tenant): Promise<TestKey> {
  const { key, prefix, keyHash } = generateApiKey();
  const record = await prisma.apiKey.create({
    data: { tenantId: tenant.id, name: 'Test key', prefix, keyHash },
  });
  return { id: record.id, secret: key };
}

function getResources(app: FastifyInstance, key: TestKey) {
  return request(app.server).get('/public/v1/resources').set('X-API-Key', key.secret);
}

function postInvalidBooking(app: FastifyInstance, key: TestKey) {
  return request(app.server).post('/public/v1/bookings').set('X-API-Key', key.secret).send({});
}

/** Records admissions the given number of seconds ago, in place of sending requests and waiting. */
async function setAdmissions(key: TestKey, secondsAgo: number[]): Promise<void> {
  await prisma.$executeRaw`
    INSERT INTO api_key_rate_limits (api_key_id, admitted_at)
    SELECT ${key.id}, array_agg(clock_timestamp() - make_interval(secs => ago) ORDER BY ago DESC)
    FROM unnest(${secondsAgo}::float8[]) AS ago
    ON CONFLICT (api_key_id) DO UPDATE SET admitted_at = excluded.admitted_at`;
}

/** Moves everything recorded for the key into the past, as if that much time had gone by. */
async function letTimePass(key: TestKey, seconds: number): Promise<void> {
  await prisma.$executeRaw`
    UPDATE api_key_rate_limits
    SET admitted_at = ARRAY(
      SELECT at - make_interval(secs => ${seconds}::float8) FROM unnest(admitted_at) AS at ORDER BY at
    )
    WHERE api_key_id = ${key.id}`;
}

function countStatuses(responses: Array<{ status: number }>): Record<number, number> {
  const counts: Record<number, number> = {};
  for (const { status } of responses) counts[status] = (counts[status] ?? 0) + 1;
  return counts;
}

describe('public API rate limit', () => {
  let app: FastifyInstance;
  let tenant: Tenant;
  let owner: Member;
  let key: TestKey;

  beforeAll(async () => {
    app = await createTestApp();
    await resetDatabase();
    tenant = await createTenant();
    owner = await createMember(tenant, 'owner');
  });
  beforeEach(async () => {
    key = await createKey(tenant);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  afterAll(async () => {
    await app.close();
  });

  it('allows 60 requests and rejects the 61st with Retry-After', async () => {
    for (let i = 0; i < LIMIT; i += 1) {
      expect((await getResources(app, key)).status).toBe(200);
    }

    const rejected = await getResources(app, key);
    expect(rejected.status).toBe(429);
    expect(rejected.body).toEqual({
      statusCode: 429,
      error: 'Too Many Requests',
      message: 'Rate limit of 60 requests per minute exceeded',
    });
    expect(rejected.headers['retry-after']).toMatch(/^[1-9]\d*$/);
    expect(Number(rejected.headers['retry-after'])).toBeLessThanOrEqual(WINDOW_SECONDS);
  });

  it('counts every route together, including requests that fail validation', async () => {
    await setAdmissions(key, Array<number>(LIMIT - 3).fill(1));

    expect((await getResources(app, key)).status).toBe(200);
    expect((await postInvalidBooking(app, key)).status).toBe(400);
    const malformed = await request(app.server)
      .post('/public/v1/bookings')
      .set('X-API-Key', key.secret)
      .set('Content-Type', 'application/json')
      .send('{not json');
    expect(malformed.status).toBe(400);

    expect((await postInvalidBooking(app, key)).status).toBe(429);
    expect((await getResources(app, key)).status).toBe(429);
  });

  it('lets a client through once it has waited for Retry-After', async () => {
    await setAdmissions(key, [40.5, ...Array<number>(LIMIT - 1).fill(10)]);

    const rejected = await getResources(app, key);
    expect(rejected.status).toBe(429);
    // The oldest request leaves the window after 19.5 seconds, less the time this test took.
    const retryAfter = Number(rejected.headers['retry-after']);
    expect(retryAfter).toBeGreaterThanOrEqual(15);
    expect(retryAfter).toBeLessThanOrEqual(20);

    await letTimePass(key, retryAfter);
    expect((await getResources(app, key)).status).toBe(200);
    // Only one request had left the window, so only one more was available.
    expect((await getResources(app, key)).status).toBe(429);
  });

  it('never tells a client to retry after zero seconds', async () => {
    await setAdmissions(key, Array<number>(LIMIT).fill(WINDOW_SECONDS - 0.9));

    const rejected = await getResources(app, key);
    expect(rejected.status).toBe(429);
    expect(rejected.headers['retry-after']).toBe('1');
  });

  it('restores the full allowance after a quiet minute', async () => {
    await setAdmissions(key, Array<number>(LIMIT).fill(WINDOW_SECONDS + 1));

    const responses = await Promise.all(
      Array.from({ length: LIMIT + 1 }, () => getResources(app, key)),
    );
    expect(countStatuses(responses)).toEqual({ 200: LIMIT, 429: 1 });
  });

  it('does not allow a double burst around a window boundary', async () => {
    // One early request, then 59 just before a window anchored on it would have reset.
    await setAdmissions(key, [WINDOW_SECONDS + 1, ...Array<number>(LIMIT - 1).fill(2)]);

    expect((await getResources(app, key)).status).toBe(200);
    expect((await getResources(app, key)).status).toBe(429);
  });

  it('does not extend the wait when a client keeps sending rejected requests', async () => {
    await setAdmissions(key, Array<number>(LIMIT).fill(30));
    const readState = () =>
      prisma.$queryRaw`
        SELECT admitted_at::text, xmin::text, xmax::text
        FROM api_key_rate_limits WHERE api_key_id = ${key.id}`;
    const before = await readState();

    for (let i = 0; i < 5; i += 1) {
      expect((await getResources(app, key)).status).toBe(429);
    }

    // xmin and xmax show that the row was neither rewritten nor locked.
    expect(await readState()).toEqual(before);
    const { lastUsedAt } = await prisma.apiKey.findUniqueOrThrow({ where: { id: key.id } });
    expect(lastUsedAt).toBeNull();
  });

  it('still records when a key was last used', async () => {
    expect((await getResources(app, key)).status).toBe(200);
    await vi.waitFor(async () => {
      const { lastUsedAt } = await prisma.apiKey.findUniqueOrThrow({ where: { id: key.id } });
      expect(lastUsedAt).not.toBeNull();
    });
  });

  it('keeps keys independent, even in the same workspace', async () => {
    const sibling = await createKey(tenant);
    const stranger = await createKey(await createTenant());
    await setAdmissions(key, Array<number>(LIMIT).fill(1));

    expect((await getResources(app, key)).status).toBe(429);
    expect((await getResources(app, sibling)).status).toBe(200);
    expect((await getResources(app, stranger)).status).toBe(200);
  });

  it('lets exactly 60 through when more arrive at once, across two instances', async () => {
    const secondApp = await createTestApp();
    try {
      const responses = await Promise.all(
        Array.from({ length: LIMIT + 30 }, (_, i) => getResources(i % 2 ? secondApp : app, key)),
      );
      expect(countStatuses(responses)).toEqual({ 200: LIMIT, 429: 30 });
      for (const response of responses.filter(({ status }) => status === 429)) {
        expect(response.headers['retry-after']).toMatch(/^[1-9]\d*$/);
      }
    } finally {
      await secondApp.close();
    }
  });

  it('answers 401 without using an allowance when the key is missing, unknown or revoked', async () => {
    await prisma.apiKey.update({ where: { id: key.id }, data: { revokedAt: new Date() } });
    const before = await prisma.apiKeyRateLimit.count();

    expect((await request(app.server).get('/public/v1/resources')).status).toBe(401);
    expect((await getResources(app, { id: '', secret: 'sw_live_unknown' })).status).toBe(401);
    expect((await getResources(app, key)).status).toBe(401);

    expect(await prisma.apiKeyRateLimit.count()).toBe(before);
  });

  it('does not affect the web app', async () => {
    await setAdmissions(key, Array<number>(LIMIT).fill(1));

    const responses = await Promise.all(
      Array.from({ length: LIMIT + 5 }, () =>
        request(app.server)
          .get('/api/resources')
          .set(authHeader(owner))
          .set('X-API-Key', key.secret),
      ),
    );
    expect(countStatuses(responses)).toEqual({ 200: LIMIT + 5 });
  });

  it('forgets the counter of a revoked key', async () => {
    expect((await getResources(app, key)).status).toBe(200);
    expect(await prisma.apiKeyRateLimit.count({ where: { apiKeyId: key.id } })).toBe(1);

    const revoked = await request(app.server)
      .delete(`/api/tenant/api-keys/${key.id}`)
      .set(authHeader(owner));
    expect(revoked.status).toBeLessThan(300);

    expect(await prisma.apiKeyRateLimit.count({ where: { apiKeyId: key.id } })).toBe(0);
  });

  it('keeps no more than 60 timestamps for a busy key', async () => {
    await setAdmissions(key, Array<number>(LIMIT).fill(WINDOW_SECONDS + 1));
    for (let i = 0; i < 3; i += 1) {
      expect((await getResources(app, key)).status).toBe(200);
    }

    const row = await prisma.apiKeyRateLimit.findUniqueOrThrow({ where: { apiKeyId: key.id } });
    expect(row.admittedAt).toHaveLength(LIMIT);
  });

  it('serves the request when the limiter itself fails', async () => {
    const query = vi.spyOn(prisma, '$queryRaw').mockRejectedValue(new Error('limiter is down'));
    expect((await getResources(app, key)).status).toBe(200);
    expect(query).toHaveBeenCalledOnce();
  });
});
