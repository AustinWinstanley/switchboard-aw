import type { FastifyInstance } from 'fastify';
import { generateInvoiceSchema } from '@switchboard/shared';
import { httpErrors } from '../lib/httpErrors';
import { authenticate, requireRole } from '../plugins/auth';
import {
  generateInvoiceForMonth,
  getInvoice,
  listInvoices,
  markInvoicePaid,
} from '../services/invoiceService';

interface IdParams {
  id: string;
}

export async function invoiceRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', authenticate);
  app.addHook('preHandler', requireRole('admin'));

  app.get('/invoices', async (request) => {
    return listInvoices(request.user.tenantId);
  });

  app.get<{ Params: IdParams }>('/invoices/:id', async (request) => {
    return getInvoice(request.user.tenantId, request.params.id);
  });

  app.post('/invoices/generate', async (request, reply) => {
    const parsed = generateInvoiceSchema.safeParse(request.body);
    if (!parsed.success) {
      throw httpErrors.badRequest(parsed.error.issues[0]?.message ?? 'Invalid request body');
    }
    const invoice = await generateInvoiceForMonth(request.user.tenantId, parsed.data.month, {
      notify: true,
    });
    return reply.code(201).send(invoice);
  });

  app.post<{ Params: IdParams }>('/invoices/:id/pay', async (request) => {
    return markInvoicePaid(request.user.tenantId, request.params.id);
  });
}
