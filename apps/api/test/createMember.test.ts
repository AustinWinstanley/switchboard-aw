import type { Member, Tenant } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { prisma } from '../src/db';
import * as mailer from '../src/mail/mailer';
import { authHeader, createMember, createTenant, createTestApp, resetDatabase } from './helpers';

describe('creating a member', () => {
  let app: FastifyInstance;
  let tenant: Tenant;
  let admin: Member;

  beforeAll(async () => {
    app = await createTestApp();
    await resetDatabase();
    tenant = await createTenant();
    admin = await createMember(tenant, 'admin');
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  afterAll(async () => {
    await app.close();
  });

  function create(email: string, initialCredits: number) {
    return request(app.server)
      .post('/api/members')
      .set(authHeader(admin))
      .send({ email, name: 'New Person', password: 'a-long-password', initialCredits });
  }

  function findWithLedger(email: string) {
    return prisma.member.findUnique({ where: { email }, include: { ledgerEntries: true } });
  }

  it('records the opening balance in the credit history', async () => {
    const response = await create('opening@example.com', 25);

    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({ email: 'opening@example.com', creditBalance: 25 });
    const member = await findWithLedger('opening@example.com');
    expect(member?.creditBalance).toBe(25);
    expect(member?.ledgerEntries).toEqual([
      expect.objectContaining({
        tenantId: tenant.id,
        amount: 25,
        type: 'purchase',
        note: 'Starting balance',
        createdById: admin.id,
      }),
    ]);
  });

  it('writes no credit history without an opening balance', async () => {
    const response = await create('empty@example.com', 0);

    expect(response.status).toBe(201);
    expect(response.body.creditBalance).toBe(0);
    expect((await findWithLedger('empty@example.com'))?.ledgerEntries).toEqual([]);
  });

  it('leaves no member behind and sends no email when the credit history cannot be written', async () => {
    const sendMail = vi.spyOn(mailer, 'sendMail');
    // Make the database itself refuse the ledger row.
    await prisma.$executeRaw`
      ALTER TABLE credit_ledger ADD CONSTRAINT test_refuse_opening_balance
      CHECK (note IS DISTINCT FROM 'Starting balance') NOT VALID`;
    try {
      expect((await create('half-made@example.com', 25)).status).toBe(500);
    } finally {
      await prisma.$executeRaw`
        ALTER TABLE credit_ledger DROP CONSTRAINT test_refuse_opening_balance`;
    }

    expect(await findWithLedger('half-made@example.com')).toBeNull();
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('answers 409 when the email is taken, also for simultaneous requests', async () => {
    const responses = await Promise.all(
      Array.from({ length: 5 }, () => create('popular@example.com', 25)),
    );
    responses.push(await create('popular@example.com', 25));

    expect(responses.map(({ status }) => status).sort()).toEqual([201, 409, 409, 409, 409, 409]);
    for (const { body } of responses.filter(({ status }) => status === 409)) {
      expect(body).toEqual({
        statusCode: 409,
        error: 'Conflict',
        message: 'A member with that email already exists',
      });
    }
    expect((await findWithLedger('popular@example.com'))?.ledgerEntries).toHaveLength(1);
  });

  it('sends the welcome email after the member is saved, and survives a mail failure', async () => {
    let savedWhenSending: Awaited<ReturnType<typeof findWithLedger>> = null;
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const sendMail = vi.spyOn(mailer, 'sendMail').mockImplementation(async (message) => {
      // A separate connection, so it only sees committed data.
      savedWhenSending = await findWithLedger(message.to);
      throw new Error('mail server is down');
    });

    const response = await create('unreachable@example.com', 25);

    expect(response.status).toBe(201);
    expect(response.body.creditBalance).toBe(25);
    expect(sendMail).toHaveBeenCalledOnce();
    expect(savedWhenSending).toMatchObject({ creditBalance: 25, ledgerEntries: [{ amount: 25 }] });
  });
});
