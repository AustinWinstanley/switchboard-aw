import { Prisma } from '@prisma/client';
import type { FastifyError, FastifyReply, FastifyRequest } from 'fastify';
import { ZodError } from 'zod';

export class AppError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(statusCode: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export const validationError = (message: string, details?: unknown) =>
  new AppError(400, 'VALIDATION_ERROR', message, details);

export const unauthorized = (message = 'Authentication required') =>
  new AppError(401, 'UNAUTHORIZED', message);

export const forbidden = (message = 'You do not have permission to do that') =>
  new AppError(403, 'FORBIDDEN', message);

export const notFound = (code: string, message: string) => new AppError(404, code, message);

export const conflict = (code: string, message: string, details?: unknown) =>
  new AppError(409, code, message, details);

export const memberDeleted = () =>
  conflict('MEMBER_DELETED', 'This member has been deleted and cannot be changed');

function formatZodIssues(error: ZodError) {
  return error.issues.map((issue) => ({
    path: issue.path.join('.'),
    message: issue.message,
  }));
}

/**
 * The database had no room for the request, and trying again is safe:
 *
 * - P2024: no connection became free in time.
 * - P2028: a transaction could not start or finish in time, and was rolled back.
 * - P2037: Postgres refused another connection, so the statement never ran. If this
 *   happens on a client's first connection, Prisma raises an initialization error
 *   instead, usually without the code.
 */
function isDatabaseBusy(error: unknown): boolean {
  if (error instanceof Prisma.PrismaClientInitializationError) {
    return (
      error.errorCode === 'P2037' || error.message.includes('Too many database connections opened')
    );
  }
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    ['P2024', 'P2028', 'P2037'].includes(error.code)
  );
}

export function errorHandler(
  error: FastifyError | AppError | ZodError,
  request: FastifyRequest,
  reply: FastifyReply,
) {
  if (error instanceof AppError) {
    return reply.status(error.statusCode).send({
      error: {
        code: error.code,
        message: error.message,
        ...(error.details !== undefined ? { details: error.details } : {}),
      },
    });
  }

  if (error instanceof ZodError) {
    const issues = formatZodIssues(error);
    return reply.status(400).send({
      error: {
        code: 'VALIDATION_ERROR',
        message: issues[0]
          ? `${issues[0].path || 'body'}: ${issues[0].message}`
          : 'Invalid request',
        details: issues,
      },
    });
  }

  if (isDatabaseBusy(error)) {
    request.log.error({ err: error }, 'database busy');
    return reply
      .status(503)
      .header('Retry-After', 1)
      .send({
        statusCode: 503,
        error: statusText(503),
        message: 'The service is busy. Please try again in a moment.',
      });
  }

  const statusCode = (error as FastifyError).statusCode ?? 500;
  if (statusCode >= 500) {
    request.log.error({ err: error }, 'unhandled error');
  }

  return reply.status(statusCode).send({
    statusCode,
    error: statusText(statusCode),
    message: statusCode >= 500 ? 'Something went wrong' : error.message,
  });
}

const STATUS_TEXT: Record<number, string> = {
  400: 'Bad Request',
  401: 'Unauthorized',
  402: 'Payment Required',
  403: 'Forbidden',
  404: 'Not Found',
  409: 'Conflict',
  422: 'Unprocessable Entity',
  429: 'Too Many Requests',
  500: 'Internal Server Error',
  503: 'Service Unavailable',
};

export function statusText(statusCode: number): string {
  return STATUS_TEXT[statusCode] ?? 'Error';
}
