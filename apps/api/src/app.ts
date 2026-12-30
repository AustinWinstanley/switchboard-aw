import cors from '@fastify/cors';
import Fastify, {
  type FastifyError,
  type FastifyInstance,
  type FastifyServerOptions,
} from 'fastify';
import { config } from './config';
import { errorHandler } from './errors';
import { HttpError } from './lib/httpErrors';
import { loggerOptions } from './lib/logging';
import { requireStorableText } from './lib/storableText';
import { registerApiKeyAuth } from './plugins/apiKey';
import { registerAuth } from './plugins/auth';
import { authRoutes } from './routes/auth';
import { bookingExportRoutes } from './routes/bookingExport';
import { bookingRoutes } from './routes/bookings';
import { creditRoutes } from './routes/credits';
import { dashboardRoutes } from './routes/dashboard';
import { healthRoutes } from './routes/health';
import { invoiceRoutes } from './routes/invoices';
import { memberRoutes } from './routes/members';
import { publicApiRoutes } from './routes/publicApi';
import { resourceRoutes } from './routes/resources';
import { tenantRoutes } from './routes/tenant';
import { utilizationRoutes } from './routes/utilization';
import { TooManyLoginFailures } from './services/loginThrottle';

function defaultLogger(): FastifyServerOptions['logger'] {
  if (config.logLevel === 'silent') return false;
  return loggerOptions({ level: config.logLevel, pretty: !config.isProduction });
}

export async function buildApp({
  logger = defaultLogger(),
}: Pick<FastifyServerOptions, 'logger'> = {}): Promise<FastifyInstance> {
  const app = Fastify({ logger });

  await app.register(cors, { origin: config.corsOrigins });

  registerAuth(app);
  registerApiKeyAuth(app);
  app.addHook('preValidation', requireStorableText);

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof TooManyLoginFailures) {
      reply.header('Retry-After', error.retryAfterSeconds);
    }
    if (error instanceof HttpError) {
      return reply.status(error.statusCode).send(error.toJSON());
    }
    return errorHandler(error as FastifyError, request, reply);
  });

  app.setNotFoundHandler((request, reply) => {
    reply.code(404).send({
      statusCode: 404,
      error: 'Not Found',
      message: `Route ${request.method} ${request.url} not found`,
    });
  });

  await app.register(
    async (api) => {
      await api.register(healthRoutes);
      await api.register(authRoutes);
      await api.register(tenantRoutes);
      await api.register(resourceRoutes);
      await api.register(bookingRoutes);
      await api.register(bookingExportRoutes);
      await api.register(memberRoutes);
      await api.register(creditRoutes);
      await api.register(dashboardRoutes);
      await api.register(invoiceRoutes);
      await api.register(utilizationRoutes);
    },
    { prefix: '/api' },
  );

  await app.register(publicApiRoutes, { prefix: '/public/v1' });

  return app;
}
