import type { Member, Resource, Tenant } from '@prisma/client';
import type { Role } from '@switchboard/shared';
import bcrypt from 'bcryptjs';
import type { FastifyInstance } from 'fastify';
import { expect } from 'vitest';
import { buildApp } from '../src/app';
import { prisma } from '../src/db';
import { signToken } from '../src/lib/tokens';

export const TEST_PASSWORD = 'correct-horse-battery';
const passwordHash = bcrypt.hashSync(TEST_PASSWORD, 4);

let counter = 0;
function unique(prefix: string): string {
  counter += 1;
  return `${prefix}-${Date.now().toString(36)}-${counter}`;
}

export async function createTestApp(): Promise<FastifyInstance> {
  const app = await buildApp();
  await app.ready();
  return app;
}

export async function resetDatabase(): Promise<void> {
  await prisma.$executeRawUnsafe(
    'TRUNCATE TABLE login_failures, email_log, invoice_line_items, invoices, credit_ledger, bookings, api_key_rate_limits, api_keys, resources, members, tenants CASCADE',
  );
}

export async function createTenant(overrides: Partial<Tenant> = {}): Promise<Tenant> {
  const slug = unique('tenant');
  return prisma.tenant.create({
    data: {
      name: 'Test Workspace',
      slug,
      timezone: 'America/New_York',
      currency: 'USD',
      contactEmail: `${slug}@example.com`,
      invoicePrefix: 'TST',
      taxRate: 0.1,
      taxLabel: 'Tax',
      platformFee: 100,
      ...overrides,
    },
  });
}

export async function createMember(
  tenant: Tenant,
  role: Role = 'member',
  overrides: Partial<Member> = {},
): Promise<Member> {
  const handle = unique(role);
  const creditBalance = overrides.creditBalance ?? 100;
  const member = await prisma.member.create({
    data: {
      tenantId: tenant.id,
      email: `${handle}@example.com`,
      name: `Test ${role}`,
      role,
      passwordHash,
      ...overrides,
      creditBalance,
    },
  });
  if (creditBalance > 0) {
    await prisma.creditLedger.create({
      data: { tenantId: tenant.id, memberId: member.id, amount: creditBalance, type: 'purchase' },
    });
  }
  return member;
}

export async function createResource(
  tenant: Tenant,
  overrides: Partial<Resource> = {},
): Promise<Resource> {
  return prisma.resource.create({
    data: {
      tenantId: tenant.id,
      name: unique('Room'),
      type: 'room',
      capacity: 8,
      hourlyCreditCost: 4,
      hourlyRate: 40,
      availableFrom: 8,
      availableUntil: 20,
      ...overrides,
    },
  });
}

export function authHeader(member: Member): { authorization: string } {
  const token = signToken({ sub: member.id, tenantId: member.tenantId, role: member.role });
  return { authorization: `Bearer ${token}` };
}

/** A UTC instant for the given New York wall-clock hour, `daysAhead` days from now (winter offset). */
export function nyTime(daysAhead: number, hour: number, minute = 0): string {
  const base = new Date();
  base.setUTCDate(base.getUTCDate() + daysAhead);
  const day = base.toISOString().slice(0, 10);
  const probe = new Date(`${day}T12:00:00Z`);
  const offsetHours =
    12 -
    Number(
      new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/New_York',
        hour: 'numeric',
        hourCycle: 'h23',
      }).format(probe),
    );
  const utc = new Date(`${day}T00:00:00Z`);
  utc.setUTCHours(hour + offsetHours, minute, 0, 0);
  return utc.toISOString();
}

/** A member's stored balance next to the sum of their ledger. The two must always match. */
export async function creditTotals(memberId: string): Promise<{ balance: number; ledger: number }> {
  const [member, ledger] = await Promise.all([
    prisma.member.findUniqueOrThrow({ where: { id: memberId } }),
    prisma.creditLedger.aggregate({ where: { memberId }, _sum: { amount: true } }),
  ]);
  return { balance: member.creditBalance, ledger: ledger._sum.amount ?? 0 };
}

/** Waits until a query in this database is stuck behind another transaction's lock. */
export async function waitForBlockedQuery(): Promise<void> {
  const blocked = async () => {
    const [row] = await prisma.$queryRaw<Array<{ count: number }>>`
      SELECT count(*)::int AS count FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock'`;
    return row?.count ?? 0;
  };
  await expect.poll(blocked, { timeout: 5000 }).toBeGreaterThan(0);
}
