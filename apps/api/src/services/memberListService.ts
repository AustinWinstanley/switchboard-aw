import { Prisma } from '@prisma/client';
import {
  MEMBER_SORT_FIELDS,
  SORT_ORDERS,
  type MemberListResponse,
  type MemberSortField,
  type SortOrder,
} from '@switchboard/shared';
import { prisma } from '../db';
import { httpErrors } from '../lib/httpErrors';
import type { PageParams } from '../lib/pagination';
import type { AuthContext } from '../plugins/auth';
import { toMemberDto } from '../serializers';

// The only SQL a sort parameter can choose. Text ignores case, and roles sort by rank
// because that is the order the enum declares them in.
const SORT_COLUMNS: Record<MemberSortField, Prisma.Sql> = {
  name: Prisma.sql`lower(m.name)`,
  email: Prisma.sql`lower(m.email)`,
  role: Prisma.sql`m.role`,
  company: Prisma.sql`lower(m.company)`,
  creditBalance: Prisma.sql`m.credit_balance`,
  bookingCount: Prisma.sql`stats.booking_count`,
  lastBookingAt: Prisma.sql`stats.last_booking_at`,
  isActive: Prisma.sql`m.is_active`,
};

const SORT_DIRECTIONS: Record<SortOrder, Prisma.Sql> = {
  asc: Prisma.sql`ASC`,
  desc: Prisma.sql`DESC`,
};

export interface MemberListQuery {
  search: string;
  activeOnly: boolean;
  sort: MemberSortField;
  order: SortOrder;
}

function oneOf<T extends string>(name: string, value: unknown, allowed: readonly T[]): T {
  const found = allowed.find((item) => item === value);
  if (!found) throw httpErrors.badRequest(`${name} must be one of ${allowed.join(', ')}`);
  return found;
}

export function parseMemberListQuery(query: Record<string, unknown>): MemberListQuery {
  return {
    search: typeof query.search === 'string' ? query.search.trim() : '',
    activeOnly: query.activeOnly === 'true',
    sort: oneOf('sort', query.sort ?? 'name', MEMBER_SORT_FIELDS),
    order: oneOf('order', query.order ?? 'asc', SORT_ORDERS),
  };
}

function matching(tenantId: string, { search, activeOnly }: MemberListQuery): Prisma.Sql {
  // Deleted members only live on in old bookings and credit history.
  const conditions = [Prisma.sql`m.tenant_id = ${tenantId}`, Prisma.sql`m.deleted_at IS NULL`];
  if (activeOnly) conditions.push(Prisma.sql`m.is_active`);
  if (search) {
    // Escaped so that % and _ match themselves.
    const pattern = `%${search.replace(/[\\%_]/g, '\\$&')}%`;
    conditions.push(Prisma.sql`(m.name ILIKE ${pattern} OR m.email ILIKE ${pattern})`);
  }
  return Prisma.join(conditions, ' AND ');
}

interface PageRow {
  id: string;
  booking_count: number;
  upcoming_count: number;
  last_booking_at: Date | null;
}

/**
 * One page of the workspace's members with their booking figures. The figures are worked out
 * in the same query because the list can be sorted by them.
 */
export async function listMembers(
  actor: AuthContext,
  query: MemberListQuery,
  page: PageParams,
): Promise<MemberListResponse> {
  const where = matching(actor.tenantId, query);
  const now = Prisma.sql`(${new Date()}::timestamptz AT TIME ZONE 'UTC')`;

  const [rows, [{ total }]] = await Promise.all([
    prisma.$queryRaw<PageRow[]>`
      SELECT m.id, stats.booking_count, stats.upcoming_count, stats.last_booking_at
      FROM members m
      CROSS JOIN LATERAL (
        SELECT
          count(*)::int AS booking_count,
          count(*) FILTER (WHERE b.start_time >= ${now})::int AS upcoming_count,
          max(b.start_time) FILTER (WHERE b.start_time < ${now}) AS last_booking_at
        FROM bookings b
        WHERE b.member_id = m.id AND b.status = 'confirmed'
      ) stats
      WHERE ${where}
      ORDER BY ${SORT_COLUMNS[query.sort]} ${SORT_DIRECTIONS[query.order]} NULLS LAST, m.id
      LIMIT ${page.take} OFFSET ${page.skip}`,
    prisma.$queryRaw<[{ total: number }]>`
      SELECT count(*)::int AS total FROM members m WHERE ${where}`,
  ]);

  const members = await prisma.member.findMany({
    where: { id: { in: rows.map((row) => row.id) } },
  });
  const byId = new Map(members.map((member) => [member.id, member]));

  return {
    items: rows.flatMap((row) => {
      const member = byId.get(row.id);
      if (!member) return [];
      return {
        ...toMemberDto(member),
        bookingCount: row.booking_count,
        upcomingCount: row.upcoming_count,
        lastBookingAt: row.last_booking_at?.toISOString() ?? null,
      };
    }),
    total,
    page: page.page,
    pageSize: page.pageSize,
  };
}
