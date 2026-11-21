// Keep generated timestamps identical no matter where the seed runs.
process.env.TZ = 'UTC';

import type { Prisma, Role } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { formatInTimeZone, fromZonedTime } from 'date-fns-tz';
import { creditsForBooking } from '@switchboard/shared';
import { prisma } from '../src/db';
import { hashApiKey } from '../src/lib/apiKeys';
import { addDaysToLocalDate } from '../src/lib/time';
import { generateInvoiceForMonth } from '../src/services/invoiceService';
import {
  BOOKING_TITLES,
  COMPANIES,
  FIRST_NAMES,
  INVOICE_MONTHS,
  LAST_NAMES,
  SEED_PASSWORD,
  TENANTS,
  WINDOW_DAYS,
  WINDOW_START,
  type SeedResource,
  type SeedTenant,
} from './seed/data';
import { Random } from './seed/random';

const SEED = 20260801;
// Each tenant draws from its own stream so changing one does not reshuffle the others.
let random = new Random(SEED);
const mailRandom = new Random(SEED + 99);
const DAY_MS = 24 * 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

interface MemberRow {
  id: string;
  tenantId: string;
  email: string;
  name: string;
  role: Role;
  phone: string | null;
  company: string | null;
  joinedAt: Date;
}

interface ResourceRow extends SeedResource {
  id: string;
  tenantId: string;
}

interface Interval {
  start: number;
  end: number;
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function weekdayOf(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

function pickDate(): string {
  for (;;) {
    const date = addDaysToLocalDate(WINDOW_START, random.int(0, WINDOW_DAYS - 1));
    const weekday = weekdayOf(date);
    const isWeekend = weekday === 0 || weekday === 6;
    if (!isWeekend || random.chance(0.3)) return date;
  }
}

function pickDurationMinutes(): number {
  return random.weighted([
    [30, 2],
    [60, 6],
    [90, 3],
    [120, 4],
    [180, 2],
    [240, 1],
  ]);
}

function pickStartMinutes(resource: SeedResource, duration: number): number | null {
  const opens = resource.availableFrom * 60;
  const closes = resource.availableUntil * 60;
  const roundTheClock = resource.availableFrom === 0 && resource.availableUntil === 24;

  let start: number;
  if (roundTheClock && random.chance(0.14)) {
    // Evening and overnight use of desks and equipment.
    start = random.pick([20, 20.5, 21, 21.5, 22, 22.5, 23, 23, 23.5, 23.5, 0, 5, 5.5, 6]) * 60;
  } else {
    const hour = random.weighted([
      [8, 3],
      [9, 7],
      [10, 9],
      [11, 8],
      [12, 4],
      [13, 6],
      [14, 8],
      [15, 7],
      [16, 6],
      [17, 4],
      [18, 3],
      [19, 2],
    ]);
    start = hour * 60 + (random.chance(0.3) ? 30 : 0);
  }

  if (start < opens) start = opens;
  if (!roundTheClock && start + duration > closes) return null;
  return start;
}

function overlaps(intervals: Interval[], wanted: Interval): boolean {
  return intervals.some((existing) => existing.start < wanted.end && existing.end > wanted.start);
}

function buildMembers(tenant: SeedTenant, tenantId: string, usedEmails: Set<string>): MemberRow[] {
  const rows: MemberRow[] = tenant.accounts.map((account, index) => ({
    id: random.id(),
    tenantId,
    email: account.email,
    name: account.name,
    role: account.role,
    phone: index === 0 ? '+1 555 0100' : null,
    company: account.role === 'member' ? random.pick(COMPANIES) : tenant.name,
    joinedAt: new Date(Date.UTC(2025, random.int(0, 5), random.int(1, 28), 9)),
  }));
  for (const row of rows) usedEmails.add(row.email);

  while (rows.length < tenant.memberCount) {
    const first = random.pick(FIRST_NAMES);
    const last = random.pick(LAST_NAMES);
    const email = `${first}.${last}@${tenant.domain}`.toLowerCase();
    if (usedEmails.has(email)) continue;
    usedEmails.add(email);
    rows.push({
      id: random.id(),
      tenantId,
      email,
      name: `${first} ${last}`,
      role: 'member',
      phone: random.chance(0.4) ? `+1 555 01${pad(random.int(1, 99))}` : null,
      company: random.chance(0.75) ? random.pick(COMPANIES) : null,
      joinedAt: new Date(
        Date.UTC(2025, random.int(5, 11), random.int(1, 28), 9 + random.int(0, 8)),
      ),
    });
  }
  return rows;
}

interface GeneratedBooking {
  row: Prisma.BookingCreateManyInput;
  resource: ResourceRow;
}

function generateBookings(
  tenant: SeedTenant,
  tenantId: string,
  members: MemberRow[],
  resources: ResourceRow[],
): GeneratedBooking[] {
  const taken = new Map<string, Interval[]>(resources.map((resource) => [resource.id, []]));
  const weightedResources = resources.map((resource) => [resource, resource.popularity] as const);
  const roundTheClock = resources.filter(
    (resource) => resource.availableFrom === 0 && resource.availableUntil === 24,
  );
  const bookers = members.filter((member) => member.role !== 'owner');
  const generated: GeneratedBooking[] = [];

  const place = (resource: ResourceRow, start: Date, end: Date, source: string): boolean => {
    const interval = { start: start.getTime(), end: end.getTime() };
    const intervals = taken.get(resource.id) as Interval[];
    if (overlaps(intervals, interval)) return false;
    intervals.push(interval);

    const member = random.pick(bookers);
    const minutes = (interval.end - interval.start) / MINUTE_MS;
    const createdAt = new Date(
      interval.start - random.int(1, 21) * DAY_MS - random.int(0, 600) * MINUTE_MS,
    );
    generated.push({
      resource,
      row: {
        id: random.id(),
        tenantId,
        resourceId: resource.id,
        memberId: member.id,
        startTime: start,
        endTime: end,
        attendeeCount:
          resource.capacity === 1
            ? 1
            : random.int(1, Math.max(1, Math.ceil(resource.capacity * 0.8))),
        status: 'confirmed',
        title: resource.type === 'room' && random.chance(0.7) ? random.pick(BOOKING_TITLES) : null,
        notes: null,
        creditCost: creditsForBooking(resource.hourlyCreditCost, minutes),
        source,
        createdById: source === 'api' ? null : member.id,
        createdAt,
      },
    });
    return true;
  };

  // Bookings that arrived through the tenant's partner integration. These carry
  // the request's local start and end times, the same as the public endpoint.
  let partner = 0;
  while (partner < tenant.partnerBookings) {
    const resource = random.pick(roundTheClock);
    const date = pickDate();
    const duration = pickDurationMinutes();
    const startMinutes = random.chance(0.25)
      ? random.pick([22 * 60, 22.5 * 60, 23 * 60, 23 * 60, 23.5 * 60])
      : (pickStartMinutes(resource, duration) as number);
    const endMinutes = startMinutes + duration;
    const endDate = endMinutes >= 1440 ? addDaysToLocalDate(date, 1) : date;

    const payload = {
      startTime: `${date}T${pad(Math.floor(startMinutes / 60))}:${pad(startMinutes % 60)}:00`,
      endTime: `${endDate}T${pad(Math.floor((endMinutes % 1440) / 60))}:${pad(endMinutes % 60)}:00`,
    };
    if (place(resource, new Date(payload.startTime), new Date(payload.endTime), 'api')) {
      partner += 1;
    }
  }

  while (generated.length < tenant.bookingCount) {
    const resource = random.weighted(weightedResources);
    const date = pickDate();
    const duration = pickDurationMinutes();
    const startMinutes = pickStartMinutes(resource, duration);
    if (startMinutes === null) continue;

    const wallStart = `${date}T${pad(Math.floor(startMinutes / 60))}:${pad(startMinutes % 60)}:00`;
    const start = fromZonedTime(wallStart, tenant.timezone);
    const end = new Date(start.getTime() + duration * MINUTE_MS);
    place(resource, start, end, random.chance(0.06) ? 'admin' : 'web');
  }

  return generated;
}

function chunk<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size));
  return chunks;
}

async function seedTenant(
  tenant: SeedTenant,
  passwordHash: string,
  usedEmails: Set<string>,
): Promise<void> {
  const tenantId = random.id();
  await prisma.tenant.create({
    data: {
      id: tenantId,
      name: tenant.name,
      slug: tenant.slug,
      timezone: tenant.timezone,
      currency: tenant.currency,
      contactEmail: `accounts@${tenant.domain}`,
      taxRate: tenant.taxRate,
      taxLabel: tenant.taxLabel,
      platformFee: tenant.platformFee,
      invoicePrefix: tenant.invoicePrefix,
      createdAt: new Date(Date.UTC(2025, 0, 6, 10)),
    },
  });

  const members = buildMembers(tenant, tenantId, usedEmails);
  const resources: ResourceRow[] = tenant.resources.map((resource) => ({
    ...resource,
    id: random.id(),
    tenantId,
  }));
  const owner = members[0];

  const bookings = generateBookings(tenant, tenantId, members, resources);
  const ledger: Prisma.CreditLedgerCreateManyInput[] = [];
  const spent = new Map<string, number>();

  for (const { row, resource } of bookings) {
    const createdAt = row.createdAt as Date;
    ledger.push({
      id: random.id(),
      tenantId,
      memberId: row.memberId,
      amount: -row.creditCost,
      type: 'booking',
      bookingId: row.id,
      note: `Booking: ${resource.name}`,
      createdById: row.createdById ?? null,
      createdAt,
    });
    spent.set(row.memberId, (spent.get(row.memberId) ?? 0) + row.creditCost);

    if (random.chance(0.07)) {
      const startMs = (row.startTime as Date).getTime();
      const cancelledAt = new Date(
        Math.max(createdAt.getTime() + 3600_000, startMs - random.int(1, 6) * DAY_MS),
      );
      row.status = 'cancelled';
      row.cancelledAt = cancelledAt;
      row.cancelledById = members[1].id;
      row.cancelReason = random.pick([
        null,
        null,
        'Member request',
        'Maintenance',
        'Double booked by phone',
      ]);
      ledger.push({
        id: random.id(),
        tenantId,
        memberId: row.memberId,
        amount: row.creditCost,
        type: 'refund',
        bookingId: row.id,
        note: `Refund: ${resource.name}`,
        createdById: members[1].id,
        createdAt: cancelledAt,
      });
      spent.set(row.memberId, (spent.get(row.memberId) ?? 0) - row.creditCost);
    }
  }

  const balances = new Map<string, number>();
  for (const member of members) {
    const net = spent.get(member.id) ?? 0;
    const target = net + random.int(6, 30) * 10;
    const packs = Math.max(1, Math.min(6, Math.ceil(target / 400)));
    let remaining = Math.ceil(target / 10) * 10;
    for (let i = 0; i < packs; i += 1) {
      const amount = i === packs - 1 ? remaining : Math.ceil(remaining / (packs - i) / 10) * 10;
      remaining -= amount;
      ledger.push({
        id: random.id(),
        tenantId,
        memberId: member.id,
        amount,
        type: 'purchase',
        note: i === 0 ? 'Starting balance' : `${amount} credit pack`,
        createdById: owner.id,
        createdAt: new Date(Date.UTC(2026, 6, 1 + i * 30, 9, random.int(0, 59))),
      });
    }
    balances.set(member.id, Math.ceil(target / 10) * 10 - net);
  }

  await prisma.member.createMany({
    data: members.map((member) => ({
      ...member,
      passwordHash,
      creditBalance: balances.get(member.id) ?? 0,
      createdAt: member.joinedAt,
    })),
  });
  await prisma.resource.createMany({
    data: resources.map(({ popularity: _popularity, ...resource }) => ({
      ...resource,
      createdAt: new Date(Date.UTC(2025, 0, 6, 10)),
    })),
  });
  for (const rows of chunk(
    bookings.map((booking) => booking.row),
    1000,
  )) {
    await prisma.booking.createMany({ data: rows });
  }
  for (const rows of chunk(ledger, 1000)) {
    await prisma.creditLedger.createMany({ data: rows });
  }
  await prisma.apiKey.createMany({
    data: tenant.apiKeys.map((apiKey) => ({
      id: random.id(),
      tenantId,
      name: apiKey.name,
      prefix: apiKey.key.slice(0, 14),
      keyHash: hashApiKey(apiKey.key),
      createdById: owner.id,
      createdAt: new Date(Date.UTC(2025, 2, 3, 14)),
    })),
  });

  const recent = [...bookings]
    .filter((booking) => (booking.row.createdAt as Date).getTime() < Date.UTC(2026, 10, 16))
    .sort((a, b) => (b.row.createdAt as Date).getTime() - (a.row.createdAt as Date).getTime())
    .slice(0, 60);
  const emailById = new Map(members.map((member) => [member.id, member.email]));
  await prisma.emailLog.createMany({
    data: recent.map(({ row, resource }) => ({
      id: mailRandom.id(),
      tenantId,
      toAddress: emailById.get(row.memberId) as string,
      subject: `Booking confirmed: ${resource.name}, ${formatInTimeZone(row.startTime as Date, tenant.timezone, 'EEE d MMM')}`,
      status: 'sent',
      createdAt: row.createdAt as Date,
    })),
  });

  for (const month of INVOICE_MONTHS) {
    const [year, monthNumber] = month.split('-').map(Number);
    const issuedAt = new Date(Date.UTC(year, monthNumber, 2, 8));
    const invoice = await generateInvoiceForMonth(tenantId, month, { issuedAt });
    if (month !== INVOICE_MONTHS[INVOICE_MONTHS.length - 1]) {
      await prisma.invoice.update({
        where: { id: invoice.id },
        data: { status: 'paid', paidAt: new Date(issuedAt.getTime() + random.int(3, 12) * DAY_MS) },
      });
    }
  }

  console.log(
    `  ${tenant.name}: ${members.length} members, ${resources.length} resources, ${bookings.length} bookings`,
  );
}

async function main(): Promise<void> {
  const existing = await prisma.tenant.count();
  if (existing > 0) {
    throw new Error(
      'Database already contains data. Run `make reset` to start from a clean database.',
    );
  }

  console.log('Seeding Switchboard…');
  const passwordHash = bcrypt.hashSync(SEED_PASSWORD, 10);
  const usedEmails = new Set<string>();
  for (const [index, tenant] of TENANTS.entries()) {
    random = new Random(SEED + index);
    await seedTenant(tenant, passwordHash, usedEmails);
  }

  const [tenants, members, resources, bookings, ledger, invoices] = await Promise.all([
    prisma.tenant.count(),
    prisma.member.count(),
    prisma.resource.count(),
    prisma.booking.count(),
    prisma.creditLedger.count(),
    prisma.invoice.count(),
  ]);
  console.log(
    `Done: ${tenants} tenants, ${members} members, ${resources} resources, ${bookings} bookings, ${ledger} ledger rows, ${invoices} invoices`,
  );
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
