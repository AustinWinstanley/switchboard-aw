import type { Member } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '../src/db';
import { recordLoginFailure } from '../src/services/loginThrottle';
import { TEST_PASSWORD, createMember, createTenant, createTestApp, resetDatabase } from './helpers';

const LIMIT = 10;
const WINDOW_SECONDS = 15 * 60;

describe('failed sign-ins', () => {
  let app: FastifyInstance;
  let secondApp: FastifyInstance;
  let member: Member;

  beforeAll(async () => {
    app = await createTestApp();
    secondApp = await createTestApp();
  });
  beforeEach(async () => {
    await resetDatabase();
    member = await createMember(await createTenant(), 'member');
  });
  afterAll(async () => {
    await app.close();
    await secondApp.close();
  });

  async function login(email: string, password: string, on = app) {
    return request(on.server).post('/api/auth/login').send({ email, password });
  }

  async function fail(times: number, email = member.email) {
    for (let i = 0; i < times; i += 1) {
      expect((await login(email, 'wrong')).status).toBe(401);
    }
  }

  /** Moves everything recorded into the past, as if that much time had gone by. */
  const letTimePass = (seconds: number) =>
    prisma.$executeRaw`
      UPDATE login_failures SET expires_at = expires_at - make_interval(secs => ${seconds}::float8)`;

  it('are refused after 10, even with the right password', async () => {
    await fail(LIMIT);

    for (const password of ['wrong', TEST_PASSWORD]) {
      const response = await login(member.email, password);
      expect(response.status).toBe(429);
      expect(response.body).toEqual({
        statusCode: 429,
        error: 'Too Many Requests',
        message: 'Too many failed sign-in attempts. Try again in 15 minutes',
      });
      expect(response.headers['retry-after']).toMatch(/^[1-9]\d*$/);
      expect(Number(response.headers['retry-after'])).toBeLessThanOrEqual(WINDOW_SECONDS);
    }
  });

  it('are allowed again after Retry-After, and refused attempts do not extend the wait', async () => {
    await fail(LIMIT);
    await letTimePass(WINDOW_SECONDS - 30);
    await login(member.email, 'wrong');
    const refused = await login(member.email, TEST_PASSWORD);
    expect(refused.status).toBe(429);
    expect(refused.body.message).toBe('Too many failed sign-in attempts. Try again in 1 minute');
    const retryAfter = Number(refused.headers['retry-after']);
    expect(retryAfter).toBeLessThanOrEqual(30);

    await letTimePass(retryAfter);

    expect((await login(member.email, TEST_PASSWORD)).status).toBe(200);
    await fail(LIMIT);
    expect((await login(member.email, 'wrong')).status).toBe(429);
  });

  it('are the only thing counted', async () => {
    await fail(LIMIT - 1);
    const responses = await Promise.all(
      Array.from({ length: LIMIT * 2 }, () => login(member.email, TEST_PASSWORD)),
    );
    expect(new Set(responses.map(({ status }) => status))).toEqual(new Set([200]));
  });

  it('are counted per address, however it is typed', async () => {
    const colleague = await createMember(await createTenant(), 'member');
    await fail(LIMIT - 1);
    await fail(1, `  ${member.email.toUpperCase()} `);

    expect((await login(member.email, TEST_PASSWORD)).status).toBe(429);
    expect((await login(colleague.email, TEST_PASSWORD)).status).toBe(200);
  });

  it('look the same for an address with no account', async () => {
    const outcome = async (email: string) => {
      const responses = [];
      for (let i = 0; i <= LIMIT; i += 1) responses.push(await login(email, 'wrong'));
      return responses.map(({ status, body }) => ({ status, body }));
    };
    expect(await outcome('nobody@example.com')).toEqual(await outcome(member.email));
  });

  it('reveal at most 10 answers when many guesses arrive at once, on two instances', async () => {
    const responses = await Promise.all(
      Array.from({ length: 40 }, (_, i) => login(member.email, 'wrong', i % 2 ? secondApp : app)),
    );
    const refused = responses.filter(({ status }) => status === 429);
    expect(responses.filter(({ status }) => status === 401)).toHaveLength(LIMIT);
    expect(refused).toHaveLength(30);
    expect((await login(member.email, TEST_PASSWORD)).status).toBe(429);
  });

  it('stop a correct guess that was already being checked when the limit was reached', async () => {
    const { correct } = await prisma.$transaction(async (tx) => {
      // Holds the sign-in between its first look at the limit and the password check.
      await tx.$executeRaw`LOCK TABLE members IN ACCESS EXCLUSIVE MODE`;
      const correct = login(member.email, TEST_PASSWORD);
      await vi.waitFor(async () => {
        const waiting = await tx.$queryRaw<unknown[]>`
          SELECT 1 FROM pg_locks WHERE relation = 'members'::regclass AND NOT granted`;
        expect(waiting).toHaveLength(1);
      });
      for (let i = 0; i < LIMIT; i += 1) await recordLoginFailure(member.email);
      return { correct };
    });
    expect((await correct).status).toBe(429);
  });

  it('do not reveal that a deactivated account had the right password once refused', async () => {
    await prisma.member.update({ where: { id: member.id }, data: { isActive: false } });
    expect((await login(member.email, TEST_PASSWORD)).status).toBe(403);
    await fail(LIMIT);
    expect((await login(member.email, TEST_PASSWORD)).status).toBe(429);
  });

  it('are stored without the address, and removed once they expire', async () => {
    await fail(2);
    await fail(1, 'nobody@example.com');
    const rows = await prisma.loginFailure.findMany();
    expect(rows).toHaveLength(2);
    expect(JSON.stringify(rows)).not.toContain('example.com');

    await letTimePass(WINDOW_SECONDS + 1);
    await fail(1, 'someone.else@example.com');

    expect(await prisma.loginFailure.count()).toBe(1);
  });
});
