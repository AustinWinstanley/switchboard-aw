import type { Tenant } from '@prisma/client';
import { prisma, disconnect } from '../db';
import { HttpError } from '../lib/httpErrors';
import { DAY_MS, monthRange, previousMonth } from '../lib/time';
import { generateInvoiceForMonth } from '../services/invoiceService';

/**
 * How long after a month ends the job still invoices it, to make up for runs that failed. Older
 * months are only reported, so that nobody is sent an unexpected invoice for one.
 */
const CATCH_UP_MS = 3 * DAY_MS;

interface JobResult {
  tenant: string;
  month: string;
  /** `missed`: the month has no invoice, but ended too long ago to send one automatically. */
  outcome: 'generated' | 'exists' | 'missed' | 'failed';
  detail?: string;
}

/** Null if the workspace did not exist yet in the month that ended last. */
async function invoiceLastMonth(tenant: Tenant, reference: Date): Promise<JobResult | null> {
  const month = previousMonth(reference, tenant.timezone);
  const period = monthRange(month, tenant.timezone);
  if (tenant.createdAt >= period.end) return null;

  const existing = await prisma.invoice.findUnique({
    where: {
      tenantId_periodStart: {
        tenantId: tenant.id,
        periodStart: new Date(`${period.firstDay}T00:00:00.000Z`),
      },
    },
  });
  if (existing) return { tenant: tenant.slug, month, outcome: 'exists', detail: existing.number };

  if (reference.getTime() - period.end.getTime() > CATCH_UP_MS) {
    const detail = 'generate it from the Invoices page if it is needed';
    return { tenant: tenant.slug, month, outcome: 'missed', detail };
  }

  try {
    const invoice = await generateInvoiceForMonth(tenant.id, month, {
      notify: true,
      onlyIfMissing: true,
    });
    return { tenant: tenant.slug, month, outcome: 'generated', detail: invoice.number };
  } catch (err) {
    // Another run or an admin got there first, and has sent the email.
    if (err instanceof HttpError && err.statusCode === 409) {
      return { tenant: tenant.slug, month, outcome: 'exists', detail: err.message };
    }
    throw err;
  }
}

/**
 * Invoices every workspace for the month that ended last in its own timezone. Months end at a
 * different moment in each timezone, so this has to run every hour. It never replaces an invoice,
 * and it is safe to run at any time and on several instances at once.
 */
export async function runMonthlyInvoices(reference = new Date()): Promise<JobResult[]> {
  const tenants = await prisma.tenant.findMany({ orderBy: { name: 'asc' } });
  const results: JobResult[] = [];

  for (const tenant of tenants) {
    try {
      const result = await invoiceLastMonth(tenant, reference);
      if (result) results.push(result);
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      results.push({ tenant: tenant.slug, month: 'last month', outcome: 'failed', detail });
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
      // A missed month also needs someone to act, so it must not pass unnoticed.
      if (results.some(({ outcome }) => outcome === 'failed' || outcome === 'missed')) {
        process.exitCode = 1;
      }
    })
    .catch((err) => {
      console.error(err);
      process.exitCode = 1;
    })
    .finally(() => disconnect());
}
