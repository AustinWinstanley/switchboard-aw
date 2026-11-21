import type {
  DashboardResponse,
  PersonalSummary,
  ResourceUsageSummary,
  WorkspaceSummary,
} from '@switchboard/shared';
import { hasRole } from '@switchboard/shared';
import { prisma } from '../db';
import { httpErrors } from '../lib/httpErrors';
import {
  HOUR_MS,
  addDaysToLocalDate,
  endOfLocalDay,
  monthRange,
  startOfLocalDay,
  startOfLocalWeek,
  toLocalDate,
} from '../lib/time';
import type { AuthContext } from '../plugins/auth';
import { toBookingDto } from '../serializers';

const UPCOMING_LIMIT = 5;
const TODAY_LIMIT = 12;
const BUSIEST_LIMIT = 5;

function hoursBetween(start: Date, end: Date): number {
  return (end.getTime() - start.getTime()) / HOUR_MS;
}

function roundHours(hours: number): number {
  return Math.round(hours * 10) / 10;
}

async function personalSummary(
  actor: AuthContext,
  monthStart: Date,
  monthEnd: Date,
): Promise<PersonalSummary> {
  const now = new Date();
  const member = await prisma.member.findUnique({ where: { id: actor.id } });
  if (!member) throw httpErrors.notFound('Member not found');

  const [upcoming, bookingsThisMonth, spent] = await Promise.all([
    prisma.booking.findMany({
      where: { memberId: actor.id, status: 'confirmed', endTime: { gte: now } },
      include: { resource: true, member: true },
      orderBy: { startTime: 'asc' },
      take: UPCOMING_LIMIT,
    }),
    prisma.booking.count({
      where: {
        memberId: actor.id,
        status: 'confirmed',
        startTime: { gte: monthStart, lt: monthEnd },
      },
    }),
    prisma.creditLedger.aggregate({
      where: { memberId: actor.id, type: 'booking', createdAt: { gte: monthStart, lt: monthEnd } },
      _sum: { amount: true },
    }),
  ]);

  return {
    creditBalance: member.creditBalance,
    upcomingBookings: upcoming.map(toBookingDto),
    bookingsThisMonth,
    creditsSpentThisMonth: Math.abs(spent._sum.amount ?? 0),
  };
}

async function workspaceSummary(
  tenantId: string,
  timezone: string,
  monthStart: Date,
  monthEnd: Date,
): Promise<WorkspaceSummary> {
  const now = new Date();
  const today = toLocalDate(now, timezone);
  const dayStart = startOfLocalDay(today, timezone);
  const dayEnd = endOfLocalDay(today, timezone);
  const weekStart = startOfLocalDay(startOfLocalWeek(today), timezone);
  const weekEnd = startOfLocalDay(addDaysToLocalDate(startOfLocalWeek(today), 7), timezone);
  const nextWeekEnd = endOfLocalDay(addDaysToLocalDate(today, 6), timezone);

  const [todaysBookings, bookingsNext7Days, activeMembers, ledgerTotals, weekBookings] =
    await Promise.all([
      prisma.booking.findMany({
        where: { tenantId, status: 'confirmed', startTime: { gte: dayStart, lt: dayEnd } },
        include: { resource: true, member: true },
        orderBy: { startTime: 'asc' },
      }),
      prisma.booking.count({
        where: { tenantId, status: 'confirmed', startTime: { gte: dayStart, lt: nextWeekEnd } },
      }),
      prisma.member.count({ where: { tenantId, isActive: true } }),
      prisma.creditLedger.groupBy({
        by: ['type'],
        where: { tenantId, createdAt: { gte: monthStart, lt: monthEnd } },
        _sum: { amount: true },
      }),
      prisma.booking.findMany({
        where: { tenantId, status: 'confirmed', startTime: { gte: weekStart, lt: weekEnd } },
        select: {
          resourceId: true,
          startTime: true,
          endTime: true,
          resource: { select: { name: true } },
        },
      }),
    ]);

  const usage = new Map<string, ResourceUsageSummary>();
  for (const booking of weekBookings) {
    const row = usage.get(booking.resourceId) ?? {
      resourceId: booking.resourceId,
      resourceName: booking.resource.name,
      bookings: 0,
      bookedHours: 0,
    };
    row.bookings += 1;
    row.bookedHours += hoursBetween(booking.startTime, booking.endTime);
    usage.set(booking.resourceId, row);
  }
  const busiestResources = [...usage.values()]
    .sort((a, b) => b.bookedHours - a.bookedHours || a.resourceName.localeCompare(b.resourceName))
    .slice(0, BUSIEST_LIMIT)
    .map((row) => ({ ...row, bookedHours: roundHours(row.bookedHours) }));

  const ledgerSum = (type: string) =>
    ledgerTotals.find((row) => row.type === type)?._sum.amount ?? 0;
  const bookedHoursToday = todaysBookings.reduce(
    (total, booking) => total + hoursBetween(booking.startTime, booking.endTime),
    0,
  );

  return {
    today,
    bookingsToday: todaysBookings.length,
    bookedHoursToday: roundHours(bookedHoursToday),
    bookingsNext7Days,
    activeMembers,
    creditsSoldThisMonth: ledgerSum('purchase'),
    creditsSpentThisMonth: Math.abs(ledgerSum('booking')),
    creditsRefundedThisMonth: ledgerSum('refund'),
    busiestResources,
    todaysBookings: todaysBookings.slice(0, TODAY_LIMIT).map(toBookingDto),
  };
}

export async function getDashboard(actor: AuthContext): Promise<DashboardResponse> {
  const tenant = await prisma.tenant.findUnique({ where: { id: actor.tenantId } });
  if (!tenant) throw httpErrors.notFound('Workspace not found');

  const month = toLocalDate(new Date(), tenant.timezone).slice(0, 7);
  const { start, end } = monthRange(month, tenant.timezone);

  const personal = await personalSummary(actor, start, end);
  const workspace = hasRole(actor.role, 'admin')
    ? await workspaceSummary(tenant.id, tenant.timezone, start, end)
    : null;

  return { personal, workspace };
}
