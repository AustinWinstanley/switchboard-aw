import type { Member, Prisma, Resource, Tenant } from '@prisma/client';
import type { InvoiceDetail } from '@switchboard/shared';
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

const MONTH = '2025-03';
const cents = (amount: number) => Math.round(amount * 100);

/** Books `hours` on a resource, starting at noon New York time on the given day of March 2025. */
async function book(member: Member, resource: Resource, day: number, hours: number): Promise<void> {
  const startTime = new Date(Date.UTC(2025, 2, day, 16));
  await prisma.booking.create({
    data: {
      tenantId: member.tenantId,
      memberId: member.id,
      resourceId: resource.id,
      startTime,
      endTime: new Date(startTime.getTime() + hours * 60 * 60 * 1000),
      creditCost: 1,
    },
  });
}

describe('invoices', () => {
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
    tenant = await createTenant({ platformFee: 0, taxRate: 0.2 });
    admin = await createMember(tenant, 'admin');
  });

  async function generate(as: Member = admin): Promise<InvoiceDetail> {
    const response = await request(app.server)
      .post('/api/invoices/generate')
      .set(authHeader(as))
      .send({ month: MONTH });
    expect(response.status).toBe(201);
    return response.body as InvoiceDetail;
  }

  describe('totals', () => {
    it('adds up exactly on the generated invoice and when it is read back', async () => {
      // Each room bills 1.5 x 0.35 = 0.525, printed as 0.53.
      for (const [index, name] of ['A', 'B', 'C'].entries()) {
        const room = await createResource(tenant, { name, hourlyRate: 0.35 });
        await book(admin, room, 10 + index, 1.5);
      }

      const generated = await generate();
      expect(generated.lineItems.map((line) => line.amount)).toEqual([0.53, 0.53, 0.53]);
      expect(generated).toMatchObject({ subtotal: 1.59, tax: 0.32, total: 1.91 });

      const detail = await request(app.server)
        .get(`/api/invoices/${generated.id}`)
        .set(authHeader(admin));
      expect(detail.body).toEqual(generated);

      const list = await request(app.server).get('/api/invoices').set(authHeader(admin));
      expect(list.body).toEqual([
        expect.objectContaining({ subtotal: 1.59, tax: 0.32, total: 1.91 }),
      ]);
    });

    it('rounds tax before adding it to the total', async () => {
      const room = await createResource(tenant, { hourlyRate: 0.35 });
      await prisma.tenant.update({ where: { id: tenant.id }, data: { taxRate: 0.08875 } });
      await book(admin, room, 10, 1.5);
      await book(admin, room, 11, 2);

      const { lineItems, subtotal, tax, total } = await generate();
      expect(lineItems.map((line) => line.amount)).toEqual([1.23]);
      expect({ subtotal, tax, total }).toEqual({ subtotal: 1.23, tax: 0.11, total: 1.34 });
      expect(cents(subtotal) + cents(tax)).toBe(cents(total));
    });

    it('issues a zero invoice when nothing was billable', async () => {
      expect(await generate()).toMatchObject({ lineItems: [], subtotal: 0, tax: 0, total: 0 });
    });
  });

  describe('regenerating and paying', () => {
    let room: Resource;

    beforeEach(async () => {
      room = await createResource(tenant, { hourlyRate: 40 });
      await book(admin, room, 10, 2);
    });

    const requestGenerate = () =>
      request(app.server)
        .post('/api/invoices/generate')
        .set(authHeader(admin))
        .send({ month: MONTH });
    const requestPay = (invoiceId: string) =>
      request(app.server).post(`/api/invoices/${invoiceId}/pay`).set(authHeader(admin));
    const storedInvoices = () =>
      prisma.invoice.findMany({ where: { tenantId: tenant.id }, include: { lineItems: true } });

    /**
     * Makes a change in an open transaction, sends a request that has to wait for it, then commits.
     * This forces the two to overlap, instead of hoping that they do.
     */
    async function sendWhileUncommitted(
      change: (tx: Prisma.TransactionClient) => Promise<unknown>,
      send: () => request.Test,
    ): Promise<request.Response> {
      let pending: Promise<request.Response> | undefined;
      await prisma.$transaction(async (tx) => {
        await change(tx);
        pending = send().then((response) => response);
        await vi.waitFor(async () => {
          const [{ waiting }] = await prisma.$queryRaw<[{ waiting: bigint }]>`
            SELECT COUNT(*) AS waiting FROM pg_stat_activity
            WHERE datname = current_database() AND wait_event_type = 'Lock'`;
          expect(Number(waiting)).toBe(1);
        }, 3000);
      });
      return pending as Promise<request.Response>;
    }

    it('replaces an unpaid invoice with up-to-date figures', async () => {
      const original = await generate();
      await book(admin, room, 11, 1);

      const regenerated = await generate();

      expect(regenerated).toMatchObject({ number: original.number, subtotal: 120 });
      expect((await storedInvoices()).map((invoice) => invoice.id)).toEqual([regenerated.id]);
    });

    it('keeps the existing invoice when the replacement cannot be saved', async () => {
      await generate();
      const before = await storedInvoices();
      // Invoice numbers are unique across workspaces, so taking on a used prefix makes saving fail.
      const other = await createTenant({ invoicePrefix: 'OTH' });
      await generate(await createMember(other, 'admin'));
      await prisma.tenant.update({ where: { id: tenant.id }, data: { invoicePrefix: 'OTH' } });

      const response = await requestGenerate();

      expect(response.status).toBe(500);
      expect(await storedInvoices()).toEqual(before);
    });

    it('refuses to replace a paid invoice', async () => {
      const { id } = await generate();
      expect((await requestPay(id)).status).toBe(200);
      const before = await storedInvoices();

      const response = await requestGenerate();

      expect(response.status).toBe(409);
      expect(await storedInvoices()).toEqual(before);
    });

    it('refuses to replace an invoice that is marked paid at the same moment', async () => {
      const { id, number } = await generate();

      const response = await sendWhileUncommitted(
        (tx) => tx.invoice.update({ where: { id }, data: { status: 'paid', paidAt: new Date() } }),
        requestGenerate,
      );

      expect(response.status).toBe(409);
      expect(response.body.message).toBe(
        `Invoice ${number} has already been paid and cannot be regenerated`,
      );
      expect(await storedInvoices()).toEqual([expect.objectContaining({ id, status: 'paid' })]);
    });

    it('does not mark an invoice paid once it has been replaced', async () => {
      const { id } = await generate();

      const response = await sendWhileUncommitted(
        (tx) => tx.invoice.delete({ where: { id } }),
        () => requestPay(id),
      );

      expect(response.status).toBe(404);
    });

    it('leaves one complete invoice after simultaneous regenerations', async () => {
      await generate();

      const responses = await Promise.all(Array.from({ length: 5 }, requestGenerate));

      const statuses = responses.map((response) => response.status);
      expect(statuses).toContain(201);
      expect(statuses.filter((status) => status !== 201 && status !== 409)).toEqual([]);
      const invoices = await storedInvoices();
      expect(invoices).toHaveLength(1);
      expect(invoices[0].lineItems).toHaveLength(1);
    });

    it('leaves one invoice, and no server errors, after simultaneous first generations', async () => {
      const responses = await Promise.all(Array.from({ length: 5 }, requestGenerate));

      const statuses = responses.map((response) => response.status);
      expect(statuses).toContain(201);
      expect(statuses.filter((status) => status !== 201 && status !== 409)).toEqual([]);
      expect(await storedInvoices()).toHaveLength(1);
    });

    it('records only one of several simultaneous payments', async () => {
      const { id } = await generate();

      const responses = await Promise.all(Array.from({ length: 5 }, () => requestPay(id)));

      expect(responses.map((response) => response.status).sort()).toEqual([
        200, 409, 409, 409, 409,
      ]);
    });

    it("does not let another workspace's admin pay an invoice", async () => {
      const { id } = await generate();
      const outsider = await createMember(await createTenant({ invoicePrefix: 'OTH' }), 'admin');

      const response = await request(app.server)
        .post(`/api/invoices/${id}/pay`)
        .set(authHeader(outsider));

      expect(response.status).toBe(404);
      expect(await storedInvoices()).toEqual([expect.objectContaining({ id, status: 'issued' })]);
    });
  });
});
