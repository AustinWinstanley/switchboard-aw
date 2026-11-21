import type { SubmitEvent } from 'react';
import { updateProfileSchema } from '@switchboard/shared';
import { useUpdateProfile } from '../../api/auth';
import { errorMessage } from '../../api/client';
import { useSession } from '../../auth/AuthContext';
import { Alert } from '../../components/Alert';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { TextField } from '../../components/FormField';
import { useToast } from '../../components/Toast';
import { blankToNull, useForm } from '../../lib/forms';

export function ProfileSection() {
  const { user } = useSession();
  const toast = useToast();
  const updateProfile = useUpdateProfile();
  const form = useForm({
    name: user.name,
    phone: user.phone ?? '',
    company: user.company ?? '',
  });

  function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = form.validate(updateProfileSchema, {
      name: form.values.name,
      phone: blankToNull(form.values.phone),
      company: blankToNull(form.values.company),
    });
    if (!input) return;
    updateProfile.mutate(input, {
      onSuccess: () => toast.success('Profile saved'),
    });
  }

  return (
    <Card title="Profile" description="How you appear to other members and on bookings.">
      <form onSubmit={handleSubmit} noValidate className="space-y-4">
        {updateProfile.isError && <Alert>{errorMessage(updateProfile.error)}</Alert>}
        <TextField label="Name" autoComplete="name" maxLength={120} {...form.field('name')} />
        <TextField label="Phone" optional type="tel" maxLength={40} {...form.field('phone')} />
        <TextField label="Company" optional maxLength={120} {...form.field('company')} />
        <div className="flex justify-end">
          <Button type="submit" loading={updateProfile.isPending}>
            Save profile
          </Button>
        </div>
      </form>
    </Card>
  );
}
