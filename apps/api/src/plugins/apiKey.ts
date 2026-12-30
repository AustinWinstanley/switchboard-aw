import type { Tenant } from '@prisma/client';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { prisma } from '../db';
import { hashApiKey } from '../lib/apiKeys';

export interface ApiClient {
  keyId: string;
  keyName: string;
  tenant: Tenant;
}

declare module 'fastify' {
  interface FastifyRequest {
    apiClient: ApiClient;
  }
}

export async function authenticateApiKey(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  const header = request.headers['x-api-key'];
  const key = Array.isArray(header) ? header[0] : header;
  if (!key) {
    return reply
      .code(401)
      .send({ statusCode: 401, error: 'Unauthorized', message: 'Missing X-API-Key header' });
  }

  const record = await prisma.apiKey.findUnique({
    where: { keyHash: hashApiKey(key) },
    include: { tenant: true },
  });
  if (!record || record.revokedAt) {
    return reply
      .code(401)
      .send({ statusCode: 401, error: 'Unauthorized', message: 'Invalid API key' });
  }

  request.apiClient = { keyId: record.id, keyName: record.name, tenant: record.tenant };
}

/** Runs after the rate limit, so that rejected requests cost no write. */
export async function recordApiKeyUsage(request: FastifyRequest): Promise<void> {
  // Not awaited: the client should not wait for bookkeeping.
  prisma.apiKey
    .update({ where: { id: request.apiClient.keyId }, data: { lastUsedAt: new Date() } })
    .catch((err) => request.log.warn({ err }, 'failed to record api key usage'));
}

export function registerApiKeyAuth(app: FastifyInstance): void {
  app.decorateRequest('apiClient', null as unknown as ApiClient);
}
