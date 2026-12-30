import type { Member, Tenant } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/db';
import {
  authHeader,
  createMember,
  createTenant,
  createTestApp,
  creditTotals,
  resetDatabase,
} from './helpers';

describe('adjusting credits', () => {
  let app: FastifyInstance;
  let tenant: Tenant;
  let admin: Member;
  let member: Member;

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
    member = await createMember(tenant, 'member', { name: 'Robin Vale', creditBalance: 10 });
  });

  async function adjust(amount: number, type = 'adjustment') {
    return request(app.server)
      .post(`/api/members/${member.id}/credits`)
      .set(authHeader(admin))
      .send({ amount, type, note: 'Correction' });
  }

  it('adds credits and records who did it', async () => {
    const response = await adjust(5, 'purchase');

    expect(response.status).toBeLessThan(300);
    expect(response.body.member.creditBalance).toBe(15);
    expect(await creditTotals(member.id)).toEqual({ balance: 15, ledger: 15 });
    const entry = await prisma.creditLedger.findFirst({
      where: { memberId: member.id, note: 'Correction' },
    });
    expect(entry).toMatchObject({ amount: 5, type: 'purchase', createdById: admin.id });
  });

  it('can remove exactly the whole balance', async () => {
    const response = await adjust(-10);

    expect(response.status).toBeLessThan(300);
    expect(await creditTotals(member.id)).toEqual({ balance: 0, ledger: 0 });
  });

  it('refuses to remove more than the balance and changes nothing', async () => {
    const response = await adjust(-11);

    expect(response.status).toBe(400);
    expect(response.body.message).toBe('Cannot remove 11 credits; Robin Vale only has 10');
    expect(await creditTotals(member.id)).toEqual({ balance: 10, ledger: 10 });
  });

  it('never goes below zero when deductions arrive together', async () => {
    const responses = await Promise.all(Array.from({ length: 8 }, () => adjust(-4)));

    const statuses = responses.map((response) => response.status);
    expect(statuses.filter((status) => status < 300)).toHaveLength(2);
    expect(statuses.filter((status) => status === 400)).toHaveLength(6);
    expect(await creditTotals(member.id)).toEqual({ balance: 2, ledger: 2 });
  });
});
