import { useState, type SubmitEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { UtilizationReport } from '@switchboard/shared';
import { useUtilization } from '../../api/utilization';
import { QueryError } from '../../components/Alert';
import { Badge } from '../../components/Badge';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { EmptyState } from '../../components/EmptyState';
import { TextField } from '../../components/FormField';
import { PageHeader } from '../../components/PageHeader';
import { PageLoader } from '../../components/Spinner';
import { Table, Td, Th } from '../../components/Table';
import { formatDateRange, formatLocalDate, isLocalDate } from '../../lib/dates';

export function UtilizationPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const from = searchParams.get('from') ?? '';
  const to = searchParams.get('to') ?? '';
  const report = useUtilization({ from: from || undefined, to: to || undefined });

  return (
    <>
      <PageHeader
        title="Utilization"
        description="How much of each resource's opening hours was booked, week by week. Cancelled bookings do not count."
      />

      {/* The key resets the fields when the range changes in some other way, such as going back. */}
      <RangeForm
        key={`${from}/${to}`}
        from={from}
        to={to}
        onShow={(range) => setSearchParams(range)}
        onReset={() => setSearchParams({})}
      />

      {report.isPending ? (
        <PageLoader label="Loading utilization" />
      ) : report.isError ? (
        <QueryError error={report.error} onRetry={() => void report.refetch()} />
      ) : report.data.resources.length === 0 ? (
        <EmptyState
          title="No resources to report on"
          description="Add a resource to see how much of its time is booked."
        />
      ) : (
        <UtilizationTable report={report.data} />
      )}
    </>
  );
}

interface RangeFormProps {
  from: string;
  to: string;
  onShow: (range: { from: string; to: string }) => void;
  onReset: () => void;
}

function RangeForm({ from, to, onShow, onReset }: RangeFormProps) {
  const [range, setRange] = useState({ from, to });
  const [errors, setErrors] = useState<{ from?: string; to?: string }>({});

  function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const found = {
      from: isLocalDate(range.from) ? undefined : 'Choose the first day',
      to: !isLocalDate(range.to)
        ? 'Choose the last day'
        : range.to < range.from
          ? 'Choose a day on or after From'
          : undefined,
    };
    setErrors(found);
    if (!found.from && !found.to) onShow(range);
  }

  return (
    <Card className="mb-6">
      <form onSubmit={handleSubmit} noValidate className="flex flex-wrap items-start gap-3">
        <TextField
          label="From"
          type="date"
          className="w-44"
          value={range.from}
          onChange={(event) => setRange({ ...range, from: event.target.value })}
          error={errors.from}
        />
        <TextField
          label="To"
          type="date"
          className="w-44"
          value={range.to}
          onChange={(event) => setRange({ ...range, to: event.target.value })}
          error={errors.to}
        />
        <Button type="submit" className="mt-6">
          Show
        </Button>
        <Button variant="secondary" className="mt-6" onClick={onReset}>
          Last 8 weeks
        </Button>
      </form>
    </Card>
  );
}

function UtilizationTable({ report }: { report: UtilizationReport }) {
  return (
    <>
      <p className="mb-3 text-sm text-slate-600">
        Showing {formatDateRange(report.from, report.to)}, in whole weeks from Monday to Sunday.
        Every week is measured against current opening hours.
      </p>
      <Table>
        <thead className="bg-slate-50">
          <tr>
            <Th>Resource</Th>
            {report.weekStarts.map((weekStart) => (
              <Th key={weekStart} align="right">
                <span className="whitespace-nowrap">{formatLocalDate(weekStart, 'MMM d')}</span>
              </Th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {report.resources.map((resource) => (
            <tr key={resource.id}>
              <Td className="whitespace-nowrap font-medium text-slate-900">
                {resource.name} {!resource.isActive && <Badge>Inactive</Badge>}
              </Td>
              {resource.weeks.map((week, index) => (
                <Td key={report.weekStarts[index]} align="right">
                  {week.percent}%
                </Td>
              ))}
            </tr>
          ))}
        </tbody>
      </Table>
    </>
  );
}
