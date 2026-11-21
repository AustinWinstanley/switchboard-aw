import type { FastifyInstance } from 'fastify';
import { prisma } from '../db';

export async function healthRoutes(app: FastifyInstance): Promise<void> {
  app.get('/health', async (_request, reply) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      return { status: 'ok', uptime: Math.round(process.uptime()) };
    } catch {
      return reply.code(503).send({ status: 'unavailable' });
    }
  });
}
