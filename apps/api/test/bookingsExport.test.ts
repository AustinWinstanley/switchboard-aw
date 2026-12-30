import type { Booking, Member, Prisma, Resource, Tenant } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '../src/db';
import {
  authHeader,
  createMember,
  createResource,
  createTenant,
  createTestApp,
  resetDatabase,
} from './helpers';

const HEADER =
  'Booking ID,Resource,Member name,Member email,Start,End,Attendees,Status,Credits\r\n';

describe('bookings export', () => {
  let app: FastifyInstance;
  let tenant: Tenant;
  let admin: Member;
  let member: Member;
  let room: Resource;

  beforeAll(async () => {
    app = await createTestApp();
  });
  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await resetDatabase();
    tenant = await createTenant({ timezone: 'America/New_York' });
    admin = await createMember(tenant, 'admin');
    member = await createMember(tenant, 'member', {
      name: 'Theo Lindqvist',
      email: 'theo@example.com',
    });
    room = await createResource(tenant, { name: 'Atrium' });
  });

  /** An hour-long booking, written directly so it can be in the past. */
  function bookingAt(
    start: string,
    overrides: Partial<Prisma.BookingUncheckedCreateInput> = {},
  ): Promise<Booking> {
    const startTime = new Date(start);
    return prisma.booking.create({
      data: {
        tenantId: tenant.id,
        resourceId: room.id,
        memberId: member.id,
        startTime,
        endTime: new Date(startTime.getTime() + 60 * 60 * 1000),
        creditCost: 4,
        ...overrides,
      },
    });
  }

  function download(as: Member, query: Record<string, string>) {
    return request(app.server)
      .get('/api/admin/bookings/export')
      .query(query)
      .set(authHeader(as))
      .buffer(true)
      .parse((response, done) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => done(null, Buffer.concat(chunks).toString('utf8')));
      });
  }

  async function exportedIds(from: string, to: string, as = admin): Promise<string[]> {
    const response = await download(as, { from, to });
    expect(response.status).toBe(200);
    const rows = (response.body as string).split('\r\n').slice(1, -1);
    return rows.map((row) => row.split(',')[0]);
  }

  it('returns the agreed columns with times in the workspace timezone', async () => {
    const booking = await bookingAt('2026-10-14T18:30:00Z', { attendeeCount: 3, creditCost: 6 });

    const response = await download(admin, { from: '2026-10-01', to: '2026-10-31' });

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(response.headers['content-disposition']).toBe(
      'attachment; filename="bookings-2026-10-01-to-2026-10-31.csv"',
    );
    // No byte order mark: it would become part of the first header for a script.
    expect((response.body as string).startsWith('Booking ID,')).toBe(true);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.body).toBe(
      `${HEADER}${booking.id},Atrium,Theo Lindqvist,theo@example.com,2026-10-14 14:30,2026-10-14 15:30,3,confirmed,6\r\n`,
    );
  });

  it('returns only the header row when nothing matches', async () => {
    const response = await download(admin, { from: '2026-10-01', to: '2026-10-31' });
    expect(response.status).toBe(200);
    expect(response.body).toBe(HEADER);
  });

  it('includes cancelled bookings with their status', async () => {
    await bookingAt('2026-10-14T18:00:00Z', { status: 'cancelled' });
    const response = await download(admin, { from: '2026-10-14', to: '2026-10-14' });
    expect(response.body).toContain(',cancelled,4\r\n');
  });

  it('selects by local start: first and last minute in, a minute either side out', async () => {
    // New York is UTC-4 on these dates.
    await bookingAt('2026-10-01T03:59:00Z');
    const first = await bookingAt('2026-10-01T04:00:00Z', { status: 'cancelled' });
    // Ends on the day after the range.
    const last = await bookingAt('2026-10-03T03:59:00Z');
    await bookingAt('2026-10-03T04:00:00Z', { status: 'cancelled' });

    expect(await exportedIds('2026-10-01', '2026-10-02')).toEqual([first.id, last.id]);
  });

  it('uses the timezone of a workspace ahead of UTC', async () => {
    const sydney = await createTenant({ timezone: 'Australia/Sydney' });
    const sydneyAdmin = await createMember(sydney, 'owner');
    const sydneyRoom = await createResource(sydney);
    const own = { tenantId: sydney.id, resourceId: sydneyRoom.id, memberId: sydneyAdmin.id };
    // Sydney is UTC+10 in July, so 1 July starts at 14:00 UTC on 30 June.
    await bookingAt('2026-06-30T13:59:00Z', { ...own, status: 'cancelled' });
    const first = await bookingAt('2026-06-30T14:00:00Z', own);
    const last = await bookingAt('2026-07-01T13:59:00Z', own);
    await bookingAt('2026-07-01T14:00:00Z', { ...own, status: 'cancelled' });

    expect(await exportedIds('2026-07-01', '2026-07-01', sydneyAdmin)).toEqual([first.id, last.id]);
  });

  it('covers the 23-hour day when clocks go forward', async () => {
    await bookingAt('2026-03-08T04:59:00Z', { status: 'cancelled' });
    const first = await bookingAt('2026-03-08T05:00:00Z');
    const last = await bookingAt('2026-03-09T03:59:00Z');
    await bookingAt('2026-03-09T04:00:00Z', { status: 'cancelled' });

    expect(await exportedIds('2026-03-08', '2026-03-08')).toEqual([first.id, last.id]);
  });

  it('covers the 25-hour day when clocks go back', async () => {
    await bookingAt('2026-11-01T03:59:00Z', { status: 'cancelled' });
    const first = await bookingAt('2026-11-01T04:00:00Z');
    const last = await bookingAt('2026-11-02T04:59:00Z');
    await bookingAt('2026-11-02T05:00:00Z', { status: 'cancelled' });

    const response = await download(admin, { from: '2026-11-01', to: '2026-11-01' });

    expect(await exportedIds('2026-11-01', '2026-11-01')).toEqual([first.id, last.id]);
    expect(response.body).toContain(',2026-11-01 00:00,2026-11-01 01:00,');
    expect(response.body).toContain(',2026-11-01 23:59,2026-11-02 00:59,');
  });

  it('exports every booking once, in a stable order, however many there are', async () => {
    // Shared start times make sure rows are not lost or repeated between database reads.
    await prisma.booking.createMany({
      data: Array.from({ length: 2100 }, (_, index) => ({
        tenantId: tenant.id,
        resourceId: room.id,
        memberId: member.id,
        startTime: new Date(Date.UTC(2026, 9, 5 + Math.floor(index / 700), 15)),
        endTime: new Date(Date.UTC(2026, 9, 5 + Math.floor(index / 700), 16)),
        status: 'cancelled' as const,
        creditCost: 1,
      })),
    });
    const expected = await prisma.booking.findMany({
      orderBy: [{ startTime: 'asc' }, { id: 'asc' }],
      select: { id: true },
    });

    expect(await exportedIds('2026-10-01', '2026-10-31')).toEqual(expected.map(({ id }) => id));
  });

  it('never includes another workspace', async () => {
    const own = await bookingAt('2026-10-14T18:00:00Z');
    const other = await createTenant();
    const otherMember = await createMember(other, 'member');
    const otherRoom = await createResource(other);
    await bookingAt('2026-10-14T18:00:00Z', {
      tenantId: other.id,
      resourceId: otherRoom.id,
      memberId: otherMember.id,
    });

    expect(await exportedIds('2026-10-01', '2026-10-31')).toEqual([own.id]);
  });

  it('escapes names for CSV and spreadsheets', async () => {
    const den = await createResource(tenant, { name: '=The "Den", 2nd floor' });
    const zoe = await createMember(tenant, 'member', {
      name: 'Zoë Müller',
      email: '+zoe@example.com',
    });
    await bookingAt('2026-10-14T18:00:00Z', { resourceId: den.id, memberId: zoe.id });

    const response = await download(admin, { from: '2026-10-14', to: '2026-10-14' });

    expect(response.body).toContain(
      `,"'=The ""Den"", 2nd floor",Zoë Müller,'+zoe@example.com,2026-10-14 14:00,`,
    );
  });

  it('is limited to admins and owners', async () => {
    const range = { from: '2026-10-01', to: '2026-10-31' };
    const owner = await createMember(tenant, 'owner');

    expect((await download(member, range)).status).toBe(403);
    expect((await download(owner, range)).status).toBe(200);
    const anonymous = await request(app.server).get('/api/admin/bookings/export').query(range);
    expect(anonymous.status).toBe(401);
  });

  it.each([
    ['from is missing', { to: '2026-10-31' }, /from/],
    ['to is missing', { from: '2026-10-01' }, /to/],
    ['from is not a real date', { from: '2026-02-30', to: '2026-10-31' }, /from/],
    ['to is a timestamp', { from: '2026-10-01', to: '2026-10-31T00:00:00Z' }, /to/],
    ['the day after to has no valid date', { from: '2026-10-01', to: '9999-12-31' }, /to/],
    ['the range is backwards', { from: '2026-10-02', to: '2026-10-01' }, /before/],
  ])('rejects the request when %s', async (_, query, message) => {
    const response = await request(app.server)
      .get('/api/admin/bookings/export')
      .query(query)
      .set(authHeader(admin));
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect(response.body.error.message).toMatch(message);
  });

  it('returns a normal error response when the database fails', async () => {
    const read = vi.spyOn(prisma.booking, 'findMany').mockRejectedValueOnce(new Error('down'));
    const response = await request(app.server)
      .get('/api/admin/bookings/export')
      .query({ from: '2026-10-01', to: '2026-10-31' })
      .set(authHeader(admin));
    read.mockRestore();

    expect(response.status).toBe(500);
    expect(response.headers['content-type']).toContain('application/json');
    expect(response.body.message).toBe('Something went wrong');
  });
});
