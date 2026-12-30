import type { FastifyInstance } from 'fastify';
import { transferCreditsSchema } from '@switchboard/shared';
import { authenticate } from '../plugins/auth';
import { getCreditSummary } from '../services/creditService';
import { transferCredits } from '../services/creditTransferService';

export async function creditRoutes(app: FastifyInstance): Promise<void> {
  app.get('/credits', { preHandler: authenticate }, async (request) => {
    return getCreditSummary(request.user);
  });

  app.post('/credits/transfer', { preHandler: authenticate }, async (request, reply) => {
    const input = transferCreditsSchema.parse(request.body);
    return reply.code(201).send(await transferCredits(request.user, input));
  });
}
