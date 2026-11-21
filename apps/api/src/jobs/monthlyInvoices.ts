import { prisma, disconnect } from '../db';
import { monthRange, previousMonth } from '../lib/time';
import { generateInvoiceForMonth } from '../services/invoiceService';

interface JobResult {
  tenant: string;
  month: string;
  outcome: 'generated' | 'exists' | 'failed';
  detail?: string;
}

/**
 * Generates last month's invoice for every workspace that does not have one
 * yet. Scheduled for the 1st of each month; safe to run more than once.
 */
export async function runMonthlyInvoices(reference = new Date()): Promise<JobResult[]> {
  const tenants = await prisma.tenant.findMany({ orderBy: { name: 'asc' } });
  const results: JobResult[] = [];

  for (const tenant of tenants) {
    const month = previousMonth(reference, tenant.timezone);
    const period = monthRange(month, tenant.timezone);

    const existing = await prisma.invoice.findUnique({
      where: {
        tenantId_periodStart: {
          tenantId: tenant.id,
          periodStart: new Date(`${period.firstDay}T00:00:00.000Z`),
        },
      },
    });
    if (existing) {
      results.push({ tenant: tenant.slug, month, outcome: 'exists', detail: existing.number });
      continue;
    }

    try {
      const invoice = await generateInvoiceForMonth(tenant.id, month, { notify: true });
      results.push({ tenant: tenant.slug, month, outcome: 'generated', detail: invoice.number });
    } catch (err) {
      results.push({
        tenant: tenant.slug,
        month,
        outcome: 'failed',
        detail: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return results;
}

const invokedDirectly = process.argv[1]?.endsWith('monthlyInvoices.ts');
if (invokedDirectly) {
  runMonthlyInvoices()
    .then((results) => {
      for (const result of results) {
        console.info(
          `${result.tenant} ${result.month}: ${result.outcome}${result.detail ? ` (${result.detail})` : ''}`,
        );
      }
      if (results.some((result) => result.outcome === 'failed')) process.exitCode = 1;
    })
    .catch((err) => {
      console.error(err);
      process.exitCode = 1;
    })
    .finally(() => disconnect());
}
