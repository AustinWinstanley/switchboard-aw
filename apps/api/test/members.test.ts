import type { Member, Tenant } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { authHeader, createMember, createTenant, createTestApp, resetDatabase } from './helpers';

describe('members', () => {
  let app: FastifyInstance;
  let tenant: Tenant;
  let member: Member;

  beforeAll(async () => {
    app = await createTestApp();
    await resetDatabase();
    tenant = await createTenant();
    member = await createMember(tenant, 'member', { creditBalance: 10 });
  });
  afterAll(async () => {
    await app.close();
  });

  it('is limited to admins', async () => {
    const response = await request(app.server).get('/api/members').set(authHeader(member));
    expect(response.status).toBe(403);
  });
});
