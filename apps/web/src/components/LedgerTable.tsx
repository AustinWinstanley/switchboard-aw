import clsx from 'clsx';
import { LEDGER_TYPE_LABELS, type LedgerEntryDto } from '@switchboard/shared';
import { formatDateTime } from '../lib/dates';
import { Table, Td, Th } from './Table';

interface LedgerTableProps {
  entries: LedgerEntryDto[];
  timezone: string;
}

export function LedgerTable({ entries, timezone }: LedgerTableProps) {
  if (entries.length === 0) {
    return <p className="py-4 text-sm text-slate-500">No credit activity yet.</p>;
  }

  return (
    <Table>
      <thead className="bg-slate-50">
        <tr>
          <Th>Date</Th>
          <Th>Type</Th>
          <Th>Note</Th>
          <Th align="right">Amount</Th>
        </tr>
      </thead>
      <tbody className="divide-y divide-slate-100">
        {entries.map((entry) => (
          <tr key={entry.id}>
            <Td className="whitespace-nowrap">{formatDateTime(entry.createdAt, timezone)}</Td>
            <Td>{LEDGER_TYPE_LABELS[entry.type]}</Td>
            <Td>
              {entry.note ?? <span className="text-slate-400">—</span>}
              <EntryPerson entry={entry} />
            </Td>
            <Td
              align="right"
              className={clsx(
                'font-medium',
                entry.amount < 0 ? 'text-red-600' : 'text-emerald-700',
              )}
            >
              {entry.amount > 0 ? `+${entry.amount}` : entry.amount}
            </Td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}

function EntryPerson({ entry }: { entry: LedgerEntryDto }) {
  let text: string | null = null;
  if (entry.type === 'transfer') {
    text = `${entry.amount < 0 ? 'To' : 'From'} ${entry.counterpartyName ?? 'another member'}`;
  } else if (entry.createdByName) {
    text = `by ${entry.createdByName}`;
  }
  return text && <span className="block text-xs text-slate-400">{text}</span>;
}
