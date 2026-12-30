import { useState } from 'react';
import type { MemberDetail } from '@switchboard/shared';
import { errorMessage } from '../../api/client';
import { useDeleteMember } from '../../api/members';
import { Button } from '../../components/Button';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { useToast } from '../../components/Toast';

interface DeleteMemberButtonProps {
  member: MemberDetail;
  onDeleted: () => void;
}

export function DeleteMemberButton({ member, onDeleted }: DeleteMemberButtonProps) {
  const [confirming, setConfirming] = useState(false);
  const deleteMember = useDeleteMember(member.id);
  const toast = useToast();

  function handleConfirm() {
    deleteMember.mutate(undefined, {
      onSuccess: () => {
        toast.success('Member deleted');
        onDeleted();
      },
    });
  }

  return (
    <>
      <p className="mb-3 text-sm text-slate-600">
        Erases this person&rsquo;s details for good. To stop someone signing in but keep their
        details, clear &ldquo;Active&rdquo; above instead.
      </p>
      <Button variant="danger" onClick={() => setConfirming(true)}>
        Delete member
      </Button>

      {confirming && (
        <ConfirmDialog
          title={`Delete ${member.name}?`}
          confirmLabel="Delete member"
          loading={deleteMember.isPending}
          error={deleteMember.isError ? errorMessage(deleteMember.error) : null}
          onConfirm={handleConfirm}
          onCancel={() => {
            setConfirming(false);
            deleteMember.reset();
          }}
        >
          <ul className="list-disc space-y-2 pl-5">
            <li>
              <strong>Removed:</strong> their name, email, phone, company and sign-in, the titles
              and notes on their bookings, and the notes on their credits and transfers.
            </li>
            <li>
              <strong>Cancelled:</strong> bookings that have not started, with a full refund to
              their balance. No email is sent.
            </li>
            <li>
              <strong>Kept:</strong> past bookings, credit amounts and invoices, shown as
              &ldquo;Deleted member&rdquo;. Remaining credits can no longer be used.
            </li>
          </ul>
          <p className="mt-3 font-medium text-slate-900">This cannot be undone.</p>
        </ConfirmDialog>
      )}
    </>
  );
}
