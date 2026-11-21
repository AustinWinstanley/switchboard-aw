import type { SubmitEvent } from 'react';
import {
  SUPPORTED_TIMEZONES,
  formatPercent,
  tenantSettingsSchema,
  type TenantSettings,
} from '@switchboard/shared';
import { errorMessage } from '../../api/client';
import { useTenantSettings, useUpdateTenant } from '../../api/tenant';
import { Alert, QueryError } from '../../components/Alert';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { SelectField, TextField } from '../../components/FormField';
import { PageLoader } from '../../components/Spinner';
import { useToast } from '../../components/Toast';
import { timezoneAbbreviation } from '../../lib/dates';
import { toNumber, useForm } from '../../lib/forms';

export function WorkspaceSection() {
  const settings = useTenantSettings();

  return (
    <Card title="Workspace" description="Booking rules and contact details for the whole space.">
      {settings.isPending ? (
        <PageLoader label="Loading workspace settings" />
      ) : settings.isError ? (
        <QueryError error={settings.error} onRetry={() => void settings.refetch()} />
      ) : (
        <WorkspaceForm settings={settings.data} />
      )}
    </Card>
  );
}

function timezoneOptions(current: string) {
  const zones: string[] = [...SUPPORTED_TIMEZONES];
  // Keep a zone that was set outside the app selectable until it is changed.
  if (!zones.includes(current)) zones.unshift(current);
  return zones.map((zone) => ({
    value: zone,
    label: `${zone.replace(/_/g, ' ')} (${timezoneAbbreviation(zone)})`,
  }));
}

function WorkspaceForm({ settings }: { settings: TenantSettings }) {
  const toast = useToast();
  const updateTenant = useUpdateTenant();
  const form = useForm({
    name: settings.name,
    contactEmail: settings.contactEmail,
    timezone: settings.timezone,
    cancellationWindowHours: String(settings.cancellationWindowHours),
    lateCancelRefundPercent: String(settings.lateCancelRefundPercent),
    maxBookingHours: String(settings.maxBookingHours),
  });

  function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const { values } = form;
    const input = form.validate(tenantSettingsSchema, {
      ...values,
      cancellationWindowHours: toNumber(values.cancellationWindowHours),
      lateCancelRefundPercent: toNumber(values.lateCancelRefundPercent),
      maxBookingHours: toNumber(values.maxBookingHours),
    });
    if (!input) return;
    updateTenant.mutate(input, {
      onSuccess: () => toast.success('Workspace settings saved'),
    });
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-4">
      {updateTenant.isError && <Alert>{errorMessage(updateTenant.error)}</Alert>}
      <TextField label="Workspace name" maxLength={120} {...form.field('name')} />
      <TextField label="Contact email" type="email" {...form.field('contactEmail')} />
      <SelectField
        label="Timezone"
        options={timezoneOptions(settings.timezone)}
        hint="All booking times and calendar dates are shown in this timezone."
        {...form.field('timezone')}
      />
      <div className="grid gap-4 sm:grid-cols-3">
        <TextField
          label="Cancellation window (hours)"
          type="number"
          min={0}
          max={168}
          {...form.field('cancellationWindowHours')}
        />
        <TextField
          label="Late cancellation refund (%)"
          type="number"
          min={0}
          max={100}
          {...form.field('lateCancelRefundPercent')}
        />
        <TextField
          label="Max booking length (hours)"
          type="number"
          min={1}
          max={24}
          {...form.field('maxBookingHours')}
        />
      </div>
      <p className="text-xs text-slate-500">
        Cancelling inside the window refunds the late cancellation percentage instead of the full
        cost. Billing currency is {settings.currency}; invoices add {settings.taxLabel} at{' '}
        {formatPercent(settings.taxRate)}.
      </p>
      <div className="flex justify-end">
        <Button type="submit" loading={updateTenant.isPending}>
          Save workspace
        </Button>
      </div>
    </form>
  );
}
