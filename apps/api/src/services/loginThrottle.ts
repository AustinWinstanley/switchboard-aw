import { createHmac } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { config } from '../config';
import { prisma } from '../db';
import { HttpError } from '../lib/httpErrors';

export const MAX_LOGIN_FAILURES = 10;
export const LOGIN_FAILURE_WINDOW_SECONDS = 15 * 60;
const PURGE_BATCH = 100;

const WINDOW = Prisma.sql`make_interval(secs => ${LOGIN_FAILURE_WINDOW_SECONDS}::int)`;

/** Keyed, so that nobody with the table can test which addresses are in it. */
function hashEmail(email: string): string {
  return createHmac('sha256', config.jwtSecret).update(email).digest('hex');
}

export class TooManyLoginFailures extends HttpError {
  constructor(readonly retryAfterSeconds: number) {
    const minutes = Math.ceil(retryAfterSeconds / 60);
    super(
      429,
      `Too many failed sign-in attempts. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}`,
    );
  }
}

/**
 * Throws if the address has reached the limit. The lock makes this wait behind failures already being
 * recorded: a correct guess sent among many wrong ones must not overtake them.
 */
export async function assertLoginAllowed(email: string): Promise<void> {
  const [row] = await prisma.$queryRaw<Array<{ failures: number; seconds: number }>>`
    SELECT failures, ceil(extract(epoch FROM expires_at - clock_timestamp()))::int AS seconds
    FROM login_failures
    WHERE email_hash = ${hashEmail(email)}
    FOR UPDATE`;
  if (row && row.failures >= MAX_LOGIN_FAILURES && row.seconds > 0) {
    throw new TooManyLoginFailures(row.seconds);
  }
}

/**
 * Counts a failed attempt, or throws if others reached the limit first. The window starts at the
 * first failure and is not extended, so one lockout never lasts longer than its length.
 *
 * One statement on the database clock: simultaneous failures take turns on the row, whichever
 * instance they reach.
 */
export async function recordLoginFailure(email: string): Promise<void> {
  const counted = await prisma.$executeRaw`
    INSERT INTO login_failures AS current (email_hash, failures, expires_at)
    VALUES (${hashEmail(email)}, 1, clock_timestamp() + ${WINDOW})
    ON CONFLICT (email_hash) DO UPDATE SET
      failures = CASE
        WHEN current.expires_at <= clock_timestamp() THEN 1 ELSE current.failures + 1 END,
      expires_at = CASE
        WHEN current.expires_at <= clock_timestamp() THEN excluded.expires_at
        ELSE current.expires_at END
    WHERE current.expires_at <= clock_timestamp() OR current.failures < ${MAX_LOGIN_FAILURES}`;
  if (counted === 0) await assertLoginAllowed(email);
  await purgeExpired();
}

/** Skips rows that are in use, so it never waits. Each failure adds at most one row. */
async function purgeExpired(): Promise<void> {
  await prisma.$executeRaw`
    DELETE FROM login_failures WHERE email_hash IN (
      SELECT email_hash FROM login_failures WHERE expires_at <= now()
      LIMIT ${PURGE_BATCH} FOR UPDATE SKIP LOCKED
    )`;
}
