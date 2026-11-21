import clsx from 'clsx';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  RESOURCE_TYPES,
  RESOURCE_TYPE_LABELS,
  formatCredits,
  formatHours,
  formatMoney,
  type ResourceListItem,
  type ResourceType,
} from '@switchboard/shared';
import { useResources } from '../../api/resources';
import { useSession } from '../../auth/AuthContext';
import { QueryError } from '../../components/Alert';
import { Badge } from '../../components/Badge';
import { Button, buttonClasses } from '../../components/Button';
import { EmptyState } from '../../components/EmptyState';
import { CheckboxField } from '../../components/FormField';
import { PageHeader } from '../../components/PageHeader';
import { PageLoader } from '../../components/Spinner';
import { Tabs } from '../../components/Tabs';
import { formatDateTime, formatOpenHours, timezoneAbbreviation } from '../../lib/dates';
import { ResourceFormModal } from './ResourceFormModal';

type TypeFilter = 'all' | ResourceType;

const TYPE_TABS: { id: TypeFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'room', label: 'Rooms' },
  { id: 'desk', label: 'Desks' },
  { id: 'equipment', label: 'Equipment' },
];

export function ResourcesPage() {
  const { tenant, isAdmin } = useSession();
  const [searchParams, setSearchParams] = useSearchParams();
  const typeFilter = RESOURCE_TYPES.find((type) => type === searchParams.get('type')) ?? 'all';

  const [showInactive, setShowInactive] = useState(false);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<ResourceListItem | null>(null);

  const resources = useResources({
    type: typeFilter === 'all' ? undefined : typeFilter,
    includeInactive: isAdmin && showInactive,
  });

  return (
    <>
      <PageHeader
        title="Resources"
        description={`Rooms, desks and equipment at ${tenant.name}. Times are shown in ${timezoneAbbreviation(tenant.timezone)}.`}
        actions={isAdmin && <Button onClick={() => setCreating(true)}>New resource</Button>}
      />

      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <Tabs
          label="Resource type"
          tabs={TYPE_TABS}
          active={typeFilter}
          onChange={(next) => setSearchParams(next === 'all' ? {} : { type: next })}
        />
        {isAdmin && (
          <CheckboxField
            label="Show inactive"
            checked={showInactive}
            onChange={(event) => setShowInactive(event.target.checked)}
          />
        )}
      </div>

      {resources.isPending ? (
        <PageLoader label="Loading resources" />
      ) : resources.isError ? (
        <QueryError error={resources.error} onRetry={() => void resources.refetch()} />
      ) : resources.data.length === 0 ? (
        <EmptyState
          title="No resources here yet"
          description={
            isAdmin
              ? 'Add a room, desk or piece of equipment so members can start booking.'
              : 'Nothing of this type can be booked right now.'
          }
        />
      ) : (
        <ul
          className={clsx(
            'grid gap-4 md:grid-cols-2 xl:grid-cols-3',
            resources.isPlaceholderData && 'opacity-60',
          )}
        >
          {resources.data.map((resource) => (
            <li key={resource.id} className="flex">
              <ResourceCard
                resource={resource}
                timezone={tenant.timezone}
                currency={tenant.currency}
                onEdit={isAdmin ? () => setEditing(resource) : undefined}
              />
            </li>
          ))}
        </ul>
      )}

      {(creating || editing) && (
        <ResourceFormModal
          resource={editing ?? undefined}
          currency={tenant.currency}
          onClose={() => {
            setCreating(false);
            setEditing(null);
          }}
        />
      )}
    </>
  );
}

interface ResourceCardProps {
  resource: ResourceListItem;
  timezone: string;
  currency: string;
  // Only passed for admins.
  onEdit?: () => void;
}

function ResourceCard({ resource, timezone, currency, onEdit }: ResourceCardProps) {
  const headingId = `resource-${resource.id}`;
  const facts: [string, string][] = [
    ['Capacity', `${resource.capacity} ${resource.capacity === 1 ? 'person' : 'people'}`],
    ['Cost', `${formatCredits(resource.hourlyCreditCost)} / hour`],
    ['Open hours', formatOpenHours(resource.availableFrom, resource.availableUntil)],
    ['Upcoming bookings', String(resource.upcomingBookings)],
    [
      'Next booking',
      resource.nextBookingAt ? formatDateTime(resource.nextBookingAt, timezone) : 'None scheduled',
    ],
    ['Booked this week', `${formatHours(resource.bookedHoursThisWeek)} h`],
  ];
  if (onEdit) {
    facts.push(['Hourly rate', formatMoney(resource.hourlyRate, currency)]);
  }

  return (
    <article
      aria-labelledby={headingId}
      className="flex w-full flex-col rounded-lg border border-slate-200 bg-white p-5 shadow-sm"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id={headingId} className="truncate text-base font-semibold text-slate-900">
            {resource.name}
          </h2>
          <p className="text-sm text-slate-500">
            {RESOURCE_TYPE_LABELS[resource.type]}
            {resource.floor ? ` · ${resource.floor}` : ''}
          </p>
        </div>
        {!resource.isActive && <Badge>Inactive</Badge>}
      </div>

      {resource.description && (
        <p className="mt-3 text-sm text-slate-600">{resource.description}</p>
      )}

      <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
        {facts.map(([label, text]) => (
          <div key={label}>
            <dt className="text-xs text-slate-500">{label}</dt>
            <dd className="font-medium text-slate-800">{text}</dd>
          </div>
        ))}
      </dl>

      {resource.amenities.length > 0 && (
        <ul aria-label="Amenities" className="mt-4 flex flex-wrap gap-1.5">
          {resource.amenities.map((amenity) => (
            <li key={amenity}>
              <Badge>{amenity}</Badge>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-auto flex items-center gap-2 pt-5">
        <Link
          to={`/resources/${resource.id}/calendar`}
          className={buttonClasses('secondary', 'sm')}
        >
          View calendar
        </Link>
        {resource.isActive && (
          <Link
            to={`/bookings/new?resourceId=${resource.id}`}
            className={buttonClasses('primary', 'sm')}
          >
            Book
          </Link>
        )}
        {onEdit && (
          <Button variant="ghost" size="sm" className="ml-auto" onClick={onEdit}>
            Edit
          </Button>
        )}
      </div>
    </article>
  );
}
