import { Link, useParams } from 'react-router-dom';
import { formatMoney, formatPercent } from '@switchboard/shared';
import { errorMessage } from '../../api/client';
import { useInvoice, useMarkInvoicePaid } from '../../api/invoices';
import { useSession } from '../../auth/AuthContext';
import { Alert, QueryError } from '../../components/Alert';
import { InvoiceStatusBadge } from '../../components/Badge';
import { Button } from '../../components/Button';
import { PageHeader } from '../../components/PageHeader';
import { PageLoader } from '../../components/Spinner';
import { Table, Td, Th } from '../../components/Table';
import { useToast } from '../../components/Toast';
import { formatDateRange, formatDay } from '../../lib/dates';
import { InvoiceCorrection } from './InvoiceCorrection';

export function InvoiceDetailPage() {
  const { id = '' } = useParams<{ id: string }>();
  const { tenant } = useSession();
  const toast = useToast();
  const invoice = useInvoice(id);
  const markPaid = useMarkInvoicePaid();

  if (invoice.isPending) {
    return <PageLoader label="Loading invoice" />;
  }
  if (invoice.isError) {
    return <QueryError error={invoice.error} onRetry={() => void invoice.refetch()} />;
  }

  const data = invoice.data;
  const money = (amount: number) => formatMoney(amount, data.currency);
  const totals: [string, number][] = [
    ['Subtotal', data.subtotal],
    [`${data.taxLabel} (${formatPercent(data.taxRate)})`, data.tax],
  ];

  function handleMarkPaid() {
    markPaid.mutate(data.id, {
      onSuccess: () => toast.success(`Invoice ${data.number} marked as paid`),
    });
  }

  return (
    <>
      <Link to="/invoices" className="no-print text-sm text-brand-700 hover:underline">
        ← All invoices
      </Link>
      <div className="mt-2">
        <PageHeader
          title={`Invoice ${data.number}`}
          description={
            <span className="flex flex-wrap items-center gap-2">
              <InvoiceStatusBadge status={data.status} />
              {tenant.name} · {formatDateRange(data.periodStart, data.periodEnd)}
              {data.issuedAt && ` · issued ${formatDay(data.issuedAt, tenant.timezone)}`}
              {data.paidAt && ` · paid ${formatDay(data.paidAt, tenant.timezone)}`}
            </span>
          }
          actions={
            <>
              <Button variant="secondary" onClick={() => window.print()}>
                Print
              </Button>
              {data.status !== 'paid' && (
                <Button onClick={handleMarkPaid} loading={markPaid.isPending}>
                  Mark as paid
                </Button>
              )}
            </>
          }
        />
      </div>

      {markPaid.isError && (
        <Alert title="The invoice could not be marked as paid" className="mb-4">
          {errorMessage(markPaid.error)}
        </Alert>
      )}

      <Table>
        <thead className="bg-slate-50">
          <tr>
            <Th>Description</Th>
            <Th align="right">Quantity</Th>
            <Th align="right">Unit price</Th>
            <Th align="right">Amount</Th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {data.lineItems.length === 0 && (
            <tr>
              <Td colSpan={4} className="py-8 text-center text-slate-500">
                Nothing was billable in this period.
              </Td>
            </tr>
          )}
          {data.lineItems.map((item) => (
            <tr key={item.id}>
              <Td>{item.description}</Td>
              <Td align="right">{item.quantity}</Td>
              <Td align="right">{money(item.unitPrice)}</Td>
              <Td align="right">{money(item.amount)}</Td>
            </tr>
          ))}
        </tbody>
        <tfoot className="border-t border-slate-200">
          {totals.map(([label, amount]) => (
            <tr key={label}>
              <th
                scope="row"
                colSpan={3}
                className="px-4 pt-3 text-right font-normal text-slate-500"
              >
                {label}
              </th>
              <Td align="right" className="pb-0">
                {money(amount)}
              </Td>
            </tr>
          ))}
          <tr className="text-base font-semibold text-slate-900">
            <th scope="row" colSpan={3} className="px-4 py-3 text-right">
              Total
            </th>
            <Td align="right" className="text-slate-900">
              {money(data.total)}
            </Td>
          </tr>
          {data.correction && !data.correction.invoiceChanged && (
            <tr className="text-slate-600">
              <th scope="row" colSpan={3} className="px-4 pb-3 text-right font-normal">
                Corrected total
              </th>
              <Td align="right" className="pb-3 pt-0">
                {money(data.correction.corrected.total)}
              </Td>
            </tr>
          )}
        </tfoot>
      </Table>

      <InvoiceCorrection invoice={data} timezone={tenant.timezone} />
    </>
  );
}
