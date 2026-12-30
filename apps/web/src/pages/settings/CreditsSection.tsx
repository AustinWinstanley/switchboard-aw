import { useState } from 'react';
import { formatCredits } from '@switchboard/shared';
import { useCredits } from '../../api/credits';
import { useSession } from '../../auth/AuthContext';
import { QueryError } from '../../components/Alert';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { LedgerTable } from '../../components/LedgerTable';
import { PageLoader } from '../../components/Spinner';
import { SendCreditsModal } from './SendCreditsModal';

export function CreditsSection() {
  const { tenant } = useSession();
  const credits = useCredits();
  const [sending, setSending] = useState(false);

  return (
    <Card title="Credits" description="Your balance and every change to it.">
      {credits.isPending ? (
        <PageLoader label="Loading credits" />
      ) : credits.isError ? (
        <QueryError error={credits.error} onRetry={() => void credits.refetch()} />
      ) : (
        <>
          <dl className="mb-5 grid grid-cols-2 gap-4 sm:grid-cols-4">
            <div className="rounded-md bg-brand-50 px-4 py-3">
              <dt className="text-xs font-medium text-brand-700">Current balance</dt>
              <dd className="text-xl font-semibold text-brand-900">
                {formatCredits(credits.data.balance)}
              </dd>
            </div>
            {(
              [
                ['Purchased', credits.data.purchased],
                ['Spent on bookings', credits.data.spent],
                ['Refunded', credits.data.refunded],
              ] as const
            ).map(([label, amount]) => (
              <div key={label} className="rounded-md bg-slate-50 px-4 py-3">
                <dt className="text-xs font-medium text-slate-500">{label}</dt>
                <dd className="text-xl font-semibold text-slate-900">{amount}</dd>
              </div>
            ))}
          </dl>
          <div className="mb-3 flex justify-end">
            <Button
              variant="secondary"
              onClick={() => setSending(true)}
              disabled={credits.data.balance === 0}
            >
              Send credits
            </Button>
          </div>
          <LedgerTable entries={credits.data.entries} timezone={tenant.timezone} />
          {sending && (
            <SendCreditsModal balance={credits.data.balance} onClose={() => setSending(false)} />
          )}
        </>
      )}
    </Card>
  );
}
