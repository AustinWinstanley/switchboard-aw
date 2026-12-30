import { Prisma } from '@prisma/client';
import { prisma } from '../db';

export const RATE_LIMIT_MAX_REQUESTS = 60;
export const RATE_LIMIT_WINDOW_SECONDS = 60;

export type RateLimitResult = { allowed: true } | { allowed: false; retryAfterSeconds: number };

interface AttemptRow {
  admitted: boolean;
  /** Set when the window was already full as the statement started. */
  retryAfterSeconds: number | null;
}

const LIMIT = Prisma.sql`${RATE_LIMIT_MAX_REQUESTS}::int`;
const WINDOW = Prisma.sql`make_interval(secs => ${RATE_LIMIT_WINDOW_SECONDS}::int)`;

/**
 * Counts one request against an API key, if it still has allowance.
 *
 * This is a sliding window: a row per key holds the times of its last RATE_LIMIT_MAX_REQUESTS
 * admitted requests, oldest first. A request is admitted unless the oldest of a full set is still
 * inside the window, so no period of that length ever contains more than the limit. Postgres holds
 * the state and supplies the clock, so every API instance shares one limit.
 */
export async function consumeRateLimit(apiKeyId: string): Promise<RateLimitResult> {
  for (;;) {
    const attempt = await attemptAdmission(apiKeyId);
    if (attempt.admitted) return { allowed: true };
    if (attempt.retryAfterSeconds !== null) {
      return { allowed: false, retryAfterSeconds: attempt.retryAfterSeconds };
    }
    // Simultaneous requests took the last of the allowance while this one waited for the row lock.
    // Look again: the window is now seen as full, or a slot has opened since.
  }
}

/**
 * One atomic statement. Rejection is normally decided by the `full_window` read alone, so a client
 * stuck in a loop neither writes nor queues for the row lock. The same condition is checked again on
 * the locked row, which is what keeps simultaneous requests within the limit.
 *
 * `admitted_at[cardinality(admitted_at) - LIMIT + 1]` is the oldest of the last LIMIT requests. It is
 * NULL, and so never inside the window, when there have been fewer.
 */
async function attemptAdmission(apiKeyId: string): Promise<AttemptRow> {
  const [row] = await prisma.$queryRaw<AttemptRow[]>`
    WITH full_window AS (
      SELECT admitted_at[cardinality(admitted_at) - ${LIMIT} + 1] + ${WINDOW} - now() AS remaining
      FROM api_key_rate_limits
      WHERE api_key_id = ${apiKeyId}
        AND admitted_at[cardinality(admitted_at) - ${LIMIT} + 1] > now() - ${WINDOW}
    ),
    admission AS (
      INSERT INTO api_key_rate_limits AS usage (api_key_id, admitted_at)
      SELECT ${apiKeyId}, ARRAY[clock_timestamp()]
      WHERE NOT EXISTS (SELECT 1 FROM full_window)
      ON CONFLICT (api_key_id) DO UPDATE
        -- clock_timestamp(), not now(): it is read once the row is locked, so times stay in order.
        SET admitted_at =
          (usage.admitted_at || clock_timestamp())[cardinality(usage.admitted_at) - ${LIMIT} + 2:]
        WHERE (
          usage.admitted_at[cardinality(usage.admitted_at) - ${LIMIT} + 1]
            > clock_timestamp() - ${WINDOW}
        ) IS NOT TRUE
      RETURNING 1
    )
    SELECT
      EXISTS (SELECT 1 FROM admission) AS "admitted",
      (SELECT ceil(extract(epoch FROM remaining))::int FROM full_window) AS "retryAfterSeconds"`;
  if (!row) throw new Error('Rate limit query returned no result');
  return row;
}
