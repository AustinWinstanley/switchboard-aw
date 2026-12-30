import clsx from 'clsx';
import { useState } from 'react';
import type { MemberSortField, SortOrder } from '@switchboard/shared';
import { useMembers } from '../../api/members';
import { useSession } from '../../auth/AuthContext';
import { QueryError } from '../../components/Alert';
import { ActiveBadge, RoleBadge } from '../../components/Badge';
import { Button } from '../../components/Button';
import { EmptyState } from '../../components/EmptyState';
import { SelectField, TextField } from '../../components/FormField';
import { PageHeader } from '../../components/PageHeader';
import { Pagination } from '../../components/Pagination';
import { PageLoader } from '../../components/Spinner';
import { Table, Td, Th } from '../../components/Table';
import { formatDay } from '../../lib/dates';
import { useDebouncedValue } from '../../lib/useDebouncedValue';
import { AddMemberModal } from './AddMemberModal';
import { MemberDrawer } from './MemberDrawer';

const PAGE_SIZE_OPTIONS = [20, 50, 100].map((size) => ({
  value: String(size),
  label: String(size),
}));

const COLUMNS: { key: MemberSortField; label: string; align?: 'right' }[] = [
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
  const [adding, setAdding] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const [searchText, setSearchText] = useState('');
  const search = useDebouncedValue(searchText.trim());
  const [sort, setSort] = useState<MemberSortField>('name');
  const [order, setOrder] = useState<SortOrder>('asc');
  const [pageSize, setPageSize] = useState(20);

  const [page, setPage] = useState(1);

  // Any change to the search, sort or page size makes a different list, so go back to page 1.
  // Done while rendering, so the old page of the new list is never requested.
  const listKey = [search, sort, order, pageSize].join('|');
  const [pagedKey, setPagedKey] = useState(listKey);
  if (pagedKey !== listKey) {
    setPagedKey(listKey);
    setPage(1);
  }

  const members = useMembers({ search, sort, order, page, pageSize });

  function toggleSort(field: MemberSortField) {
    setOrder(field === sort && order === 'asc' ? 'desc' : 'asc');
    setSort(field);
  }

  return (
    <>
      <PageHeader
        title="Members"
        description={`Everyone with an account at ${tenant.name}.`}
        actions={<Button onClick={() => setAdding(true)}>Add member</Button>}
      />

      <div className="mb-4 flex flex-wrap items-end gap-3">
        <TextField
          label="Search members"
          type="search"
          placeholder="Name or email"
          autoComplete="off"
          className="w-full sm:w-80"
          value={searchText}
          onChange={(event) => setSearchText(event.target.value)}
        />
        <SelectField
          label="Per page"
          options={PAGE_SIZE_OPTIONS}
          className="w-24"
          value={String(pageSize)}
          onChange={(event) => setPageSize(Number(event.target.value))}
        />
      </div>

      {members.isPending ? (
        <PageLoader label="Loading members" />
      ) : members.isError ? (
        <QueryError error={members.error} onRetry={() => void members.refetch()} />
      ) : members.data.total === 0 ? (
        search ? (
          <EmptyState
            title={`No members match “${search}”`}
            description="Check the spelling, or search for part of a name or email."
          />
        ) : (
          <EmptyState title="No members yet" description="Add the first member to get started." />
        )
      ) : (
        <div className={clsx(members.isPlaceholderData && 'opacity-60')}>
          <Table>
            <thead className="bg-slate-50">
              <tr>
                {COLUMNS.map((column) => (
                  <Th
                    key={column.key}
                    align={column.align}
                    sorted={sort === column.key ? order : null}
                    onSort={() => toggleSort(column.key)}
                  >
                    {column.label}
                  </Th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {members.data.items.map((member) => (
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
          <Pagination
            page={members.data.page}
            pageSize={members.data.pageSize}
            total={members.data.total}
            onPageChange={setPage}
          />
        </div>
      )}

      {adding && <AddMemberModal onClose={() => setAdding(false)} />}
      {selectedId && <MemberDrawer memberId={selectedId} onClose={() => setSelectedId(null)} />}
    </>
  );
}
