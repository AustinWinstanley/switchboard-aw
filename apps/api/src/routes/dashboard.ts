import type { FastifyInstance } from 'fastify';
import { authenticate } from '../plugins/auth';
import { getDashboard } from '../services/dashboardService';

export async function dashboardRoutes(app: FastifyInstance): Promise<void> {
  app.get('/dashboard', { preHandler: authenticate }, async (request) => {
    return getDashboard(request.user);
  });
}
