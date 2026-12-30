import { Prisma, PrismaClient } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { prisma } from '../src/db';

describe('when the database cannot be reached in time', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildApp();
    app.get<{ Params: { code: string } }>('/fails/:code', async (req) => {
      throw new Prisma.PrismaClientKnownRequestError('Unable to start a transaction', {
        code: req.params.code,
        clientVersion: 'test',
      });
    });
    await app.ready();
  });
  afterAll(async () => {
    await app.close();
  });

  it.each(['P2024', 'P2028'])('answers %s with a 503 that says when to retry', async (code) => {
    const response = await request(app.server).get(`/fails/${code}`);

    expect(response.status).toBe(503);
    expect(response.headers['retry-after']).toBe('1');
    expect(response.body).toEqual({
      statusCode: 503,
      error: 'Service Unavailable',
      message: 'The service is busy. Please try again in a moment.',
    });
  });

  it('keeps answering other database errors with a 500', async () => {
    const response = await request(app.server).get('/fails/P2010');

    expect(response.status).toBe(500);
    expect(response.headers['retry-after']).toBeUndefined();
    expect(response.body.message).toBe('Something went wrong');
  });
});

describe('when Postgres has no connections left', () => {
  // Postgres reports a role that is over its own limit with the same error code as a full server,
  // so this gets the real error from Prisma without using up a server that others share.
  const role = `one_connection_${process.pid}`;
  let app: FastifyInstance;
  let limited: PrismaClient;
  let clients: PrismaClient[] = [];

  beforeAll(async () => {
    app = await buildApp();
    app.get('/model', () => limited.tenant.count());
    app.get('/raw', () => limited.$queryRaw`SELECT 1 AS one`);
    app.get('/transaction', () =>
      limited.$transaction(async (tx) => tx.$queryRaw`SELECT 1 AS one`),
    );
    await app.ready();
    await prisma.$executeRawUnsafe(
      `CREATE ROLE ${role} LOGIN PASSWORD 'test-only' CONNECTION LIMIT 1`,
    );
  });
  afterAll(async () => {
    await prisma.$executeRawUnsafe(`DROP ROLE ${role}`);
    await app.close();
  });

  /** Postgres closes a connection a moment after the client leaves. */
  async function untilNoneOpen() {
    const open = () =>
      prisma.$queryRaw`SELECT pid FROM pg_stat_activity WHERE usename = ${role}`.then(
        (rows) => (rows as unknown[]).length,
      );
    await expect.poll(open, { timeout: 5000 }).toBe(0);
  }
  afterEach(async () => {
    await Promise.all(clients.map((client) => client.$disconnect()));
    clients = [];
    await untilNoneOpen();
  });

  function connect(): PrismaClient {
    const url = new URL(process.env.DATABASE_URL as string);
    url.username = role;
    url.password = 'test-only';
    url.searchParams.set('connection_limit', '5');
    const client = new PrismaClient({ datasourceUrl: url.toString(), log: [] });
    clients.push(client);
    return client;
  }

  /** Runs the check while `holder` keeps the role's only connection busy. */
  async function whileFull(holder: PrismaClient, check: () => Promise<void>): Promise<void> {
    await holder.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 AS one`;
      await check();
    });
  }

  async function expectBusy(path: string) {
    const response = await request(app.server).get(path);
    expect({ status: response.status, retryAfter: response.headers['retry-after'] }).toEqual({
      status: 503,
      retryAfter: '1',
    });
  }

  const paths = ['/model', '/raw', '/transaction'];

  it.each(paths)('answers %s with a 503 on a server that is already running', async (path) => {
    limited = connect();
    await whileFull(limited, () => expectBusy(path));
  });

  it.each(paths)('answers %s with a 503 on a server that has just started', async (path) => {
    const holder = connect();
    limited = connect();
    await whileFull(holder, () => expectBusy(path));
  });

  it('works again as soon as a connection is free', async () => {
    const holder = connect();
    limited = connect();
    await whileFull(holder, () => expectBusy('/raw'));
    await holder.$disconnect();
    await untilNoneOpen();

    expect((await request(app.server).get('/raw')).status).toBe(200);
  });
});
