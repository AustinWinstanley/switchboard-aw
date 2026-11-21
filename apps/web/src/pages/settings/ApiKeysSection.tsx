import { useState, type SubmitEvent } from 'react';
import { createApiKeySchema, type ApiKeyDto, type CreatedApiKey } from '@switchboard/shared';
import { errorMessage } from '../../api/client';
import { useApiKeys, useCreateApiKey, useRevokeApiKey } from '../../api/tenant';
import { useSession } from '../../auth/AuthContext';
import { Alert, QueryError } from '../../components/Alert';
import { Badge } from '../../components/Badge';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { TextField } from '../../components/FormField';
import { PageLoader } from '../../components/Spinner';
import { Table, Td, Th } from '../../components/Table';
import { useToast } from '../../components/Toast';
import { formatDateTime, formatDay } from '../../lib/dates';
import { useForm } from '../../lib/forms';

export function ApiKeysSection() {
  const { tenant, isOwner } = useSession();
  const toast = useToast();
  const apiKeys = useApiKeys();
  const createKey = useCreateApiKey();
  const revokeKey = useRevokeApiKey();
  const form = useForm({ name: '' });
  const [created, setCreated] = useState<CreatedApiKey | null>(null);
  const [revoking, setRevoking] = useState<ApiKeyDto | null>(null);

  function handleCreate(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = form.validate(createApiKeySchema, form.values);
    if (!input) return;
    createKey.mutate(input, {
      onSuccess: (key) => {
        setCreated(key);
        form.reset();
      },
    });
  }

  function copyKey(key: string) {
    navigator.clipboard.writeText(key).then(
      () => toast.success('Key copied'),
      () => toast.error('Copying failed. Select the key and copy it manually.'),
    );
  }

  function handleRevoke() {
    if (!revoking) return;
    revokeKey.mutate(revoking.id, {
      onSuccess: () => {
        toast.success(`${revoking.name} revoked`);
        setRevoking(null);
      },
    });
  }

  return (
    <Card
      title="API keys"
      description={
        isOwner
          ? 'Keys let other systems make bookings for this workspace.'
          : 'Only the workspace owner can create or revoke keys.'
      }
    >
      {isOwner && (
        <form onSubmit={handleCreate} noValidate className="mb-4 flex items-start gap-3">
          <TextField label="Key name" className="flex-1" maxLength={60} {...form.field('name')} />
          <Button type="submit" className="mt-6" loading={createKey.isPending}>
            Create key
          </Button>
        </form>
      )}
      {createKey.isError && <Alert className="mb-4">{errorMessage(createKey.error)}</Alert>}

      {created && (
        <Alert tone="success" title={`${created.name} created`} className="mb-4">
          <p>Copy this key now. It will not be shown again.</p>
          <div className="mt-2 flex items-center gap-2">
            <input
              readOnly
              aria-label="New API key"
              value={created.key}
              onFocus={(event) => event.target.select()}
              className="min-w-0 flex-1 rounded border border-emerald-200 bg-white px-2 py-1 font-mono text-xs text-slate-900"
            />
            <Button variant="secondary" size="sm" onClick={() => copyKey(created.key)}>
              Copy
            </Button>
          </div>
        </Alert>
      )}

      {apiKeys.isPending ? (
        <PageLoader label="Loading API keys" />
      ) : apiKeys.isError ? (
        <QueryError error={apiKeys.error} onRetry={() => void apiKeys.refetch()} />
      ) : apiKeys.data.length === 0 ? (
        <p className="py-2 text-sm text-slate-500">No API keys have been created.</p>
      ) : (
        <Table>
          <thead className="bg-slate-50">
            <tr>
              <Th>Name</Th>
              <Th>Key</Th>
              <Th>Created</Th>
              <Th>Last used</Th>
              <Th>Status</Th>
              <Th />
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {apiKeys.data.map((key) => (
              <tr key={key.id}>
                <Td className="font-medium text-slate-900">{key.name}</Td>
                <Td className="font-mono text-xs">{key.prefix}…</Td>
                <Td className="whitespace-nowrap">{formatDay(key.createdAt, tenant.timezone)}</Td>
                <Td className="whitespace-nowrap">
                  {key.lastUsedAt ? formatDateTime(key.lastUsedAt, tenant.timezone) : 'Never'}
                </Td>
                <Td>
                  {key.revokedAt ? (
                    <Badge tone="red">Revoked</Badge>
                  ) : (
                    <Badge tone="green">Active</Badge>
                  )}
                </Td>
                <Td align="right">
                  {isOwner && !key.revokedAt && (
                    <Button variant="ghost" size="sm" onClick={() => setRevoking(key)}>
                      Revoke
                    </Button>
                  )}
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}

      {revoking && (
        <ConfirmDialog
          title="Revoke API key"
          confirmLabel="Revoke key"
          loading={revokeKey.isPending}
          error={revokeKey.isError ? errorMessage(revokeKey.error) : null}
          onConfirm={handleRevoke}
          onCancel={() => {
            setRevoking(null);
            revokeKey.reset();
          }}
        >
          Anything still using <strong>{revoking.name}</strong> will stop working straight away.
          This cannot be undone.
        </ConfirmDialog>
      )}
    </Card>
  );
}
