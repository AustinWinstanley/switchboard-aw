import { useState, type SubmitEvent } from 'react';
import { Link } from 'react-router-dom';
import { formatMoney, generateInvoiceSchema } from '@switchboard/shared';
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
                <Td align="right">{formatMoney(invoice.subtotal, invoice.currency)}</Td>
                <Td align="right">{formatMoney(invoice.tax, invoice.currency)}</Td>
                <Td align="right" className="font-semibold text-slate-900">
                  {formatMoney(invoice.total, invoice.currency)}
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </>
  );
}
