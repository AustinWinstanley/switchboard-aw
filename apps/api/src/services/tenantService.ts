import type {
  ApiKeyDto,
  CreateApiKeyInput,
  CreatedApiKey,
  EmailLogResponse,
  TenantSettings,
  TenantSettingsInput,
} from '@switchboard/shared';
import { prisma } from '../db';
import { generateApiKey } from '../lib/apiKeys';
import { httpErrors } from '../lib/httpErrors';
import type { PageParams } from '../lib/pagination';
import type { AuthContext } from '../plugins/auth';
import { toApiKeyDto, toEmailLogDto, toTenantSettings } from '../serializers';

const MAX_ACTIVE_KEYS = 10;

export async function getTenantSettings(tenantId: string): Promise<TenantSettings> {
  const tenant = await prisma.tenant.findUnique({ where: { id: tenantId } });
  if (!tenant) throw httpErrors.notFound('Workspace not found');
  return toTenantSettings(tenant);
}

export async function updateTenantSettings(
  actor: AuthContext,
  input: TenantSettingsInput,
): Promise<TenantSettings> {
  if (input.timezone !== undefined && actor.role !== 'owner') {
    const current = await prisma.tenant.findUnique({
      where: { id: actor.tenantId },
      select: { timezone: true },
    });
    if (current && current.timezone !== input.timezone) {
      throw httpErrors.forbidden('Only owners can change the workspace timezone');
    }
  }

  const tenant = await prisma.tenant.update({
    where: { id: actor.tenantId },
    data: {
      name: input.name,
      contactEmail: input.contactEmail,
      timezone: input.timezone,
      cancellationWindowHours: input.cancellationWindowHours,
      lateCancelRefundPercent: input.lateCancelRefundPercent,
      maxBookingHours: input.maxBookingHours,
    },
  });
  return toTenantSettings(tenant);
}

export async function listApiKeys(tenantId: string): Promise<ApiKeyDto[]> {
  const keys = await prisma.apiKey.findMany({
    where: { tenantId },
    orderBy: { createdAt: 'desc' },
  });
  return keys.map(toApiKeyDto);
}

export async function createApiKey(
  actor: AuthContext,
  input: CreateApiKeyInput,
): Promise<CreatedApiKey> {
  const active = await prisma.apiKey.count({
    where: { tenantId: actor.tenantId, revokedAt: null },
  });
  if (active >= MAX_ACTIVE_KEYS) {
    throw httpErrors.badRequest(`A workspace can have at most ${MAX_ACTIVE_KEYS} active API keys`);
  }

  const generated = generateApiKey();
  const record = await prisma.apiKey.create({
    data: {
      tenantId: actor.tenantId,
      name: input.name,
      prefix: generated.prefix,
      keyHash: generated.keyHash,
      createdById: actor.id,
    },
  });
  return { ...toApiKeyDto(record), key: generated.key };
}

export async function revokeApiKey(actor: AuthContext, keyId: string): Promise<void> {
  const record = await prisma.apiKey.findFirst({
    where: { id: keyId, tenantId: actor.tenantId },
  });
  if (!record) throw httpErrors.notFound('API key not found');
  if (record.revokedAt) return;

  await prisma.$transaction([
    prisma.apiKey.update({ where: { id: record.id }, data: { revokedAt: new Date() } }),
    prisma.apiKeyRateLimit.deleteMany({ where: { apiKeyId: record.id } }),
  ]);
}

export async function listEmailActivity(
  tenantId: string,
  page: PageParams,
): Promise<EmailLogResponse> {
  const [items, total] = await Promise.all([
    prisma.emailLog.findMany({
      where: { tenantId },
      orderBy: { createdAt: 'desc' },
      skip: page.skip,
      take: page.take,
    }),
    prisma.emailLog.count({ where: { tenantId } }),
  ]);
  return { items: items.map(toEmailLogDto), total, page: page.page, pageSize: page.pageSize };
}
