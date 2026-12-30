import type { Prisma } from '@prisma/client';
import type {
  ResourceDto,
  ResourceInput,
  ResourceListItem,
  ResourceType,
  ResourceUpdateInput,
} from '@switchboard/shared';
import { prisma } from '../db';
import { conflict, notFound, validationError } from '../errors';
import type { AuthContext } from '../plugins/auth';
import { toResourceDto } from '../serializers';
import { getResourceUsage } from './resourceSchedule';

export interface ResourceListOptions {
  type?: ResourceType;
  includeInactive?: boolean;
}

const TYPE_ORDER: Record<ResourceType, number> = { room: 0, desk: 1, equipment: 2 };

export async function listResources(
  actor: AuthContext,
  options: ResourceListOptions,
): Promise<ResourceListItem[]> {
  const where: Prisma.ResourceWhereInput = { tenantId: actor.tenantId };
  if (options.type) where.type = options.type;
  if (!options.includeInactive) where.isActive = true;

  const tenant = await prisma.tenant.findUniqueOrThrow({ where: { id: actor.tenantId } });
  const resources = await prisma.resource.findMany({ where, orderBy: { name: 'asc' } });
  resources.sort((a, b) => TYPE_ORDER[a.type] - TYPE_ORDER[b.type] || a.name.localeCompare(b.name));

  const usageById = await getResourceUsage(
    resources.map((resource) => resource.id),
    tenant,
  );
  return resources.map((resource) => {
    const usage = usageById.get(resource.id);
    return {
      ...toResourceDto(resource),
      upcomingBookings: usage?.upcomingBookings ?? 0,
      nextBookingAt: usage?.nextBookingAt?.toISOString() ?? null,
      bookedHoursThisWeek: usage?.bookedHoursThisWeek ?? 0,
    };
  });
}

export async function getResource(actor: AuthContext, resourceId: string): Promise<ResourceDto> {
  const resource = await prisma.resource.findFirst({
    where: { id: resourceId, tenantId: actor.tenantId },
  });
  if (!resource) throw notFound('RESOURCE_NOT_FOUND', 'Resource not found');
  return toResourceDto(resource);
}

function assertOpenHours(availableFrom: number, availableUntil: number): void {
  if (availableFrom >= availableUntil) {
    throw validationError('Opening hour must be before closing hour');
  }
}

async function assertNameIsFree(tenantId: string, name: string, ignoreId?: string): Promise<void> {
  const existing = await prisma.resource.findFirst({
    where: {
      tenantId,
      name: { equals: name, mode: 'insensitive' },
      ...(ignoreId ? { id: { not: ignoreId } } : {}),
    },
  });
  if (existing) {
    throw conflict('RESOURCE_NAME_TAKEN', `A resource named "${existing.name}" already exists`);
  }
}

export async function createResource(
  actor: AuthContext,
  input: ResourceInput,
): Promise<ResourceDto> {
  assertOpenHours(input.availableFrom, input.availableUntil);
  await assertNameIsFree(actor.tenantId, input.name);

  const resource = await prisma.resource.create({
    data: {
      tenantId: actor.tenantId,
      name: input.name,
      type: input.type,
      capacity: input.capacity,
      hourlyCreditCost: input.hourlyCreditCost,
      hourlyRate: input.hourlyRate,
      description: input.description ?? null,
      floor: input.floor ?? null,
      amenities: input.amenities,
      availableFrom: input.availableFrom,
      availableUntil: input.availableUntil,
    },
  });
  return toResourceDto(resource);
}

export async function updateResource(
  actor: AuthContext,
  resourceId: string,
  input: ResourceUpdateInput,
): Promise<ResourceDto> {
  const resource = await prisma.resource.findFirst({
    where: { id: resourceId, tenantId: actor.tenantId },
  });
  if (!resource) throw notFound('RESOURCE_NOT_FOUND', 'Resource not found');

  assertOpenHours(
    input.availableFrom ?? resource.availableFrom,
    input.availableUntil ?? resource.availableUntil,
  );
  if (input.name && input.name !== resource.name) {
    await assertNameIsFree(actor.tenantId, input.name, resource.id);
  }

  const updated = await prisma.resource.update({
    where: { id: resource.id },
    data: {
      name: input.name,
      type: input.type,
      capacity: input.capacity,
      hourlyCreditCost: input.hourlyCreditCost,
      hourlyRate: input.hourlyRate,
      description: input.description,
      floor: input.floor,
      amenities: input.amenities,
      availableFrom: input.availableFrom,
      availableUntil: input.availableUntil,
      isActive: input.isActive,
    },
  });
  return toResourceDto(updated);
}
