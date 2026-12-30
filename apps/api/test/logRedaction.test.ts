import { inspect } from 'node:util';
import type { Member, Tenant } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import nodemailer from 'nodemailer';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app';
import { prisma } from '../src/db';
import { loggerOptions, redactUrl } from '../src/lib/logging';
import { authHeader, createMember, createTenant, resetDatabase } from './helpers';

describe('redactUrl', () => {
  it.each([
    ['/api/members', '/api/members'],
    [
      '/api/members?search=Jane%20Doe&sort=name&page=2',
      '/api/members?search=[redacted]&sort=name&page=2',
    ],
    ['/api/members?search=jane+doe&search=x', '/api/members?search=[redacted]&search=[redacted]'],
    ['/api/members?search=&page=1', '/api/members?search=&page=1'],
    [
      '/api/admin/bookings?from=2026-10-05&to=2026-10-09&memberId=abc&status=confirmed',
      '/api/admin/bookings?from=2026-10-05&to=2026-10-09&memberId=abc&status=confirmed',
    ],
    // Nobody has said that these are safe to log.
    ['/api/members?nickname=Jane', '/api/members?nickname=[redacted]'],
    ['/api/members?%73earch=Jane', '/api/members?[redacted]'],
    ['/api/members?jane@example.com', '/api/members?[redacted]'],
    ['/api/members?jane', '/api/members?[redacted]'],
    ['/api/members?search=a?b=c', '/api/members?search=[redacted]'],
    ['/api/members/jane.doe@example.com?page=1', '/api/members/[email]?page=1'],
    ['/api/members/jane.doe%40example.com', '/api/members/[email]'],
  ])('%s', (url, expected) => {
    expect(redactUrl(url)).toBe(expected);
  });
});

describe('personal data in the logs', () => {
  let app: FastifyInstance;
  let tenant: Tenant;
  let admin: Member;
  let requestLog = '';
  const consoleError = vi.spyOn(console, 'error');

  /** Everything written by the request logger and by console.error. */
  const logged = () =>
    requestLog + consoleError.mock.calls.map((args) => inspect(args, { depth: null })).join('\n');

  /** What a mail server answers when it does not know the address. */
  function rejectAllMail() {
    const sendMail = vi.fn(async ({ to }: { to: string }) => {
      const inner = Object.assign(new Error(`Recipient command failed: 550 <${to}> unknown`), {
        recipient: to,
      });
      throw Object.assign(
        new Error(`Can't send mail - all recipients were rejected: 550 <${to}> unknown`),
        {
          code: 'EENVELOPE',
          command: 'RCPT TO',
          responseCode: 550,
          response: `550 <${to}> unknown`,
          rejected: [to],
          rejectedErrors: [inner],
        },
      );
    });
    vi.spyOn(nodemailer, 'createTransport').mockReturnValue({ sendMail } as never);
    return sendMail;
  }

  beforeAll(async () => {
    // Before the first message, because the mailer keeps its transport.
    rejectAllMail();
    app = await buildApp({
      logger: {
        ...loggerOptions({ level: 'info', pretty: false }),
        stream: { write: (line: string) => void (requestLog += line) },
      },
    });
    await app.ready();
  });
  beforeEach(async () => {
    await resetDatabase();
    tenant = await createTenant();
    admin = await createMember(tenant, 'admin');
    requestLog = '';
    consoleError.mockReset();
  });
  afterEach(() => {
    consoleError.mockReset();
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    await app.close();
  });

  it('leaves out what was searched for and keeps the rest of the URL', async () => {
    const response = await request(app.server)
      .get('/api/members?search=jane.zyxwvut%40example.com&sort=email&page=1')
      .set(authHeader(admin));

    expect(response.status).toBe(200);
    expect(logged()).not.toMatch(/zyxwvut/i);
    const incoming = requestLog
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
      .find(({ msg }) => msg === 'incoming request');
    expect(incoming.req).toMatchObject({
      method: 'GET',
      url: '/api/members?search=[redacted]&sort=email&page=1',
      remoteAddress: expect.any(String),
    });
  });

  it('leaves out the address when a message is refused, and keeps the reason', async () => {
    const response = await request(app.server)
      .post('/api/members')
      .set(authHeader(admin))
      .send({ email: 'jane.zyxwvut@example.com', name: 'Jane', password: 'a-long-password' });

    expect(response.status).toBe(201);
    expect(logged()).toMatch(/Failed to send welcome email/);
    expect(logged()).toMatch(/550/);
    expect(logged()).toMatch(/EENVELOPE/);
    expect(logged()).not.toMatch(/zyxwvut/i);
    // Admins still see the full reason under Settings.
    const [entry] = await prisma.emailLog.findMany();
    expect(entry?.error).toContain('jane.zyxwvut@example.com');
  });
});
