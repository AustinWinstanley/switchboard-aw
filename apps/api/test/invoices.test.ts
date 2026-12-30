import type { Member, Resource, Tenant } from '@prisma/client';
import type { InvoiceDetail } from '@switchboard/shared';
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
});
