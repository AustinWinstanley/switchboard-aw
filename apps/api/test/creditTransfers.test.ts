import type { Member, Tenant } from '@prisma/client';
import type { CreditSummary } from '@switchboard/shared';
import type { FastifyInstance } from 'fastify';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '../src/db';
import * as mailer from '../src/mail/mailer';
import {
  authHeader,
  createMember,
  createTenant,
  createTestApp,
  creditTotals,
  resetDatabase,
} from './helpers';

const MAX_INT = 2_147_483_647;

describe('transferring credits', () => {
  let app: FastifyInstance;
  let tenant: Tenant;
  let robin: Member;
  let sam: Member;

  beforeAll(async () => {
    app = await createTestApp();
  });
  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await resetDatabase();
    tenant = await createTenant({ name: 'Harbor' });
    robin = await createMember(tenant, 'member', {
      name: 'Robin Vale',
      email: 'robin@example.com',
      creditBalance: 10,
    });
    sam = await createMember(tenant, 'member', {
      name: 'Sam Okoro',
      email: 'sam@example.com',
      creditBalance: 3,
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  // Async, so that calling it sends the request at once.
  async function transfer(from: Member, body: Record<string, unknown>) {
    return request(app.server).post('/api/credits/transfer').set(authHeader(from)).send(body);
  }

  async function history(member: Member): Promise<CreditSummary> {
    const response = await request(app.server).get('/api/credits').set(authHeader(member));
    expect(response.status).toBe(200);
    return response.body;
  }

  async function expectNothingMoved() {
    expect(await creditTotals(robin.id)).toEqual({ balance: 10, ledger: 10 });
    expect(await creditTotals(sam.id)).toEqual({ balance: 3, ledger: 3 });
    expect(await prisma.creditLedger.count({ where: { type: 'transfer' } })).toBe(0);
  }

  it('moves credits and keeps each balance equal to its ledger', async () => {
    const response = await transfer(robin, { email: 'sam@example.com', amount: 4 });

    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({
      balance: 6,
      entry: { type: 'transfer', amount: -4, counterpartyName: 'Sam Okoro' },
    });
    expect(await creditTotals(robin.id)).toEqual({ balance: 6, ledger: 6 });
    expect(await creditTotals(sam.id)).toEqual({ balance: 7, ledger: 7 });
  });

  it('shows the transfer, the other person and the note in both histories', async () => {
    await transfer(robin, { email: 'sam@example.com', amount: 4, note: '  For Tuesday  ' });

    const sent = await history(robin);
    const received = await history(sam);

    expect(sent.balance).toBe(6);
    expect(sent.entries[0]).toMatchObject({
      type: 'transfer',
      amount: -4,
      note: 'For Tuesday',
      counterpartyName: 'Sam Okoro',
    });
    expect(received.balance).toBe(7);
    expect(received.entries[0]).toMatchObject({
      type: 'transfer',
      amount: 4,
      note: 'For Tuesday',
      counterpartyName: 'Robin Vale',
    });
    // Transfers are neither purchases, spending nor refunds.
    expect(sent).toMatchObject({ purchased: 10, spent: 0, refunded: 0 });
    expect(received).toMatchObject({ purchased: 3, spent: 0, refunded: 0 });
  });

  it('shows admins the transfer in the member’s ledger', async () => {
    const admin = await createMember(tenant, 'admin');
    await transfer(robin, { email: 'sam@example.com', amount: 4 });

    const response = await request(app.server).get(`/api/members/${sam.id}`).set(authHeader(admin));

    expect(response.body.ledger[0]).toMatchObject({
      type: 'transfer',
      counterpartyName: 'Robin Vale',
    });
  });

  it('refers to the other member instead of copying their details', async () => {
    await transfer(robin, { email: 'sam@example.com', amount: 4 });

    const rows = await prisma.creditLedger.findMany({ where: { type: 'transfer' } });
    expect(rows.map(({ note }) => note)).toEqual([null, null]);
    await prisma.member.update({ where: { id: sam.id }, data: { name: 'Former member' } });
    expect((await history(robin)).entries[0].counterpartyName).toBe('Former member');
  });

  it('can send the whole balance', async () => {
    expect((await transfer(robin, { email: 'sam@example.com', amount: 10 })).status).toBe(201);
    expect(await creditTotals(robin.id)).toEqual({ balance: 0, ledger: 0 });
  });

  it.each([11, MAX_INT + 1])('refuses %i credits when the balance is 10', async (amount) => {
    const response = await transfer(robin, { email: 'sam@example.com', amount });

    expect(response.status).toBe(402);
    expect(response.body.error).toMatchObject({
      code: 'INSUFFICIENT_CREDITS',
      message: 'You only have 10 credits',
    });
    await expectNothingMoved();
  });

  it.each([
    ['zero', { amount: 0 }],
    ['a negative amount', { amount: -5 }],
    ['a fraction', { amount: 1.5 }],
    ['text', { amount: '4' }],
    ['no amount', {}],
    ['something that is not an email', { amount: 4, email: 'sam' }],
    ['a note that is too long', { amount: 4, note: 'x'.repeat(281) }],
  ])('rejects %s', async (_, body) => {
    const response = await transfer(robin, { email: 'sam@example.com', ...body });
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    await expectNothingMoved();
  });

  it('finds the recipient whatever the case and spacing of the email', async () => {
    expect((await transfer(robin, { email: '  SAM@Example.com ', amount: 1 })).status).toBe(201);
  });

  it('refuses a transfer to yourself', async () => {
    const response = await transfer(robin, { email: ' ROBIN@example.com ', amount: 1 });
    expect(response.status).toBe(400);
    expect(response.body.error.message).toBe('You cannot transfer credits to yourself');
    await expectNothingMoved();
  });

  it('answers the same for unknown, deactivated and other-workspace recipients', async () => {
    await createMember(tenant, 'member', { email: 'inactive@example.com', isActive: false });
    const elsewhere = await createMember(await createTenant(), 'member', {
      email: 'elsewhere@example.com',
    });

    const responses = await Promise.all(
      ['nobody', 'inactive', 'elsewhere'].map((name) =>
        transfer(robin, { email: `${name}@example.com`, amount: 1 }),
      ),
    );

    for (const response of responses) {
      expect(response.status).toBe(404);
      expect(response.body).toEqual(responses[0].body);
    }
    expect(responses[0].body.error.code).toBe('RECIPIENT_NOT_FOUND');
    expect(await creditTotals(elsewhere.id)).toEqual({ balance: 100, ledger: 100 });
    await expectNothingMoved();
  });

  it('needs a signed-in, active member', async () => {
    const anonymous = await request(app.server)
      .post('/api/credits/transfer')
      .send({ email: 'sam@example.com', amount: 1 });
    expect(anonymous.status).toBe(401);

    await prisma.member.update({ where: { id: robin.id }, data: { isActive: false } });
    expect((await transfer(robin, { email: 'sam@example.com', amount: 1 })).status).toBe(401);
    await expectNothingMoved();
  });

  it('does not let an admin post a transfer entry by hand', async () => {
    const admin = await createMember(tenant, 'admin');
    const response = await request(app.server)
      .post(`/api/members/${sam.id}/credits`)
      .set(authHeader(admin))
      .send({ amount: 5, type: 'transfer' });
    expect(response.status).toBe(400);
    await expectNothingMoved();
  });

  describe('email', () => {
    it('tells the recipient who sent what', async () => {
      const send = vi.spyOn(mailer, 'sendMail').mockResolvedValue();
      await transfer(robin, { email: 'sam@example.com', amount: 1, note: 'Enjoy <3' });

      expect(send).toHaveBeenCalledTimes(1);
      const [message, tenantId] = send.mock.calls[0];
      expect(tenantId).toBe(tenant.id);
      expect(message).toMatchObject({
        to: 'sam@example.com',
        subject: 'You received credits at Harbor',
      });
      expect(message.text).toContain('Robin Vale sent you 1 credit at Harbor.');
      expect(message.text).toContain('Note: Enjoy <3');
      expect(message.text).toContain('Your balance is now 4 credits.');
      expect(message.html).toContain('Enjoy &lt;3');
    });

    it('does not undo the transfer when sending fails', async () => {
      vi.spyOn(mailer, 'sendMail').mockRejectedValue(new Error('SMTP down'));
      vi.spyOn(console, 'error').mockImplementation(() => {});

      expect((await transfer(robin, { email: 'sam@example.com', amount: 4 })).status).toBe(201);
      expect(await creditTotals(sam.id)).toEqual({ balance: 7, ledger: 7 });
    });

    it('sends nothing for a refused transfer', async () => {
      const send = vi.spyOn(mailer, 'sendMail').mockResolvedValue();
      await transfer(robin, { email: 'sam@example.com', amount: 11 });
      expect(send).not.toHaveBeenCalled();
    });
  });

  describe('simultaneous requests and failures', () => {
    it('never overspends when transfers arrive together', async () => {
      const responses = await Promise.all(
        Array.from({ length: 8 }, () => transfer(robin, { email: 'sam@example.com', amount: 4 })),
      );

      const statuses = responses.map(({ status }) => status);
      expect(statuses.filter((status) => status === 201)).toHaveLength(2);
      expect(statuses.filter((status) => status === 402)).toHaveLength(6);
      expect(await creditTotals(robin.id)).toEqual({ balance: 2, ledger: 2 });
      expect(await creditTotals(sam.id)).toEqual({ balance: 11, ledger: 11 });
    });

    it('completes opposite transfers without a deadlock', async () => {
      const [a, b] = await Promise.all([
        createMember(tenant, 'member', { creditBalance: 100 }),
        createMember(tenant, 'member', { creditBalance: 100 }),
      ]);

      const responses = await Promise.all(
        Array.from({ length: 30 }, (_, index) =>
          index % 2 === 0
            ? transfer(a, { email: b.email, amount: 2 })
            : transfer(b, { email: a.email, amount: 1 }),
        ),
      );

      expect(responses.map(({ status }) => status)).toEqual(Array(30).fill(201));
      expect(await creditTotals(a.id)).toEqual({ balance: 85, ledger: 85 });
      expect(await creditTotals(b.id)).toEqual({ balance: 115, ledger: 115 });
    });

    // Members are updated in id order, so each case makes a different side go second.
    it.each([
      ['a-sender', 'z-recipient'],
      ['z-sender', 'a-recipient'],
    ])(
      'undoes everything if the credit cannot be added (%s, %s)',
      async (senderId, recipientId) => {
        const sender = await createMember(tenant, 'member', { id: senderId, creditBalance: 10 });
        const recipient = await createMember(tenant, 'member', {
          id: recipientId,
          // The largest value the column holds, so adding to it fails in the database.
          creditBalance: MAX_INT,
        });

        const response = await transfer(sender, { email: recipient.email, amount: 1 });

        expect(response.status).toBe(500);
        expect(await creditTotals(sender.id)).toEqual({ balance: 10, ledger: 10 });
        expect(await creditTotals(recipient.id)).toEqual({ balance: MAX_INT, ledger: MAX_INT });
      },
    );

    it('refuses a recipient who is deactivated while the transfer waits', async () => {
      const pending = await prisma.$transaction(async (tx) => {
        await tx.member.update({ where: { id: sam.id }, data: { isActive: false } });
        // Sent while the change is uncommitted, so the first check still sees an active member.
        const response = transfer(robin, { email: 'sam@example.com', amount: 4 });
        await vi.waitFor(
          async () => {
            const [{ waiting }] = await prisma.$queryRaw<[{ waiting: number }]>`
              SELECT count(*)::int AS waiting FROM pg_stat_activity
              WHERE datname = current_database() AND wait_event_type = 'Lock'`;
            expect(waiting).toBe(1);
          },
          { timeout: 3000 },
        );
        return { response };
      });

      expect((await pending.response).status).toBe(404);
      await expectNothingMoved();
    });
  });
});
