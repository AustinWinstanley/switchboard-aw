import type { FastifyRequest } from 'fastify';
import { httpErrors } from './httpErrors';

/** Postgres cannot store a null character, or half of a surrogate pair (a broken emoji). */
function isStorable(text: string): boolean {
  return !text.includes('\0') && !/\p{Surrogate}/u.test(text);
}

/** Refuses any text in the request that the database would fail on, wherever it is. */
export async function requireStorableText(request: FastifyRequest): Promise<void> {
  // A list instead of recursion, so that deeply nested JSON cannot overflow the stack.
  const toCheck: unknown[] = [request.params, request.query, request.body];
  while (toCheck.length > 0) {
    const value = toCheck.pop();
    if (typeof value === 'string' && !isStorable(value)) {
      throw httpErrors.badRequest('Text contains characters that cannot be stored');
    }
    if (typeof value === 'object' && value !== null) {
      for (const item of Object.values(value)) toCheck.push(item);
    }
  }
}
