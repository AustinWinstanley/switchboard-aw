import type { SubmitEvent } from 'react';
import { createMemberSchema, type Role } from '@switchboard/shared';
import { errorMessage } from '../../api/client';
import { useCreateMember } from '../../api/members';
import { useSession } from '../../auth/AuthContext';
import { Alert } from '../../components/Alert';
import { ROLE_LABELS } from '../../components/Badge';
import { Button } from '../../components/Button';
import { SelectField, TextField } from '../../components/FormField';
import { Modal, ModalActions } from '../../components/Modal';
import { useToast } from '../../components/Toast';
import { blankToNull, toNumber, useForm } from '../../lib/forms';

// Only owners can hand out the owner role.
export function assignableRoles(isOwner: boolean, current?: Role) {
  const roles: Role[] = ['member', 'admin'];
  if (isOwner || current === 'owner') roles.push('owner');
  return roles.map((role) => ({ value: role, label: ROLE_LABELS[role] }));
}

export function AddMemberModal({ onClose }: { onClose: () => void }) {
  const { isOwner } = useSession();
  const toast = useToast();
  const createMember = useCreateMember();
  const form = useForm({
    name: '',
    email: '',
    role: 'member',
    password: '',
    phone: '',
    company: '',
    initialCredits: '0',
  });

  function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const { values } = form;
    const input = form.validate(createMemberSchema, {
      ...values,
      phone: blankToNull(values.phone),
      company: blankToNull(values.company),
      initialCredits: toNumber(values.initialCredits),
    });
    if (!input) return;
    createMember.mutate(input, {
      onSuccess: (member) => {
        toast.success(`${member.name} added`);
        onClose();
      },
    });
  }

  return (
    <Modal title="Add member" onClose={onClose} size="lg">
      <form onSubmit={handleSubmit} noValidate>
        {createMember.isError && <Alert className="mb-4">{errorMessage(createMember.error)}</Alert>}
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField label="Name" data-autofocus autoComplete="off" {...form.field('name')} />
          <TextField label="Email" type="email" autoComplete="off" {...form.field('email')} />
          <SelectField label="Role" options={assignableRoles(isOwner)} {...form.field('role')} />
          <TextField
            label="Temporary password"
            type="password"
            autoComplete="new-password"
            hint="At least 8 characters. The member can change it in Settings."
            {...form.field('password')}
          />
          <TextField label="Phone" optional type="tel" {...form.field('phone')} />
          <TextField label="Company" optional {...form.field('company')} />
          <TextField
            label="Initial credits"
            type="number"
            min={0}
            max={10000}
            {...form.field('initialCredits')}
          />
        </div>
        <ModalActions>
          <Button variant="secondary" onClick={onClose} disabled={createMember.isPending}>
            Cancel
          </Button>
          <Button type="submit" loading={createMember.isPending}>
            Add member
          </Button>
        </ModalActions>
      </form>
    </Modal>
  );
}
