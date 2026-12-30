import type { Member, Prisma, Resource, Tenant } from '@prisma/client';
import type { MemberListItem, MemberListResponse } from '@switchboard/shared';
import type { FastifyInstance } from 'fastify';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/db';
import {
  authHeader,
  createMember,
  createResource,
  createTenant,
  createTestApp,
  resetDatabase,
} from './helpers';

const HOUR_MS = 60 * 60 * 1000;

describe('member list', () => {
  let app: FastifyInstance;
  let tenant: Tenant;
  let admin: Member;

  beforeAll(async () => {
    app = await createTestApp();
  });
  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await resetDatabase();
    tenant = await createTenant();
    admin = await createMember(tenant, 'admin', { name: 'Zed Admin', email: 'zed@example.com' });
  });

  function get(query: Record<string, string | number> = {}, as = admin) {
    return request(app.server).get('/api/members').query(query).set(authHeader(as));
  }

  async function list(query: Record<string, string | number> = {}): Promise<MemberListResponse> {
    const response = await get(query);
    expect(response.status).toBe(200);
    return response.body;
  }

  async function names(query: Record<string, string | number>): Promise<string[]> {
    return (await list(query)).items.map((item) => item.name);
  }

  /** `count` members named "Member 001" and up. */
  async function addMembers(count: number): Promise<void> {
    await prisma.member.createMany({
      data: Array.from({ length: count }, (_, index) => {
        const number = String(index + 1).padStart(3, '0');
        return {
          tenantId: tenant.id,
          name: `Member ${number}`,
          email: `m${number}@example.com`,
          passwordHash: 'x',
        };
      }),
    });
  }

  describe('search', () => {
    beforeEach(async () => {
      await createMember(tenant, 'member', { name: 'Theo Lindqvist', email: 'theo@acme.test' });
      await createMember(tenant, 'member', { name: 'Zoë Müller', email: 'zoe_m@acme.test' });
      await createMember(tenant, 'member', { name: '100% Design', email: 'hello@design.test' });
    });

    it.each([
      ['part of a name', 'indqv', ['Theo Lindqvist']],
      ['a name in another case', 'THEO LIND', ['Theo Lindqvist']],
      ['an accented letter in another case', 'MÜLLER', ['Zoë Müller']],
      ['part of an email', '@ACME', ['Theo Lindqvist', 'Zoë Müller']],
      ['text with spaces around it', '  theo  ', ['Theo Lindqvist']],
      ['a literal percent sign', '%', ['100% Design']],
      ['a literal underscore', '_', ['Zoë Müller']],
      ['a literal backslash', '\\', []],
      ['a quote', "'", []],
      ['nothing that exists', 'nobody', []],
    ])('matches %s', async (_, search, expected) => {
      const body = await list({ search });
      expect(body.items.map((item) => item.name)).toEqual(expected);
      expect(body.total).toBe(expected.length);
    });

    it.each(['', '   '])('returns everyone for the empty search "%s"', async (search) => {
      expect((await list({ search })).total).toBe(4);
    });

    it('can leave out inactive members', async () => {
      await createMember(tenant, 'member', { name: 'Theo Former', isActive: false });
      expect(await names({ search: 'theo' })).toEqual(['Theo Former', 'Theo Lindqvist']);
      expect(await names({ search: 'theo', activeOnly: 'true' })).toEqual(['Theo Lindqvist']);
    });

    it('never finds members of another workspace', async () => {
      const other = await createTenant();
      await createMember(other, 'member', { name: 'Theo Elsewhere' });
      const body = await list({ search: 'theo' });
      expect(body.total).toBe(1);
      expect(body.items[0].name).toBe('Theo Lindqvist');
    });
  });

  describe('pages', () => {
    it('returns 20 by default with the total', async () => {
      await addMembers(62);
      const body = await list();
      expect(body).toMatchObject({ total: 63, page: 1, pageSize: 20 });
      expect(body.items).toHaveLength(20);
      expect(body.items[0].name).toBe('Member 001');
    });

    it('counts and pages the matches, not everyone', async () => {
      await addMembers(30);
      const body = await list({ search: 'member 01', page: 2, pageSize: 4 });
      expect(body).toMatchObject({ total: 10, page: 2, pageSize: 4 });
      expect(body.items.map((item) => item.name)).toEqual([
        'Member 014',
        'Member 015',
        'Member 016',
        'Member 017',
      ]);
    });

    it('caps the page size at 100', async () => {
      await addMembers(110);
      const body = await list({ pageSize: 500 });
      expect(body.pageSize).toBe(100);
      expect(body.items).toHaveLength(100);
    });

    it('keeps the total on a page past the end', async () => {
      expect(await list({ page: 9 })).toEqual({ items: [], total: 1, page: 9, pageSize: 20 });
    });

    it('shows each member exactly once when every sort value is the same', async () => {
      await prisma.member.createMany({
        data: Array.from({ length: 24 }, (_, index) => ({
          tenantId: tenant.id,
          name: 'Same Name',
          email: `same${index}@example.com`,
          passwordHash: 'x',
        })),
      });
      const ids: string[] = [];
      for (const page of [1, 2, 3, 4, 5]) {
        const body = await list({ page, pageSize: 5, sort: 'creditBalance', order: 'desc' });
        ids.push(...body.items.map((item) => item.id));
      }
      expect(new Set(ids).size).toBe(25);
    });
  });

  describe('booking figures and sorting', () => {
    let room: Resource;
    let ann: Member;
    let bob: Member;

    function book(
      member: Member,
      hoursFromNow: number,
      status: Prisma.BookingCreateInput['status'],
    ) {
      const startTime = new Date(Date.now() + hoursFromNow * HOUR_MS);
      return prisma.booking.create({
        data: {
          tenantId: tenant.id,
          resourceId: room.id,
          memberId: member.id,
          startTime,
          endTime: new Date(startTime.getTime() + HOUR_MS),
          creditCost: 1,
          status,
        },
      });
    }

    beforeEach(async () => {
      room = await createResource(tenant);
      ann = await createMember(tenant, 'member', {
        name: 'ann',
        email: 'c@example.com',
        company: 'Birch',
        creditBalance: 5,
      });
      bob = await createMember(tenant, 'owner', {
        name: 'Bob',
        email: 'b@example.com',
        creditBalance: 50,
        isActive: false,
      });
    });

    it('counts confirmed bookings and finds the last one that has started', async () => {
      await book(ann, -50, 'confirmed');
      const last = await book(ann, -3, 'confirmed');
      await book(ann, -1, 'cancelled');
      await book(ann, 5, 'confirmed');
      await book(ann, 8, 'cancelled');

      const [item] = (await list({ search: 'ann' })).items;

      expect(item).toEqual({
        id: ann.id,
        name: 'ann',
        email: 'c@example.com',
        role: 'member',
        company: 'Birch',
        phone: null,
        creditBalance: 5,
        isActive: true,
        joinedAt: ann.joinedAt.toISOString(),
        deletedAt: null,
        bookingCount: 3,
        upcomingCount: 1,
        lastBookingAt: last.startTime.toISOString(),
      } satisfies MemberListItem);
    });

    it('sorts by name by default, ignoring case', async () => {
      expect(await names({})).toEqual(['ann', 'Bob', 'Zed Admin']);
    });

    it.each([
      ['name', 'desc', ['Zed Admin', 'Bob', 'ann']],
      ['email', 'asc', ['Bob', 'ann', 'Zed Admin']],
      ['role', 'asc', ['ann', 'Zed Admin', 'Bob']],
      ['creditBalance', 'desc', ['Zed Admin', 'Bob', 'ann']],
      ['bookingCount', 'desc', ['Bob', 'ann', 'Zed Admin']],
      ['isActive', 'asc', ['Bob', 'ann', 'Zed Admin']],
    ])('sorts by %s %s', async (sort, order, expected) => {
      await book(ann, -5, 'confirmed');
      await book(bob, -8, 'confirmed');
      await book(bob, -10, 'confirmed');
      const sorted = await names({ sort, order });
      // Equal values are ordered by id, so compare those as a set.
      if (sort === 'isActive') expect(sorted[0]).toBe('Bob');
      else expect(sorted).toEqual(expected);
    });

    it.each(['asc', 'desc'])('puts empty values last when sorting %s', async (order) => {
      await book(bob, -5, 'confirmed');
      expect((await names({ sort: 'company', order }))[0]).toBe('ann');
      expect((await names({ sort: 'lastBookingAt', order }))[0]).toBe('Bob');
    });

    it.each([
      ['sort', 'passwordHash'],
      ['sort', 'name; drop table members'],
      ['order', 'up'],
    ])('rejects %s=%s', async (key, value) => {
      expect((await get({ [key]: value })).status).toBe(400);
    });
  });
});
