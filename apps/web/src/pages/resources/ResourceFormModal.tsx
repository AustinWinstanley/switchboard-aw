import type { SubmitEvent } from 'react';
import {
  RESOURCE_TYPES,
  RESOURCE_TYPE_LABELS,
  resourceInputSchema,
  type ResourceDto,
} from '@switchboard/shared';
import { errorMessage } from '../../api/client';
import { useCreateResource, useUpdateResource } from '../../api/resources';
import { Alert } from '../../components/Alert';
import { Button } from '../../components/Button';
import {
  CheckboxField,
  SelectField,
  TextAreaField,
  TextField,
  type SelectOption,
} from '../../components/FormField';
import { Modal, ModalActions } from '../../components/Modal';
import { useToast } from '../../components/Toast';
import { formatClock } from '../../lib/dates';
import { blankToNull, toNumber, useForm } from '../../lib/forms';

interface ResourceFormModalProps {
  // Omit to create a new resource.
  resource?: ResourceDto;
  currency: string;
  onClose: () => void;
}

const TYPE_OPTIONS = RESOURCE_TYPES.map((type) => ({
  value: type,
  label: RESOURCE_TYPE_LABELS[type],
}));

function hourOptions(first: number, last: number): SelectOption[] {
  return Array.from({ length: last - first + 1 }, (_, index) => {
    const hour = first + index;
    return { value: String(hour), label: hour === 24 ? 'Midnight' : formatClock(hour * 60) };
  });
}

const OPEN_OPTIONS = hourOptions(0, 23);
const CLOSE_OPTIONS = hourOptions(1, 24);

export function ResourceFormModal({ resource, currency, onClose }: ResourceFormModalProps) {
  const toast = useToast();
  const createResource = useCreateResource();
  const updateResource = useUpdateResource();
  const mutation = resource ? updateResource : createResource;

  const form = useForm({
    name: resource?.name ?? '',
    type: resource?.type ?? 'room',
    capacity: String(resource?.capacity ?? 4),
    hourlyCreditCost: String(resource?.hourlyCreditCost ?? 2),
    hourlyRate: String(resource?.hourlyRate ?? 0),
    floor: resource?.floor ?? '',
    description: resource?.description ?? '',
    amenities: resource?.amenities.join(', ') ?? '',
    availableFrom: String(resource?.availableFrom ?? 8),
    availableUntil: String(resource?.availableUntil ?? 18),
    isActive: resource?.isActive ?? true,
  });

  function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const { values } = form;
    const input = form.validate(resourceInputSchema, {
      name: values.name,
      type: values.type,
      capacity: toNumber(values.capacity),
      hourlyCreditCost: toNumber(values.hourlyCreditCost),
      hourlyRate: toNumber(values.hourlyRate),
      floor: blankToNull(values.floor),
      description: blankToNull(values.description),
      amenities: values.amenities
        .split(',')
        .map((amenity) => amenity.trim())
        .filter(Boolean),
      availableFrom: Number(values.availableFrom),
      availableUntil: Number(values.availableUntil),
    });
    if (!input) return;
    if (input.availableUntil <= input.availableFrom) {
      form.setErrors({ availableUntil: 'Closing time must be after opening time' });
      return;
    }

    const onSuccess = (saved: ResourceDto) => {
      toast.success(`${saved.name} ${resource ? 'updated' : 'created'}`);
      onClose();
    };
    if (resource) {
      updateResource.mutate(
        { id: resource.id, input: { ...input, isActive: values.isActive } },
        { onSuccess },
      );
    } else {
      createResource.mutate(input, { onSuccess });
    }
  }

  return (
    <Modal title={resource ? `Edit ${resource.name}` : 'New resource'} onClose={onClose} size="lg">
      <form onSubmit={handleSubmit} noValidate>
        {mutation.isError && <Alert className="mb-4">{errorMessage(mutation.error)}</Alert>}

        <div className="grid gap-4 sm:grid-cols-2">
          <TextField label="Name" data-autofocus maxLength={80} {...form.field('name')} />
          <SelectField label="Type" options={TYPE_OPTIONS} {...form.field('type')} />
          <TextField label="Capacity" type="number" min={1} max={500} {...form.field('capacity')} />
          <TextField label="Floor" optional maxLength={40} {...form.field('floor')} />
          <TextField
            label="Credits per hour"
            type="number"
            min={0}
            max={1000}
            hint="Half-hour bookings are charged half, rounded up."
            {...form.field('hourlyCreditCost')}
          />
          <TextField
            label={`Hourly rate (${currency})`}
            type="number"
            min={0}
            step="0.01"
            {...form.field('hourlyRate')}
          />
          <SelectField label="Opens at" options={OPEN_OPTIONS} {...form.field('availableFrom')} />
          <SelectField
            label="Closes at"
            options={CLOSE_OPTIONS}
            {...form.field('availableUntil')}
          />
          <TextField
            className="sm:col-span-2"
            label="Amenities"
            optional
            hint="Separate with commas, for example: Whiteboard, TV, Video conferencing"
            {...form.field('amenities')}
          />
          <TextAreaField
            className="sm:col-span-2"
            label="Description"
            optional
            maxLength={1000}
            {...form.field('description')}
          />
          {resource && (
            <CheckboxField
              className="sm:col-span-2"
              label="Active"
              hint="Inactive resources cannot be booked. Existing bookings are kept."
              {...form.checkbox('isActive')}
            />
          )}
        </div>

        <ModalActions>
          <Button variant="secondary" onClick={onClose} disabled={mutation.isPending}>
            Cancel
          </Button>
          <Button type="submit" loading={mutation.isPending}>
            {resource ? 'Save changes' : 'Create resource'}
          </Button>
        </ModalActions>
      </form>
    </Modal>
  );
}
