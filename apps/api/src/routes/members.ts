import type { FastifyInstance, FastifyReply } from 'fastify';
import { createMemberSchema, grantCreditsSchema, updateMemberSchema } from '@switchboard/shared';
import type { ZodTypeAny, z } from 'zod';
import { parsePagination } from '../lib/pagination';
import { authenticate, requireRole } from '../plugins/auth';
import { grantCredits } from '../services/creditService';
import { deleteMember } from '../services/memberDeletion';
import { listMembers, parseMemberListQuery } from '../services/memberListService';
import { createMember, getMemberDetail, updateMember } from '../services/memberService';

interface IdParams {
  id: string;
}

function parseBody<T extends ZodTypeAny>(
  schema: T,
  body: unknown,
  reply: FastifyReply,
): z.infer<T> | null {
  const result = schema.safeParse(body);
  if (!result.success) {
    const issue = result.error.issues[0];
    const field = issue?.path.join('.');
    reply.code(400).send({
      statusCode: 400,
      error: 'Bad Request',
      message: field ? `${field}: ${issue.message}` : (issue?.message ?? 'Invalid request body'),
    });
    return null;
  }
  return result.data;
}

export async function memberRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', authenticate);
  app.addHook('preHandler', requireRole('admin'));

  app.get<{ Querystring: Record<string, unknown> }>('/members', async (request) => {
    return listMembers(
      request.user,
      parseMemberListQuery(request.query),
      parsePagination(request.query),
    );
  });

  app.get<{ Params: IdParams }>('/members/:id', async (request) => {
    return getMemberDetail(request.user, request.params.id);
  });

  app.post('/members', async (request, reply) => {
    const input = parseBody(createMemberSchema, request.body, reply);
    if (!input) return reply;
    const member = await createMember(request.user, input);
    return reply.code(201).send(member);
  });

  app.patch<{ Params: IdParams }>('/members/:id', async (request, reply) => {
    const input = parseBody(updateMemberSchema, request.body, reply);
    if (!input) return reply;
    return updateMember(request.user, request.params.id, input);
  });

  app.delete<{ Params: IdParams }>('/members/:id', async (request, reply) => {
    await deleteMember(request.user, request.params.id);
    return reply.code(204).send();
  });

  app.post<{ Params: IdParams }>('/members/:id/credits', async (request, reply) => {
    const input = parseBody(grantCreditsSchema, request.body, reply);
    if (!input) return reply;
    return grantCredits(request.user, request.params.id, input);
  });
}
