import type { Resource, Tenant } from '@prisma/client';
import { formatHours, formatMoney, type InvoiceDetail, type InvoiceDto } from '@switchboard/shared';
import { prisma } from '../db';
import { httpErrors } from '../lib/httpErrors';
import { HOUR_MS, isMonth, monthRange } from '../lib/time';
import { sendMail } from '../mail/mailer';
import { invoiceIssuedEmail } from '../mail/templates';
import { toInvoiceDetail, toInvoiceDto } from '../serializers';

interface DraftLine {
  resourceId: string | null;
  description: string;
  quantity: number;
  unitPrice: number;
}

interface UsageRow {
  resource: Resource;
  hours: number;
  bookings: number;
}

function roundToCents(amount: number): number {
  return Math.round(amount * 100) / 100;
}

function invoiceNumber(tenant: Tenant, month: string): string {
  return `${tenant.invoicePrefix}-${month.replace('-', '')}`;
}

/** Confirmed booking hours per resource for bookings that start inside the period. */
async function collectUsage(tenant: Tenant, start: Date, end: Date): Promise<UsageRow[]> {
  const bookings = await prisma.booking.findMany({
    where: {
      tenantId: tenant.id,
      status: 'confirmed',
      startTime: { gte: start, lt: end },
    },
    select: { resourceId: true, startTime: true, endTime: true },
  });

  const resources = await prisma.resource.findMany({ where: { tenantId: tenant.id } });
  const byId = new Map(resources.map((resource) => [resource.id, resource]));

  const usage = new Map<string, UsageRow>();
  for (const booking of bookings) {
    const resource = byId.get(booking.resourceId);
    if (!resource) continue;
    const row = usage.get(resource.id) ?? { resource, hours: 0, bookings: 0 };
    row.hours += (booking.endTime.getTime() - booking.startTime.getTime()) / HOUR_MS;
    row.bookings += 1;
    usage.set(resource.id, row);
  }

  return [...usage.values()].sort((a, b) => a.resource.name.localeCompare(b.resource.name));
}

function buildLines(tenant: Tenant, usage: UsageRow[]): DraftLine[] {
  const lines: DraftLine[] = [];
  if (tenant.platformFee > 0) {
    lines.push({
      resourceId: null,
      description: 'Switchboard platform subscription',
      quantity: 1,
      unitPrice: tenant.platformFee,
    });
  }
  for (const row of usage) {
    if (row.hours === 0 || row.resource.hourlyRate === 0) continue;
    lines.push({
      resourceId: row.resource.id,
      description: `${row.resource.name} usage (${formatHours(row.hours)} hrs, ${row.bookings} bookings)`,
      quantity: row.hours,
      unitPrice: row.resource.hourlyRate,
    });
  }
  return lines;
}

export interface GenerateOptions {
  notify?: boolean;
  issuedAt?: Date;
}

export async function generateInvoiceForMonth(
  tenantId: string,
  month: string,
  options: GenerateOptions = {},
): Promise<InvoiceDetail> {
  if (!isMonth(month)) {
    throw httpErrors.badRequest('Month must be formatted as YYYY-MM');
  }

  const tenant = await prisma.tenant.findUnique({ where: { id: tenantId } });
  if (!tenant) throw httpErrors.notFound('Workspace not found');

  const period = monthRange(month, tenant.timezone);
  if (period.end.getTime() > Date.now() && !options.issuedAt) {
    throw httpErrors.badRequest('Invoices can only be generated once the month has ended');
  }

  const periodStart = new Date(`${period.firstDay}T00:00:00.000Z`);
  const periodEnd = new Date(`${period.lastDay}T00:00:00.000Z`);

  const existing = await prisma.invoice.findUnique({
    where: { tenantId_periodStart: { tenantId, periodStart } },
  });
  if (existing?.status === 'paid') {
    throw httpErrors.conflict(
      `Invoice ${existing.number} has already been paid and cannot be regenerated`,
    );
  }

  const usage = await collectUsage(tenant, period.start, period.end);
  const lines = buildLines(tenant, usage);

  let subtotal = 0;
  for (const line of lines) {
    subtotal += line.quantity * line.unitPrice;
  }
  const tax = subtotal * tenant.taxRate;
  const total = subtotal + tax;

  if (existing) {
    await prisma.invoice.delete({ where: { id: existing.id } });
  }

  const invoice = await prisma.invoice.create({
    data: {
      tenantId,
      number: invoiceNumber(tenant, month),
      periodStart,
      periodEnd,
      status: 'issued',
      currency: tenant.currency,
      subtotal: roundToCents(subtotal),
      tax: roundToCents(tax),
      total: roundToCents(total),
      taxRate: tenant.taxRate,
      taxLabel: tenant.taxLabel,
      issuedAt: options.issuedAt ?? new Date(),
      lineItems: {
        create: lines.map((line, index) => ({
          resourceId: line.resourceId,
          description: line.description,
          quantity: line.quantity,
          unitPrice: line.unitPrice,
          amount: roundToCents(line.quantity * line.unitPrice),
          sortOrder: index,
        })),
      },
    },
    include: { lineItems: true },
  });

  if (options.notify) {
    try {
      await sendMail(
        invoiceIssuedEmail(
          tenant.contactEmail,
          tenant.name,
          invoice.number,
          formatMoney(invoice.total, invoice.currency),
          invoice.id,
        ),
        tenant.id,
      );
    } catch (err) {
      console.error(`Failed to send invoice email for ${invoice.number}`, err);
    }
  }

  return toInvoiceDetail(invoice);
}

export async function listInvoices(tenantId: string): Promise<InvoiceDto[]> {
  const invoices = await prisma.invoice.findMany({
    where: { tenantId },
    orderBy: { periodStart: 'desc' },
  });
  return invoices.map(toInvoiceDto);
}

export async function getInvoice(tenantId: string, invoiceId: string): Promise<InvoiceDetail> {
  const invoice = await prisma.invoice.findFirst({
    where: { id: invoiceId, tenantId },
    include: { lineItems: true },
  });
  if (!invoice) throw httpErrors.notFound('Invoice not found');
  return toInvoiceDetail(invoice);
}

export async function markInvoicePaid(tenantId: string, invoiceId: string): Promise<InvoiceDto> {
  const invoice = await prisma.invoice.findFirst({ where: { id: invoiceId, tenantId } });
  if (!invoice) throw httpErrors.notFound('Invoice not found');
  if (invoice.status === 'paid') {
    throw httpErrors.conflict(`Invoice ${invoice.number} is already marked as paid`);
  }

  const updated = await prisma.invoice.update({
    where: { id: invoice.id },
    data: { status: 'paid', paidAt: new Date() },
  });
  return toInvoiceDto(updated);
}
