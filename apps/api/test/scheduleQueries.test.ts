import type { Member, Resource, Tenant } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { prisma } from '../src/db';
import {
  authHeader,
  createMember,
  createResource,
  createTenant,
  createTestApp,
  resetDatabase,
} from './helpers';

const queries = vi.hoisted(() => ({ count: 0 }));

// The same client as the app's, but it reports each SQL statement it sends.
vi.mock('../src/db', async () => {
  const { PrismaClient } = await import('@prisma/client');
  const client = new PrismaClient({ log: [{ emit: 'event', level: 'query' }] });
  client.$on('query', () => {
    queries.count += 1;
  });
  return { prisma: client };
});

const WEEK_START = '2027-07-05';

/*
 * SW-113: these pages once ran a query for every booking the resource had ever had, so they
 * slowed down as history grew. The number of queries must not depend on how much data there is.
 */
describe('queries needed to show a schedule', () => {
  let app: FastifyInstance;
  let tenant: Tenant;
  let member: Member;
  let desk: Resource;

  beforeAll(async () => {
    app = await createTestApp();
    await resetDatabase();
    tenant = await createTenant({ timezone: 'Europe/London' });
    member = await createMember(tenant, 'member');
    desk = await createResource(tenant);
  });
  afterAll(async () => {
    await app.close();
  });

  /** An hour a day from the start of the week for each resource, each for a different member. */
  async function addBookings(resources: Resource[], days: number): Promise<void> {
    const members = await Promise.all(
      Array.from({ length: 5 }, () => createMember(tenant, 'member')),
    );
    await prisma.booking.createMany({
      data: resources.flatMap((resource) =>
        Array.from({ length: days }, (_, day) => ({
          tenantId: tenant.id,
          resourceId: resource.id,
          memberId: members[day % members.length].id,
          startTime: new Date(Date.UTC(2027, 6, 5 + day, 10)),
          endTime: new Date(Date.UTC(2027, 6, 5 + day, 11)),
          creditCost: 1,
        })),
      ),
    });
  }

  async function queriesFor(path: string): Promise<number> {
    queries.count = 0;
    const response = await request(app.server).get(path).set(authHeader(member));
    expect(response.status).toBe(200);
    // Events are delivered just after the query finishes.
    await new Promise((resolve) => setTimeout(resolve, 50));
    return queries.count;
  }

  it('does not grow with bookings, members or resources', async () => {
    const paths = [
      '/api/resources',
      `/api/resources/${desk.id}/calendar?weekStart=${WEEK_START}`,
      `/api/resources/${desk.id}/availability?date=${WEEK_START}`,
      `/api/resources/${desk.id}/availability/week?weekStart=${WEEK_START}`,
    ];
    await addBookings([desk], 1);
    const before = [];
    for (const path of paths) before.push(await queriesFor(path));
    // Guards against a counter that has stopped counting.
    expect(Math.min(...before)).toBeGreaterThan(0);

    const more = await Promise.all(Array.from({ length: 4 }, () => createResource(tenant)));
    await prisma.booking.deleteMany();
    await addBookings([desk, ...more], 60);

    const after = [];
    for (const path of paths) after.push(await queriesFor(path));
    expect(after).toEqual(before);
  });
});
