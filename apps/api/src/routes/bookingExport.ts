import { Readable } from 'node:stream';
import type { FastifyInstance } from 'fastify';
import { authenticate, requireRole } from '../plugins/auth';
import { exportBookingsCsv, parseExportRange } from '../services/bookingExportService';

export async function bookingExportRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', authenticate);
  app.addHook('preHandler', requireRole('admin'));

  app.get<{ Querystring: { from?: string; to?: string } }>(
    '/admin/bookings/export',
    async (request, reply) => {
      const range = parseExportRange(request.query);
      const csv = await exportBookingsCsv(request.user, range);
      return reply
        .type('text/csv; charset=utf-8')
        .header(
          'Content-Disposition',
          `attachment; filename="bookings-${range.from}-to-${range.to}.csv"`,
        )
        .header('Cache-Control', 'no-store')
        .send(Readable.from(csv));
    },
  );
}
