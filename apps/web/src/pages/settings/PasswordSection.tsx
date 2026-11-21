import type { SubmitEvent } from 'react';
import { changePasswordSchema } from '@switchboard/shared';
import { useChangePassword } from '../../api/auth';
import { errorMessage } from '../../api/client';
import { Alert } from '../../components/Alert';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { TextField } from '../../components/FormField';
import { useToast } from '../../components/Toast';
import { useForm } from '../../lib/forms';

export function PasswordSection() {
  const toast = useToast();
  const changePassword = useChangePassword();
  const form = useForm({ currentPassword: '', newPassword: '', confirmation: '' });

  function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const { currentPassword, newPassword, confirmation } = form.values;
    const input = form.validate(changePasswordSchema, { currentPassword, newPassword });
    if (!input) return;
    if (confirmation !== newPassword) {
      form.setErrors({ confirmation: 'The passwords do not match' });
      return;
    }
    changePassword.mutate(input, {
      onSuccess: () => {
        toast.success('Password changed');
        form.reset();
      },
    });
  }

  return (
    <Card title="Password" description="Use at least 8 characters.">
      <form onSubmit={handleSubmit} noValidate className="space-y-4">
        {changePassword.isError && <Alert>{errorMessage(changePassword.error)}</Alert>}
        <TextField
          label="Current password"
          type="password"
          autoComplete="current-password"
          {...form.field('currentPassword')}
        />
        <TextField
          label="New password"
          type="password"
          autoComplete="new-password"
          {...form.field('newPassword')}
        />
        <TextField
          label="Confirm new password"
          type="password"
          autoComplete="new-password"
          {...form.field('confirmation')}
        />
        <div className="flex justify-end">
          <Button type="submit" loading={changePassword.isPending}>
            Change password
          </Button>
        </div>
      </form>
    </Card>
  );
}
