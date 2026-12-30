import type { Booking, Member, Prisma, Resource, Tenant } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '../src/db';
import * as mailer from '../src/mail/mailer';
import {
  TEST_PASSWORD,
  authHeader,
  createMember,
  createResource,
  createTenant,
  createTestApp,
  creditTotals,
  nyTime,
  resetDatabase,
} from './helpers';

const HOUR = 3_600_000;
const fromNow = (hours: number) => new Date(Date.now() + hours * HOUR);

describe('deleting a member', () => {
  let app: FastifyInstance;
  let tenant: Tenant;
  let owner: Member;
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
    vi.restoreAllMocks();
    await resetDatabase();
    tenant = await createTenant();
    owner = await createMember(tenant, 'owner');
    admin = await createMember(tenant, 'admin');
    member = await createMember(tenant, 'member', {
      name: 'Jane Zyxwvut',
      email: 'jane.zyxwvut@example.com',
      phone: '+1 555 0199',
      company: 'Zyxwvut Holdings',
    });
    room = await createResource(tenant, { hourlyCreditCost: 4 });
  });

  function remove(actor: Member, target: Member) {
    return request(app.server).delete(`/api/members/${target.id}`).set(authHeader(actor));
  }

  function reload(target: Member) {
    return prisma.member.findUniqueOrThrow({ where: { id: target.id } });
  }

  /** A booking charged as normal, written directly so that it can be in the past. */
  async function addBooking(
    start: Date,
    data: Partial<Prisma.BookingUncheckedCreateInput> = {},
  ): Promise<Booking> {
    const booking = await prisma.booking.create({
      data: {
        tenantId: tenant.id,
        resourceId: room.id,
        memberId: member.id,
        startTime: start,
        endTime: new Date(start.getTime() + HOUR),
        creditCost: 4,
        ...data,
      },
    });
    await prisma.creditLedger.create({
      data: {
        tenantId: tenant.id,
        memberId: booking.memberId,
        amount: -booking.creditCost,
        type: 'booking',
        bookingId: booking.id,
        note: `Booking: ${room.name}`,
      },
    });
    await prisma.member.update({
      where: { id: booking.memberId },
      data: { creditBalance: { decrement: booking.creditCost } },
    });
    return booking;
  }

  const bookingText = (booking: Booking) =>
    prisma.booking.findUnique({
      where: { id: booking.id },
      select: { title: true, notes: true, cancelReason: true },
    });

  describe('personal data', () => {
    it('is gone from every table', async () => {
      await prisma.member.update({ where: { id: member.id }, data: { lastLoginAt: new Date() } });
      await addBooking(fromNow(-72), {
        title: 'Zyxwvut family meeting',
        notes: 'Call Zyxwvut on arrival',
        status: 'cancelled',
        cancelReason: 'Ms Zyxwvut is ill',
      });
      await addBooking(fromNow(-48), { title: 'Zyxwvut review' });
      await addBooking(fromNow(48), { notes: 'For Zyxwvut' });
      await prisma.creditLedger.create({
        data: {
          tenantId: tenant.id,
          memberId: member.id,
          amount: 0,
          type: 'adjustment',
          note: 'Goodwill for Jane Zyxwvut',
        },
      });
      await prisma.emailLog.createMany({
        data: [
          { tenantId: tenant.id, toAddress: member.email, subject: 'Welcome' },
          {
            tenantId: tenant.id,
            toAddress: member.email.toUpperCase(),
            subject: 'Booking confirmed',
            status: 'failed',
            error: `550 <${member.email}> unknown user`,
          },
        ],
      });

      expect((await remove(admin, member)).status).toBe(204);

      const tables = await prisma.$queryRaw<Array<{ name: string }>>`
        SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public'`;
      expect(tables.length).toBeGreaterThan(8);
      for (const { name } of tables) {
        const rows = await prisma.$queryRawUnsafe<Array<{ row: string }>>(
          `SELECT t::text AS row FROM "${name}" t`,
        );
        const text = rows.map(({ row }) => row).join('\n');
        expect(text, name).not.toMatch(/zyxwvut|555 0199/i);
      }
      expect(await prisma.emailLog.count()).toBe(2);
    });

    it('is replaced by a marker that is not the same as deactivation', async () => {
      await remove(admin, member);

      const deleted = await reload(member);
      expect(deleted).toMatchObject({
        name: 'Deleted member',
        phone: null,
        company: null,
        isActive: false,
        role: 'member',
        lastLoginAt: null,
      });
      expect(deleted.deletedAt).toBeInstanceOf(Date);
      expect(deleted.email).toBe(`deleted-${member.id}@deleted.invalid`);
      expect(deleted.passwordHash).not.toMatch(/^\$2/);

      const detail = await request(app.server)
        .get(`/api/members/${member.id}`)
        .set(authHeader(admin));
      expect(detail.body).toMatchObject({
        name: 'Deleted member',
        deletedAt: deleted.deletedAt?.toISOString(),
      });
      expect((await reload(admin)).deletedAt).toBeNull();
    });

    it("leaves other people's data alone", async () => {
      const colleague = await createMember(tenant, 'member');
      const theirs = await addBooking(fromNow(24), {
        memberId: colleague.id,
        createdById: member.id,
        title: 'Planning',
        notes: 'Bring laptops',
      });
      const theirMail = await prisma.emailLog.create({
        data: { tenantId: tenant.id, toAddress: colleague.email, subject: 'Welcome' },
      });
      const before = await reload(colleague);

      expect((await remove(admin, member)).status).toBe(204);

      expect(await reload(colleague)).toEqual(before);
      expect(await prisma.booking.findUnique({ where: { id: theirs.id } })).toEqual(theirs);
      expect(await prisma.emailLog.findUnique({ where: { id: theirMail.id } })).toEqual(theirMail);
    });

    it.each([
      ['sent', () => [member, admin]],
      ['received', () => [admin, member]],
    ])('clears the note of a transfer they %s in both histories', async (_direction, pick) => {
      const [from, to] = pick() as [Member, Member];
      const transfer = await request(app.server)
        .post('/api/credits/transfer')
        .set(authHeader(from))
        .send({ email: to.email, amount: 7, note: 'From Jane Zyxwvut to the team' });
      expect(transfer.status).toBe(201);
      const colleague = await createMember(tenant, 'member');
      await request(app.server)
        .post('/api/credits/transfer')
        .set(authHeader(admin))
        .send({ email: colleague.email, amount: 1, note: 'Unrelated' });
      const entries = () =>
        prisma.creditLedger.findMany({
          where: { type: 'transfer', amount: { in: [7, -7] } },
          orderBy: { id: 'asc' },
        });
      const before = await entries();
      expect(before.map(({ note }) => note)).toEqual(
        Array(2).fill('From Jane Zyxwvut to the team'),
      );

      expect((await remove(owner, member)).status).toBe(204);

      expect(await entries()).toEqual(before.map((entry) => ({ ...entry, note: null })));
      expect(await prisma.creditLedger.count({ where: { note: 'Unrelated' } })).toBe(2);
      const history = await request(app.server).get('/api/credits').set(authHeader(admin));
      expect(
        history.body.entries.find(({ amount }: { amount: number }) => Math.abs(amount) === 7),
      ).toMatchObject({ type: 'transfer', note: null, counterpartyName: 'Deleted member' });
    });

    it('keeps system-written ledger notes', async () => {
      await prisma.creditLedger.updateMany({
        where: { memberId: member.id },
        data: { note: 'Starting balance' },
      });
      await addBooking(fromNow(-24));
      await addBooking(fromNow(24));

      await remove(admin, member);

      const entries = await prisma.creditLedger.findMany({ where: { memberId: member.id } });
      expect(entries.map(({ note }) => note).sort()).toEqual([
        `Booking: ${room.name}`,
        `Booking: ${room.name}`,
        `Refund: ${room.name}`,
        'Starting balance',
      ]);
    });
  });

  describe('bookings and money', () => {
    it('cancels and fully refunds future bookings only, without sending email', async () => {
      const sendMail = vi.spyOn(mailer, 'sendMail');
      const secondRoom = await createResource(tenant);
      const past = await addBooking(fromNow(-48));
      const inProgress = await addBooking(fromNow(-0.5));
      const soon = await addBooking(fromNow(0.6), { creditCost: 6 });
      const later = await addBooking(fromNow(240), { resourceId: secondRoom.id });
      const { balance } = await creditTotals(member.id);

      expect((await remove(admin, member)).status).toBe(204);

      const status = async ({ id }: Booking) =>
        (await prisma.booking.findUniqueOrThrow({ where: { id } })).status;
      expect(await status(past)).toBe('confirmed');
      expect(await status(inProgress)).toBe('confirmed');
      expect(await status(soon)).toBe('cancelled');
      expect(await status(later)).toBe('cancelled');
      // The credits stay on the account, frozen.
      expect(await creditTotals(member.id)).toEqual({
        balance: balance + 10,
        ledger: balance + 10,
      });
      expect(sendMail).not.toHaveBeenCalled();
    });

    it('frees the slot for someone else', async () => {
      const slot = { resourceId: room.id, startTime: nyTime(3, 10), endTime: nyTime(3, 11) };
      const book = (as: Member) =>
        request(app.server).post('/api/bookings').set(authHeader(as)).send(slot);
      expect((await book(member)).status).toBe(201);
      expect((await book(admin)).status).toBe(409);

      await remove(admin, member);

      expect((await book(admin)).status).toBe(201);
    });

    it('does not change past bookings, ledger entries or invoices', async () => {
      await addBooking(new Date('2025-03-04T15:00:00Z'));
      await addBooking(new Date('2025-03-11T15:00:00Z'), { attendeeCount: 3 });
      const generate = () =>
        request(app.server)
          .post('/api/invoices/generate')
          .set(authHeader(admin))
          .send({ month: '2025-03' });
      const firstInvoice = await generate();
      expect(firstInvoice.status).toBeLessThan(300);
      const history = () =>
        Promise.all([
          prisma.booking.findMany({
            orderBy: { id: 'asc' },
            omit: { title: true, notes: true, cancelReason: true, updatedAt: true },
          }),
          prisma.creditLedger.findMany({ orderBy: { id: 'asc' }, omit: { note: true } }),
          prisma.invoice.findMany({ include: { lineItems: { orderBy: { sortOrder: 'asc' } } } }),
          creditTotals(member.id),
        ]);
      const before = await history();

      expect((await remove(admin, member)).status).toBe(204);

      expect(await history()).toEqual(before);
      const { subtotal, tax, total } = firstInvoice.body;
      expect((await generate()).body).toMatchObject({ subtotal, tax, total });
    });

    it('shows "Deleted member" on past bookings', async () => {
      const past = await addBooking(fromNow(-48));
      await remove(admin, member);
      const response = await request(app.server)
        .get(`/api/bookings/${past.id}`)
        .set(authHeader(admin));
      expect(response.body.memberName).toBe('Deleted member');
    });
  });

  describe('permissions', () => {
    it('is refused for members and for people outside the workspace', async () => {
      const colleague = await createMember(tenant, 'member');
      const outsider = await createMember(await createTenant(), 'owner');
      expect((await remove(colleague, member)).status).toBe(403);
      const outside = await remove(outsider, member);
      expect(outside.status).toBe(404);
      expect(outside.body.message).toBe('Member not found');
      expect((await reload(member)).name).toBe('Jane Zyxwvut');
    });

    it('lets only owners delete an owner', async () => {
      const secondOwner = await createMember(tenant, 'owner');
      expect((await remove(admin, secondOwner)).status).toBe(403);
      expect((await reload(secondOwner)).name).toBe(secondOwner.name);
      expect((await remove(owner, secondOwner)).status).toBe(204);
    });

    it('does not let anyone delete themselves', async () => {
      await createMember(tenant, 'owner');
      for (const actor of [owner, admin]) {
        const response = await remove(actor, actor);
        expect(response.status).toBe(400);
        expect(response.body.message).toBe('You cannot delete your own account');
      }
    });

    it('keeps one owner when two delete each other at the same time', async () => {
      const secondOwner = await createMember(tenant, 'owner');
      const responses = await Promise.all([remove(owner, secondOwner), remove(secondOwner, owner)]);
      expect(responses.filter(({ status }) => status === 204)).toHaveLength(1);
      expect(
        await prisma.member.count({
          where: { tenantId: tenant.id, role: 'owner', isActive: true },
        }),
      ).toBe(1);
    });

    it('asks for a new contact address first if invoices go to this member', async () => {
      await prisma.tenant.update({
        where: { id: tenant.id },
        data: { contactEmail: 'Jane.Zyxwvut@example.com' },
      });
      const response = await remove(admin, member);
      expect(response.status).toBe(409);
      expect(response.body.message).toMatch(/contact email/i);
      expect((await reload(member)).name).toBe('Jane Zyxwvut');
    });
  });

  describe('afterwards', () => {
    it('is safe to repeat, also at the same time', async () => {
      await addBooking(fromNow(24));
      const responses = await Promise.all([remove(admin, member), remove(owner, member)]);
      expect(responses.map(({ status }) => status)).toEqual([204, 204]);
      const [state, totals] = [await reload(member), await creditTotals(member.id)];

      expect((await remove(admin, member)).status).toBe(204);

      expect(await reload(member)).toEqual(state);
      expect(await creditTotals(member.id)).toEqual(totals);
      expect(await prisma.creditLedger.count({ where: { type: 'refund' } })).toBe(1);
    });

    it('leaves the member list, its total and its search', async () => {
      const list = async (query: object) => {
        const response = await request(app.server)
          .get('/api/members')
          .query(query)
          .set(authHeader(admin));
        return response.body as { items: Array<{ id: string }>; total: number };
      };
      expect((await list({})).total).toBe(3);

      await remove(admin, member);

      const after = await list({});
      expect(after.total).toBe(2);
      expect(after.items.map(({ id }) => id).sort()).toEqual([admin.id, owner.id].sort());
      expect((await list({ search: 'deleted' })).total).toBe(0);
    });

    it('ends existing sessions and refuses sign-in', async () => {
      const session = authHeader(member);
      await remove(admin, member);

      expect((await request(app.server).get('/api/auth/me').set(session)).status).toBe(401);
      for (const email of [member.email, (await reload(member)).email]) {
        const login = await request(app.server)
          .post('/api/auth/login')
          .send({ email, password: TEST_PASSWORD });
        expect(login.status).toBe(401);
      }
    });

    it('refuses edits, reactivation, credits and bookings', async () => {
      await remove(owner, member);
      const before = await reload(member);
      const path = `/api/members/${member.id}`;
      const as = authHeader(owner);

      const edit = await request(app.server).patch(path).set(as).send({ name: 'Jane' });
      const reactivate = await request(app.server).patch(path).set(as).send({ isActive: true });
      const credit = await request(app.server)
        .post(`${path}/credits`)
        .set(as)
        .send({ amount: 5, type: 'purchase' });
      const debit = await request(app.server)
        .post(`${path}/credits`)
        .set(as)
        .send({ amount: -500, type: 'adjustment' });
      for (const response of [edit, reactivate, credit, debit]) {
        expect(response.status).toBe(409);
        expect(JSON.stringify(response.body)).toContain(
          'This member has been deleted and cannot be changed',
        );
      }
      const booking = await request(app.server)
        .post('/api/bookings')
        .set(as)
        .send({
          resourceId: room.id,
          memberId: member.id,
          startTime: nyTime(3, 10),
          endTime: nyTime(3, 11),
        });
      expect(booking.status).toBe(400);
      expect(await reload(member)).toEqual(before);
    });

    it('refuses edits and cancellations of past bookings, even free ones', async () => {
      const booking = await addBooking(fromNow(-24), { creditCost: 0 });
      await remove(admin, member);

      const edit = await request(app.server)
        .patch(`/api/bookings/${booking.id}`)
        .set(authHeader(admin))
        .send({ title: 'Jane Zyxwvut' });
      const cancellation = await request(app.server)
        .post(`/api/admin/bookings/${booking.id}/cancel`)
        .set(authHeader(admin))
        .send({ reason: 'Jane Zyxwvut was ill' });

      for (const response of [edit, cancellation]) {
        expect(response.status).toBe(409);
        expect(response.body.error.code).toBe('MEMBER_DELETED');
      }
      expect(await prisma.emailLog.count()).toBe(0);
      expect(await bookingText(booking)).toEqual({ title: null, notes: null, cancelReason: null });
    });

    it('lets the email address be used by a new member with no history', async () => {
      await addBooking(fromNow(-24));
      await remove(admin, member);

      const created = await request(app.server)
        .post('/api/members')
        .set(authHeader(admin))
        .send({ email: member.email, name: 'Jane Again', password: 'a-long-password' });

      expect(created.status).toBe(201);
      expect(created.body.id).not.toBe(member.id);
      const detail = await request(app.server)
        .get(`/api/members/${created.body.id}`)
        .set(authHeader(admin));
      expect(detail.body).toMatchObject({ creditBalance: 0, ledger: [], recentBookings: [] });
    });
  });

  describe('at the same moment as another change', () => {
    async function waitForBlocked(count: number): Promise<void> {
      await vi.waitFor(
        async () => {
          const [row] = await prisma.$queryRaw<Array<{ blocked: number }>>`
            SELECT count(*)::int AS blocked FROM pg_stat_activity
            WHERE datname = current_database() AND wait_event_type = 'Lock'`;
          expect(row?.blocked).toBe(count);
        },
        { timeout: 5000, interval: 10 },
      );
    }

    /**
     * Holds a row lock until the deletion and then the other request are both queued behind it, so
     * the other request passes its first checks before the deletion and finishes after it.
     */
    async function deleteJustBefore(
      lock: (tx: Prisma.TransactionClient) => Promise<unknown>,
      other: request.Test,
    ): Promise<request.Response> {
      const requests = await prisma.$transaction(
        async (tx) => {
          await lock(tx);
          // A supertest request is only sent once something waits for it.
          const deletion = remove(admin, member).then((response) => response);
          await waitForBlocked(1);
          const result = other.then((response) => response);
          await waitForBlocked(2);
          // Wrapped, so that returning them does not wait for them.
          return { deletion, result };
        },
        { timeout: 15_000 },
      );
      expect((await requests.deletion).status).toBe(204);
      return requests.result;
    }

    const lockRoom = (tx: Prisma.TransactionClient) =>
      tx.$queryRaw`SELECT 1 FROM resources WHERE id = ${room.id} FOR NO KEY UPDATE`;
    const lockMember = (tx: Prisma.TransactionClient) =>
      tx.$queryRaw`SELECT 1 FROM members WHERE id = ${member.id} FOR NO KEY UPDATE`;

    it.each([
      ['a paid', 4],
      ['a free', 0],
    ])('leaves no booking on the deleted member for %s resource', async (_kind, cost) => {
      await prisma.resource.update({ where: { id: room.id }, data: { hourlyCreditCost: cost } });
      const booking = await deleteJustBefore(
        lockRoom,
        request(app.server)
          .post('/api/bookings')
          .set(authHeader(admin))
          .send({
            resourceId: room.id,
            memberId: member.id,
            startTime: nyTime(3, 10),
            endTime: nyTime(3, 11),
          }),
      );

      expect(booking.status).toBeGreaterThanOrEqual(400);
      expect(booking.status).toBeLessThan(500);
      expect(await prisma.booking.count({ where: { memberId: member.id } })).toBe(0);
      expect(await creditTotals(member.id)).toEqual({ balance: 100, ledger: 100 });
    });

    it('does not let an edit put text back on a past booking', async () => {
      const booking = await addBooking(fromNow(-24), { title: 'Jane Zyxwvut' });

      const edit = await deleteJustBefore(
        lockRoom,
        request(app.server)
          .patch(`/api/bookings/${booking.id}`)
          .set(authHeader(admin))
          .send({ title: 'Jane Zyxwvut', notes: 'Call Jane' }),
      );

      expect(edit.status).toBe(409);
      expect(edit.body.error.code).toBe('MEMBER_DELETED');
      expect(await bookingText(booking)).toEqual({ title: null, notes: null, cancelReason: null });
    });

    it('refuses a credit change', async () => {
      const credit = await deleteJustBefore(
        lockMember,
        request(app.server)
          .post(`/api/members/${member.id}/credits`)
          .set(authHeader(admin))
          .send({ amount: 5, type: 'purchase', note: 'For Jane' }),
      );
      expect(credit.status).toBe(409);
      expect(await creditTotals(member.id)).toEqual({ balance: 100, ledger: 100 });
    });

    it.each([
      ['recipient', 404, 'RECIPIENT_NOT_FOUND', () => [admin, member]],
      ['sender', 401, 'UNAUTHORIZED', () => [member, admin]],
    ])(
      'refuses a transfer without revealing that the %s was deleted',
      async (_side, status, code, pick) => {
        const [from, to] = pick() as [Member, Member];
        const transfer = await deleteJustBefore(
          lockMember,
          request(app.server)
            .post('/api/credits/transfer')
            .set(authHeader(from))
            .send({ email: to.email, amount: 5, note: 'For Jane' }),
        );
        expect(transfer.status).toBe(status);
        expect(transfer.body.error.code).toBe(code);
        expect(transfer.text).not.toMatch(/deleted/i);
        for (const { id } of [admin, member]) {
          expect(await creditTotals(id)).toEqual({ balance: 100, ledger: 100 });
        }
      },
    );

    it('does not let the member write their details back', async () => {
      const profile = await deleteJustBefore(
        lockMember,
        request(app.server)
          .patch('/api/auth/me')
          .set(authHeader(member))
          .send({ name: 'Jane Zyxwvut', phone: '+1 555 0199' }),
      );
      expect(profile.status).toBe(401);
      expect(await reload(member)).toMatchObject({ name: 'Deleted member', phone: null });
    });

    it('does not let the member set a new password', async () => {
      const change = await deleteJustBefore(
        lockMember,
        request(app.server)
          .post('/api/auth/change-password')
          .set(authHeader(member))
          .send({ currentPassword: TEST_PASSWORD, newPassword: 'another-password' }),
      );
      expect(change.status).toBe(401);
      expect((await reload(member)).passwordHash).not.toMatch(/^\$2/);
    });
  });
});
