import { useEffect, useRef, useState, type SubmitEvent } from 'react';
import {
  formatCredits,
  transferCreditsSchema,
  type TransferCreditsInput,
} from '@switchboard/shared';
import { errorMessage, isApiError } from '../../api/client';
import { useTransferCredits } from '../../api/credits';
import { useSession } from '../../auth/AuthContext';
import { Alert } from '../../components/Alert';
import { Button } from '../../components/Button';
import { TextField } from '../../components/FormField';
import { Modal, ModalActions } from '../../components/Modal';
import { useToast } from '../../components/Toast';
import { blankToNull, toNumber, useForm } from '../../lib/forms';

interface SendCreditsModalProps {
  balance: number;
  onClose: () => void;
}

/** Two steps, because a transfer cannot be undone: fill in the form, then check it and send. */
export function SendCreditsModal({ balance, onClose }: SendCreditsModalProps) {
  const { user } = useSession();
  const toast = useToast();
  const transferCredits = useTransferCredits();
  const form = useForm({ email: '', amount: '', note: '' });
  const [reviewing, setReviewing] = useState<TransferCreditsInput | null>(null);
  // The button is only disabled on the next render, which is too late for a double click.
  const sending = useRef(false);

  function handleReview(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = form.validate(transferCreditsSchema, {
      email: form.values.email,
      amount: toNumber(form.values.amount),
      note: blankToNull(form.values.note),
    });
    if (!input) return;

    const errors: Record<string, string> = {};
    if (input.email === user.email.toLowerCase()) {
      errors.email = 'You cannot send credits to yourself';
    }
    if (input.amount > balance) errors.amount = `You only have ${formatCredits(balance)}`;
    form.setErrors(errors);
    if (Object.keys(errors).length > 0) return;

    transferCredits.reset();
    setReviewing(input);
  }

  function handleSend(input: TransferCreditsInput) {
    if (sending.current) return;
    sending.current = true;
    transferCredits.mutate(input, {
      onSuccess: ({ entry }) => {
        toast.success(`Sent ${formatCredits(input.amount)} to ${entry.counterpartyName}`);
        onClose();
      },
      onSettled: () => {
        sending.current = false;
      },
    });
  }

  if (reviewing) {
    return (
      // Closing while sending would look like cancelling, so it waits for the answer.
      <Modal title="Send credits" onClose={() => !sending.current && onClose()}>
        <Review input={reviewing} balance={balance} error={transferCredits.error} />
        <ModalActions>
          <Button
            variant="secondary"
            onClick={() => setReviewing(null)}
            disabled={transferCredits.isPending}
          >
            Back
          </Button>
          <Button onClick={() => handleSend(reviewing)} loading={transferCredits.isPending}>
            Send {formatCredits(reviewing.amount)}
          </Button>
        </ModalActions>
      </Modal>
    );
  }

  return (
    <Modal title="Send credits" onClose={onClose}>
      <form onSubmit={handleReview} noValidate className="space-y-4">
        <TextField
          label="Recipient’s email"
          type="email"
          autoComplete="off"
          data-autofocus
          hint="They must be an active member of this workspace."
          {...form.field('email')}
        />
        <TextField
          label="Amount"
          type="number"
          min={1}
          max={balance}
          step={1}
          hint={`You have ${formatCredits(balance)}.`}
          {...form.field('amount')}
        />
        <TextField
          label="Note"
          optional
          maxLength={280}
          hint="Shown to both of you."
          {...form.field('note')}
        />
        <ModalActions>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit">Review</Button>
        </ModalActions>
      </form>
    </Modal>
  );
}

interface ReviewProps {
  input: TransferCreditsInput;
  balance: number;
  error: unknown;
}

function Review({ input, balance, error }: ReviewProps) {
  const ref = useRef<HTMLDivElement>(null);
  // Focus the details, not the Send button, so that pressing Enter twice cannot skip the review.
  // Sending disables that button, which drops the focus, so take it back if the transfer fails.
  useEffect(() => ref.current?.focus(), [error]);

  const rows = [
    ['To', input.email],
    ['Amount', formatCredits(input.amount)],
    ...(input.note ? [['Note', input.note]] : []),
    ['Your balance afterwards', formatCredits(balance - input.amount)],
  ];
  return (
    <div ref={ref} tabIndex={-1} className="outline-none">
      <p className="mb-3 text-sm text-slate-600">
        Check the details. Only the recipient can send the credits back.
      </p>
      <dl className="space-y-2 text-sm">
        {rows.map(([label, text]) => (
          <div key={label} className="flex justify-between gap-4">
            <dt className="shrink-0 text-slate-500">{label}</dt>
            <dd className="min-w-0 break-words text-right font-medium text-slate-900">{text}</dd>
          </div>
        ))}
      </dl>
      {error ? <TransferError error={error} /> : null}
    </div>
  );
}

function TransferError({ error }: { error: unknown }) {
  // Without a definite answer the transfer may have gone through, and sending again would repeat it.
  const uncertain = !isApiError(error) || error.status === 0 || error.status >= 500;
  return (
    <Alert className="mt-4" title={uncertain ? 'We could not confirm the transfer' : undefined}>
      {uncertain
        ? 'It may still have gone through. Check your credit history before you try again.'
        : errorMessage(error)}
    </Alert>
  );
}
