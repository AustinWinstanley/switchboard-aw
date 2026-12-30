import { useState, type SubmitEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  formatMoney,
  generateInvoiceSchema,
  type InvoiceDto,
  type InvoiceFigures,
} from '@switchboard/shared';
import { errorMessage } from '../../api/client';
import { useGenerateInvoice, useInvoices } from '../../api/invoices';
import { useSession } from '../../auth/AuthContext';
import { Alert, QueryError } from '../../components/Alert';
import { InvoiceStatusBadge } from '../../components/Badge';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { EmptyState } from '../../components/EmptyState';
import { TextField } from '../../components/FormField';
import { PageHeader } from '../../components/PageHeader';
import { PageLoader } from '../../components/Spinner';
import { Table, Td, Th } from '../../components/Table';
import { useToast } from '../../components/Toast';
import { formatDateRange, previousMonthIn } from '../../lib/dates';

interface FigureCellProps {
  invoice: InvoiceDto;
  figure: keyof InvoiceFigures;
}

/** A figure as issued. If the invoice was already paid when it was corrected, the right one is below. */
function FigureCell({ invoice, figure }: FigureCellProps) {
  const isTotal = figure === 'total';
  const correction = invoice.correction?.invoiceChanged ? null : invoice.correction;
  // The corrected total is always shown, so that every corrected invoice can be seen to have one.
  const showCorrected = correction && (isTotal || correction.difference[figure] !== 0);

  return (
    <Td align="right" className={isTotal ? 'font-semibold text-slate-900' : undefined}>
      {formatMoney(invoice[figure], invoice.currency)}
      {showCorrected && (
        <p className="text-xs font-normal text-slate-500">
          Corrected: {formatMoney(correction.corrected[figure], invoice.currency)}
        </p>
      )}
    </Td>
  );
}

export function InvoicesPage() {
  const { tenant } = useSession();
  const toast = useToast();
  const invoices = useInvoices();
  const generateInvoice = useGenerateInvoice();
  const [month, setMonth] = useState(() => previousMonthIn(tenant.timezone));
  const [monthError, setMonthError] = useState<string>();

  function handleGenerate(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = generateInvoiceSchema.safeParse({ month });
    setMonthError(parsed.success ? undefined : 'Choose a billing month');
    if (!parsed.success) return;
    generateInvoice.mutate(parsed.data, {
      onSuccess: (invoice) => toast.success(`Invoice ${invoice.number} generated`),
    });
  }

  return (
    <>
      <PageHeader title="Invoices" description="Monthly invoices for this workspace." />

      <Card className="mb-6">
        <form onSubmit={handleGenerate} noValidate className="flex flex-wrap items-start gap-3">
          <TextField
            label="Billing month"
            type="month"
            className="w-48"
            value={month}
            onChange={(event) => setMonth(event.target.value)}
            error={monthError}
          />
          <Button type="submit" className="mt-6" loading={generateInvoice.isPending}>
            Generate invoice
          </Button>
          {generateInvoice.isError && (
            <Alert className="mt-5 flex-1">{errorMessage(generateInvoice.error)}</Alert>
          )}
        </form>
      </Card>

      {invoices.isPending ? (
        <PageLoader label="Loading invoices" />
      ) : invoices.isError ? (
        <QueryError error={invoices.error} onRetry={() => void invoices.refetch()} />
      ) : invoices.data.length === 0 ? (
        <EmptyState
          title="No invoices yet"
          description="Pick a billing month above and generate the first invoice."
        />
      ) : (
        <Table>
          <thead className="bg-slate-50">
            <tr>
              <Th>Number</Th>
              <Th>Period</Th>
              <Th>Status</Th>
              <Th align="right">Subtotal</Th>
              <Th align="right">Tax</Th>
              <Th align="right">Total</Th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {invoices.data.map((invoice) => (
              <tr key={invoice.id}>
                <Td>
                  <Link
                    to={`/invoices/${invoice.id}`}
                    className="font-medium text-brand-700 hover:underline"
                  >
                    {invoice.number}
                  </Link>
                </Td>
                <Td className="whitespace-nowrap">
                  {formatDateRange(invoice.periodStart, invoice.periodEnd)}
                </Td>
                <Td>
                  <InvoiceStatusBadge status={invoice.status} />
                </Td>
                <FigureCell invoice={invoice} figure="subtotal" />
                <FigureCell invoice={invoice} figure="tax" />
                <FigureCell invoice={invoice} figure="total" />
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </>
  );
}
