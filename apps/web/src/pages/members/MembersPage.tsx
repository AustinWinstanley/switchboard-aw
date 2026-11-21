import clsx from 'clsx';
import { useState } from 'react';
import { ROLE_RANK, type MemberListItem } from '@switchboard/shared';
import { useMembers } from '../../api/members';
import { useSession } from '../../auth/AuthContext';
import { QueryError } from '../../components/Alert';
import { ActiveBadge, RoleBadge } from '../../components/Badge';
import { Button } from '../../components/Button';
import { EmptyState } from '../../components/EmptyState';
import { PageHeader } from '../../components/PageHeader';
import { PageLoader } from '../../components/Spinner';
import { Table, Td, Th } from '../../components/Table';
import { formatDay } from '../../lib/dates';
import { useSort, type SortAccessors } from '../../lib/useSort';
import { AddMemberModal } from './AddMemberModal';
import { MemberDrawer } from './MemberDrawer';

type SortKey =
  | 'name'
  | 'email'
  | 'role'
  | 'company'
  | 'creditBalance'
  | 'bookingCount'
  | 'lastBookingAt'
  | 'isActive';

const ACCESSORS: SortAccessors<MemberListItem, SortKey> = {
  name: (member) => member.name,
  email: (member) => member.email,
  role: (member) => ROLE_RANK[member.role],
  company: (member) => member.company,
  creditBalance: (member) => member.creditBalance,
  bookingCount: (member) => member.bookingCount,
  lastBookingAt: (member) => member.lastBookingAt,
  isActive: (member) => member.isActive,
};

const COLUMNS: { key: SortKey; label: string; align?: 'right' }[] = [
  { key: 'name', label: 'Name' },
  { key: 'email', label: 'Email' },
  { key: 'role', label: 'Role' },
  { key: 'company', label: 'Company' },
  { key: 'creditBalance', label: 'Credits', align: 'right' },
  { key: 'bookingCount', label: 'Bookings', align: 'right' },
  { key: 'lastBookingAt', label: 'Last booking' },
  { key: 'isActive', label: 'Status' },
];

export function MembersPage() {
  const { tenant } = useSession();
  const members = useMembers();
  const [adding, setAdding] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const { sorted, sort, toggleSort } = useSort(members.data ?? [], ACCESSORS, {
    key: 'name',
    direction: 'asc',
  });

  return (
    <>
      <PageHeader
        title="Members"
        description={`Everyone with an account at ${tenant.name}.`}
        actions={<Button onClick={() => setAdding(true)}>Add member</Button>}
      />

      {members.isPending ? (
        <PageLoader label="Loading members" />
      ) : members.isError ? (
        <QueryError error={members.error} onRetry={() => void members.refetch()} />
      ) : sorted.length === 0 ? (
        <EmptyState title="No members yet" description="Add the first member to get started." />
      ) : (
        <Table>
          <thead className="bg-slate-50">
            <tr>
              {COLUMNS.map((column) => (
                <Th
                  key={column.key}
                  align={column.align}
                  sorted={sort.key === column.key ? sort.direction : null}
                  onSort={() => toggleSort(column.key)}
                >
                  {column.label}
                </Th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {sorted.map((member) => (
              <tr
                key={member.id}
                onClick={() => setSelectedId(member.id)}
                className={clsx(
                  'cursor-pointer hover:bg-slate-50',
                  member.id === selectedId && 'bg-brand-50',
                )}
              >
                <Td>
                  {/* The click bubbles to the row; the button makes it keyboard reachable. */}
                  <button type="button" className="font-medium text-slate-900 hover:underline">
                    {member.name}
                  </button>
                </Td>
                <Td>{member.email}</Td>
                <Td>
                  <RoleBadge role={member.role} />
                </Td>
                <Td>{member.company ?? '—'}</Td>
                <Td align="right">{member.creditBalance}</Td>
                <Td align="right">{member.bookingCount}</Td>
                <Td className="whitespace-nowrap">
                  {member.lastBookingAt
                    ? formatDay(member.lastBookingAt, tenant.timezone)
                    : 'Never'}
                </Td>
                <Td>
                  <ActiveBadge active={member.isActive} />
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}

      {adding && <AddMemberModal onClose={() => setAdding(false)} />}
      {selectedId && <MemberDrawer memberId={selectedId} onClose={() => setSelectedId(null)} />}
    </>
  );
}
