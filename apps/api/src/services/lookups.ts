import type { Resource, Tenant } from '@prisma/client';
import { prisma } from '../db';
import { notFound } from '../errors';

export async function loadTenant(tenantId: string): Promise<Tenant> {
  const tenant = await prisma.tenant.findUnique({ where: { id: tenantId } });
  if (!tenant) {
    throw notFound('TENANT_NOT_FOUND', 'Workspace not found');
  }
  return tenant;
}

export async function loadResource(tenantId: string, resourceId: string): Promise<Resource> {
  const resource = await prisma.resource.findFirst({ where: { id: resourceId, tenantId } });
  if (!resource) {
    throw notFound('RESOURCE_NOT_FOUND', 'Resource not found');
  }
  return resource;
}
