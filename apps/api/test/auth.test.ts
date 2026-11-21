import type { Member, Tenant } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_PASSWORD, createMember, createTenant, createTestApp, resetDatabase } from './helpers';

describe('auth', () => {
  let app: FastifyInstance;
  let tenant: Tenant;
  let member: Member;

  beforeAll(async () => {
    app = await createTestApp();
    await resetDatabase();
    tenant = await createTenant();
    member = await createMember(tenant, 'member');
  });
  afterAll(async () => {
    await app.close();
  });

  it('logs in with a valid email and password', async () => {
    const response = await request(app.server)
      .post('/api/auth/login')
      .send({ email: member.email, password: TEST_PASSWORD });

    expect(response.status).toBe(200);
    expect(response.body.token).toEqual(expect.any(String));
    expect(response.body.user).toMatchObject({ id: member.id, role: 'member', creditBalance: 100 });
    expect(response.body.tenant.timezone).toBe('America/New_York');
  });

  it('rejects a wrong password', async () => {
    const response = await request(app.server)
      .post('/api/auth/login')
      .send({ email: member.email, password: 'not-the-password' });

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('requires a token for /auth/me', async () => {
    const response = await request(app.server).get('/api/auth/me');
    expect(response.status).toBe(401);
  });
});
