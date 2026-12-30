import type { FastifyReply, FastifyRequest } from 'fastify';
import { statusText } from '../errors';
import {
  consumeRateLimit,
  RATE_LIMIT_MAX_REQUESTS,
  type RateLimitResult,
} from '../services/apiKeyRateLimiter';

/** Needs `request.apiClient`, so it must run after `authenticateApiKey`. */
export async function enforceApiKeyRateLimit(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  let result: RateLimitResult;
  try {
    result = await consumeRateLimit(request.apiClient.keyId);
  } catch (err) {
    // The limit protects the service from runaway clients. A fault in it should not stop partners
    // from booking, so let the request through and make the fault visible in the logs.
    request.log.error({ err, keyId: request.apiClient.keyId }, 'rate limit check failed');
    return;
  }
  if (result.allowed) return;

  return reply
    .code(429)
    .header('Retry-After', result.retryAfterSeconds)
    .send({
      statusCode: 429,
      error: statusText(429),
      message: `Rate limit of ${RATE_LIMIT_MAX_REQUESTS} requests per minute exceeded`,
    });
}
