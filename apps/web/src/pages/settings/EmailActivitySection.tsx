import clsx from 'clsx';
import { useState } from 'react';
import { useEmailLog } from '../../api/tenant';
import { useSession } from '../../auth/AuthContext';
import { QueryError } from '../../components/Alert';
import { Badge } from '../../components/Badge';
import { Card } from '../../components/Card';
import { Pagination } from '../../components/Pagination';
import { PageLoader } from '../../components/Spinner';
import { Table, Td, Th } from '../../components/Table';
import { formatDateTime } from '../../lib/dates';

const PAGE_SIZE = 20;

export function EmailActivitySection() {
  const { tenant } = useSession();
  const [page, setPage] = useState(1);
  const emails = useEmailLog(page, PAGE_SIZE);

  return (
    <Card title="Email activity" description="Messages this workspace has sent to its members.">
      {emails.isPending ? (
        <PageLoader label="Loading email activity" />
      ) : emails.isError ? (
        <QueryError error={emails.error} onRetry={() => void emails.refetch()} />
      ) : emails.data.items.length === 0 ? (
        <p className="py-2 text-sm text-slate-500">No emails have been sent yet</p>
      ) : (
        <div className={clsx(emails.isPlaceholderData && 'opacity-60')}>
          <Table>
            <thead className="bg-slate-50">
              <tr>
                <Th>Sent</Th>
                <Th>To</Th>
                <Th>Subject</Th>
                <Th>Status</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {emails.data.items.map((email) => (
                <tr key={email.id}>
                  <Td className="whitespace-nowrap">
                    {formatDateTime(email.createdAt, tenant.timezone)}
                  </Td>
                  <Td>{email.to}</Td>
                  <Td>
                    {email.subject}
                    {email.status === 'failed' && email.error && (
                      <span className="block text-xs text-red-600">{email.error}</span>
                    )}
                  </Td>
                  <Td>
                    {email.status === 'sent' ? (
                      <Badge tone="green">Sent</Badge>
                    ) : (
                      <Badge tone="red">Failed</Badge>
                    )}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
          <Pagination
            page={emails.data.page}
            pageSize={emails.data.pageSize}
            total={emails.data.total}
            onPageChange={setPage}
          />
        </div>
      )}
    </Card>
  );
}
