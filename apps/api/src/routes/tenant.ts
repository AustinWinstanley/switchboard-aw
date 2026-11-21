import type { FastifyInstance } from 'fastify';
import { createApiKeySchema, tenantSettingsSchema } from '@switchboard/shared';
import { httpErrors } from '../lib/httpErrors';
import { parsePagination } from '../lib/pagination';
import { authenticate, requireRole } from '../plugins/auth';
import {
  createApiKey,
  getTenantSettings,
  listApiKeys,
  listEmailActivity,
  revokeApiKey,
  updateTenantSettings,
} from '../services/tenantService';

export async function tenantRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', authenticate);

  app.get('/tenant', async (request) => {
    return getTenantSettings(request.user.tenantId);
  });

  app.patch('/tenant', { preHandler: requireRole('admin') }, async (request) => {
    const parsed = tenantSettingsSchema.safeParse(request.body);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw httpErrors.badRequest(
        issue ? `${issue.path.join('.')}: ${issue.message}` : 'Invalid request body',
      );
    }
    return updateTenantSettings(request.user, parsed.data);
  });

  app.get<{ Querystring: Record<string, unknown> }>(
    '/tenant/emails',
    { preHandler: requireRole('admin') },
    async (request) => {
      return listEmailActivity(request.user.tenantId, parsePagination(request.query));
    },
  );

  app.get('/tenant/api-keys', { preHandler: requireRole('admin') }, async (request) => {
    return listApiKeys(request.user.tenantId);
  });

  app.post('/tenant/api-keys', { preHandler: requireRole('owner') }, async (request, reply) => {
    const parsed = createApiKeySchema.safeParse(request.body);
    if (!parsed.success) {
      throw httpErrors.badRequest('name is required');
    }
    const created = await createApiKey(request.user, parsed.data);
    return reply.code(201).send(created);
  });

  app.delete<{ Params: { id: string } }>(
    '/tenant/api-keys/:id',
    { preHandler: requireRole('owner') },
    async (request, reply) => {
      await revokeApiKey(request.user, request.params.id);
      return reply.code(204).send();
    },
  );
}
