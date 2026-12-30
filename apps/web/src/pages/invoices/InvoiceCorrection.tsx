import type { InvoiceDetail, InvoiceFigures } from '@switchboard/shared';
import { formatMoney } from '@switchboard/shared';
import { Table, Td, Th } from '../../components/Table';
import { formatDay } from '../../lib/dates';

interface InvoiceCorrectionProps {
  invoice: InvoiceDetail;
  timezone: string;
}

/** What an invoice said and what is right, if it did not add up when it was issued. */
export function InvoiceCorrection({ invoice, timezone }: InvoiceCorrectionProps) {
  const { correction, currency } = invoice;
  if (!correction) return null;

  const rows: [string, keyof InvoiceFigures][] = [
    ['Subtotal', 'subtotal'],
    [invoice.taxLabel, 'tax'],
    ['Total', 'total'],
  ];
  const signed = (amount: number) => `${amount > 0 ? '+' : ''}${formatMoney(amount, currency)}`;

  return (
    <section aria-labelledby="correction-heading" className="mt-6">
      <h2 id="correction-heading" className="text-base font-semibold text-slate-900">
        Correction {correction.number}
      </h2>
      <p className="mb-3 mt-1 text-sm text-slate-600">
        {formatDay(correction.createdAt, timezone)} · {correction.reason}{' '}
        {correction.invoiceChanged
          ? 'The invoice was not paid at the time, so it now shows the corrected figures.'
          : 'The invoice was already paid, so it is kept exactly as it was issued.'}{' '}
        This correction does not charge or refund anything.
      </p>
      <Table>
        <thead className="bg-slate-50">
          <tr>
            <Th>Figure</Th>
            <Th align="right">As issued</Th>
            <Th align="right">Corrected</Th>
            <Th align="right">Difference</Th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map(([label, figure]) => (
            <tr key={figure}>
              <th scope="row" className="px-4 py-3 text-left font-normal text-slate-700">
                {label}
              </th>
              <Td align="right">{formatMoney(correction.original[figure], currency)}</Td>
              <Td align="right" className="font-semibold">
                {formatMoney(correction.corrected[figure], currency)}
              </Td>
              <Td align="right">{signed(correction.difference[figure])}</Td>
            </tr>
          ))}
        </tbody>
      </Table>
    </section>
  );
}
