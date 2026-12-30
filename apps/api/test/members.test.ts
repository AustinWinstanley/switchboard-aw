import type { Member, Tenant } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/db';
import { assertAnotherActiveOwner } from '../src/services/ownerGuard';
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

describe('protecting workspace owners', () => {
  let app: FastifyInstance;
  let tenant: Tenant;
  let owner: Member;
  let secondOwner: Member;
  let admin: Member;

  beforeAll(async () => {
    app = await createTestApp();
    await resetDatabase();
  });
  beforeEach(async () => {
    tenant = await createTenant();
    owner = await createMember(tenant, 'owner');
    secondOwner = await createMember(tenant, 'owner');
    admin = await createMember(tenant, 'admin');
  });
  afterAll(async () => {
    await app.close();
  });

  function patch(actor: Member, target: Member, body: object) {
    return request(app.server).patch(`/api/members/${target.id}`).set(authHeader(actor)).send(body);
  }

  function activeOwners(): Promise<number> {
    return prisma.member.count({ where: { tenantId: tenant.id, role: 'owner', isActive: true } });
  }

  it.each([
    ['deactivate', { isActive: false }],
    ['demote', { role: 'member' }],
    ['rename', { name: 'Someone Else' }],
  ])('does not let an admin %s an owner', async (_action, body) => {
    const response = await patch(admin, owner, body);

    expect(response.status).toBe(403);
    expect(response.body.message).toBe("Only owners can change an owner's account");
    const after = await prisma.member.findUniqueOrThrow({ where: { id: owner.id } });
    expect(after).toEqual(owner);
  });

  it('does not let an admin reactivate an owner or make someone an owner', async () => {
    await prisma.member.update({ where: { id: secondOwner.id }, data: { isActive: false } });
    const member = await createMember(tenant, 'member');

    expect((await patch(admin, secondOwner, { isActive: true })).status).toBe(403);
    expect((await patch(admin, member, { role: 'owner' })).status).toBe(403);
    expect(await activeOwners()).toBe(1);
  });

  it('still lets an admin edit and deactivate other members', async () => {
    const member = await createMember(tenant, 'member');
    const response = await patch(admin, member, { name: 'New Name', isActive: false });
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ name: 'New Name', isActive: false });
  });

  it('lets an owner deactivate or demote another owner', async () => {
    const thirdOwner = await createMember(tenant, 'owner');
    expect((await patch(owner, secondOwner, { isActive: false })).status).toBe(200);
    expect((await patch(owner, thirdOwner, { role: 'admin' })).status).toBe(200);
    expect(await activeOwners()).toBe(1);
  });

  it('lets the only active owner demote an inactive one', async () => {
    await prisma.member.update({ where: { id: secondOwner.id }, data: { isActive: false } });
    expect((await patch(owner, secondOwner, { role: 'member' })).status).toBe(200);
    expect(await activeOwners()).toBe(1);
  });

  it('does not let an owner demote or deactivate themselves', async () => {
    expect((await patch(owner, owner, { role: 'member' })).status).toBe(400);
    expect((await patch(owner, owner, { isActive: false })).status).toBe(400);
  });

  it("does not reach another workspace's owner", async () => {
    const outsider = await createMember(await createTenant(), 'owner');
    expect((await patch(outsider, owner, { isActive: false })).status).toBe(404);
    expect(await activeOwners()).toBe(2);
  });

  it.each([
    ['demote', { role: 'member' }, { role: 'member' }],
    ['deactivate', { isActive: false }, { isActive: false }],
    ['demote and deactivate', { role: 'member' }, { isActive: false }],
  ])('keeps one owner when two %s each other at the same time', async (_action, first, second) => {
    for (let round = 0; round < 10; round += 1) {
      const [a, b] = await Promise.all([
        createMember(tenant, 'owner'),
        createMember(tenant, 'owner'),
      ]);
      await prisma.member.updateMany({
        where: { tenantId: tenant.id, id: { notIn: [a.id, b.id] } },
        data: { role: 'member' },
      });

      const responses = await Promise.all([patch(a, b, first), patch(b, a, second)]);

      expect(responses.filter(({ status }) => status === 200)).toHaveLength(1);
      expect(await activeOwners()).toBe(1);
    }
  });
});

describe('assertAnotherActiveOwner', () => {
  it('rejects the only active owner and accepts one of several', async () => {
    await resetDatabase();
    const tenant = await createTenant();
    const owner = await createMember(tenant, 'owner');
    await createMember(tenant, 'owner', { isActive: false });
    await createMember(await createTenant(), 'owner');
    const check = () => prisma.$transaction((tx) => assertAnotherActiveOwner(tx, owner));

    await expect(check()).rejects.toMatchObject({
      statusCode: 400,
      message: 'A workspace must keep at least one owner',
    });

    await createMember(tenant, 'owner');
    await expect(check()).resolves.toBeUndefined();
  });
});
