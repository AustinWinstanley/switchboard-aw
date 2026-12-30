import type { ReactNode, SubmitEvent } from 'react';
import {
  formatCredits,
  grantCreditsSchema,
  updateMemberSchema,
  type MemberDetail,
} from '@switchboard/shared';
import { errorMessage } from '../../api/client';
import { useGrantCredits, useMember, useUpdateMember } from '../../api/members';
import { useSession } from '../../auth/AuthContext';
import { Alert, QueryError } from '../../components/Alert';
import { ActiveBadge, BookingStatusBadge, RoleBadge } from '../../components/Badge';
import { Button } from '../../components/Button';
import { CheckboxField, SelectField, TextField } from '../../components/FormField';
import { LedgerTable } from '../../components/LedgerTable';
import { Drawer } from '../../components/Modal';
import { PageLoader } from '../../components/Spinner';
import { useToast } from '../../components/Toast';
import { formatDateTime, formatDay, formatTime } from '../../lib/dates';
import { blankToNull, toNumber, useForm } from '../../lib/forms';
import { assignableRoles } from './AddMemberModal';
import { DeleteMemberButton } from './DeleteMemberButton';

interface MemberDrawerProps {
  memberId: string;
  onClose: () => void;
}

const CREDIT_TYPES = [
  { value: 'purchase', label: 'Purchase' },
  { value: 'adjustment', label: 'Adjustment' },
];

export function MemberDrawer({ memberId, onClose }: MemberDrawerProps) {
  const { tenant, user, isOwner } = useSession();
  const member = useMember(memberId);
  const data = member.data;
  // Only reachable from a list that was loaded before someone else deleted them.
  const isDeleted = data?.deletedAt != null;
  const mayDelete = data && !isDeleted && data.id !== user.id && (isOwner || data.role !== 'owner');

  return (
    <Drawer
      title={data?.name ?? 'Member'}
      subtitle={
        data && (
          <span className="flex flex-wrap items-center gap-2">
            {data.email}
            <RoleBadge role={data.role} />
            <ActiveBadge active={data.isActive} />
          </span>
        )
      }
      onClose={onClose}
    >
      {member.isPending ? (
        <PageLoader label="Loading member" />
      ) : member.isError ? (
        <QueryError error={member.error} onRetry={() => void member.refetch()} />
      ) : (
        <div className="space-y-8">
          <p className="rounded-md bg-slate-50 px-4 py-3 text-sm text-slate-600">
            <span className="text-lg font-semibold text-slate-900">
              {formatCredits(member.data.creditBalance)}
            </span>{' '}
            available · joined {formatDay(member.data.joinedAt, tenant.timezone)}
          </p>

          {!isDeleted && (
            <>
              <DrawerSection title="Profile">
                {/* Remount when another member is opened so the form picks up their details. */}
                <ProfileForm key={member.data.id} member={member.data} />
              </DrawerSection>

              <DrawerSection title="Adjust credits">
                <AdjustCreditsForm member={member.data} />
              </DrawerSection>
            </>
          )}

          <DrawerSection title="Credit ledger">
            <LedgerTable entries={member.data.ledger} timezone={tenant.timezone} />
          </DrawerSection>

          <DrawerSection title="Recent bookings">
            {member.data.recentBookings.length === 0 && (
              <p className="text-sm text-slate-500">This member has not booked anything yet.</p>
            )}
            <ul className="divide-y divide-slate-100">
              {member.data.recentBookings.map((booking) => (
                <li key={booking.id} className="flex items-center justify-between gap-3 py-2.5">
                  <div className="min-w-0 text-sm">
                    <p className="truncate font-medium text-slate-900">
                      {booking.resourceName}
                      {booking.title ? ` · ${booking.title}` : ''}
                    </p>
                    <p className="text-slate-500">
                      {formatDateTime(booking.startTime, tenant.timezone)} –{' '}
                      {formatTime(booking.endTime, tenant.timezone)} ·{' '}
                      {formatCredits(booking.creditCost)}
                    </p>
                  </div>
                  <BookingStatusBadge status={booking.status} />
                </li>
              ))}
            </ul>
          </DrawerSection>

          {mayDelete && (
            <DrawerSection title="Delete member">
              <DeleteMemberButton member={member.data} onDeleted={onClose} />
            </DrawerSection>
          )}
        </div>
      )}
    </Drawer>
  );
}

function DrawerSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-500">{title}</h3>
      {children}
    </section>
  );
}

function ProfileForm({ member }: { member: MemberDetail }) {
  const { isOwner } = useSession();
  const toast = useToast();
  const updateMember = useUpdateMember(member.id);
  const form = useForm({
    name: member.name,
    role: member.role,
    phone: member.phone ?? '',
    company: member.company ?? '',
    isActive: member.isActive,
  });

  function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const { values } = form;
    const input = form.validate(updateMemberSchema, {
      ...values,
      phone: blankToNull(values.phone),
      company: blankToNull(values.company),
    });
    if (!input) return;
    updateMember.mutate(input, {
      onSuccess: (saved) => toast.success(`${saved.name} updated`),
    });
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-4">
      {updateMember.isError && <Alert>{errorMessage(updateMember.error)}</Alert>}
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField label="Name" {...form.field('name')} />
        <SelectField
          label="Role"
          options={assignableRoles(isOwner, member.role)}
          {...form.field('role')}
        />
        <TextField label="Phone" optional type="tel" {...form.field('phone')} />
        <TextField label="Company" optional {...form.field('company')} />
      </div>
      <CheckboxField
        label="Active"
        hint="Deactivate a member instead of removing them to keep their booking history."
        {...form.checkbox('isActive')}
      />
      <div className="flex justify-end">
        <Button type="submit" loading={updateMember.isPending}>
          Save changes
        </Button>
      </div>
    </form>
  );
}

function AdjustCreditsForm({ member }: { member: MemberDetail }) {
  const toast = useToast();
  const grantCredits = useGrantCredits(member.id);
  const form = useForm({ amount: '', type: 'purchase', note: '' });
  const amount = toNumber(form.values.amount);

  function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = form.validate(grantCreditsSchema, {
      amount,
      type: form.values.type,
      note: blankToNull(form.values.note),
    });
    if (!input) return;
    grantCredits.mutate(input, {
      onSuccess: ({ member: updated, entry }) => {
        toast.success(
          `${entry.amount > 0 ? 'Added' : 'Removed'} ${formatCredits(Math.abs(entry.amount))}. New balance: ${formatCredits(updated.creditBalance)}`,
        );
        form.reset();
      },
    });
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-4">
      {grantCredits.isError && <Alert>{errorMessage(grantCredits.error)}</Alert>}
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          label="Amount"
          type="number"
          step={1}
          hint={
            Number.isInteger(amount) && amount !== 0
              ? `Balance will be ${formatCredits(member.creditBalance + amount)}`
              : 'Use a negative amount to remove credits.'
          }
          {...form.field('amount')}
        />
        <SelectField label="Type" options={CREDIT_TYPES} {...form.field('type')} />
      </div>
      <TextField label="Note" optional maxLength={280} {...form.field('note')} />
      <div className="flex justify-end">
        <Button type="submit" loading={grantCredits.isPending}>
          Apply
        </Button>
      </div>
    </form>
  );
}
