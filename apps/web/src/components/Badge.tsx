import clsx from 'clsx';
import type { ReactNode } from 'react';
import type { BookingStatus, InvoiceStatus, Role } from '@switchboard/shared';

type Tone = 'slate' | 'green' | 'red' | 'amber' | 'blue' | 'brand';

const tones: Record<Tone, string> = {
  slate: 'bg-slate-100 text-slate-700 ring-slate-200',
  green: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  red: 'bg-red-50 text-red-700 ring-red-200',
  amber: 'bg-amber-50 text-amber-800 ring-amber-200',
  blue: 'bg-sky-50 text-sky-700 ring-sky-200',
  brand: 'bg-brand-50 text-brand-700 ring-brand-200',
};

export function Badge({ tone = 'slate', children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span
      className={clsx(
        'inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset',
        tones[tone],
      )}
    >
      {children}
    </span>
  );
}

export function BookingStatusBadge({ status }: { status: BookingStatus }) {
  return status === 'confirmed' ? (
    <Badge tone="green">Confirmed</Badge>
  ) : (
    <Badge tone="red">Cancelled</Badge>
  );
}

const invoiceBadges: Record<InvoiceStatus, [Tone, string]> = {
  draft: ['slate', 'Draft'],
  issued: ['amber', 'Issued'],
  paid: ['green', 'Paid'],
};

export function InvoiceStatusBadge({ status }: { status: InvoiceStatus }) {
  const [tone, label] = invoiceBadges[status];
  return <Badge tone={tone}>{label}</Badge>;
}

const roleTones: Record<Role, Tone> = { member: 'slate', admin: 'blue', owner: 'brand' };

export const ROLE_LABELS: Record<Role, string> = {
  member: 'Member',
  admin: 'Admin',
  owner: 'Owner',
};

export function RoleBadge({ role }: { role: Role }) {
  return <Badge tone={roleTones[role]}>{ROLE_LABELS[role]}</Badge>;
}

export function ActiveBadge({ active }: { active: boolean }) {
  return <Badge tone={active ? 'green' : 'slate'}>{active ? 'Active' : 'Inactive'}</Badge>;
}
