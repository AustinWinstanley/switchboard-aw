import type { FastifyRequest } from 'fastify';

/**
 * Query parameters whose values may be logged. Anything else is hidden, so a new parameter that can
 * hold personal data, as `search` does, stays out of the logs unless someone adds it here.
 */
const LOGGED_PARAMS = new Set([
  'activeOnly',
  'date',
  'from',
  'includeInactive',
  'memberId',
  'order',
  'page',
  'pageSize',
  'resourceId',
  'sort',
  'status',
  'to',
  'type',
  'weekStart',
  'when',
]);

const REDACTED = '[redacted]';
const WORD = /[^\s<>"'(),;:/?&=]+/g;

/** Finds addresses word by word, which stays fast on very long input. */
export function redactEmails(text: string): string {
  // The @ is percent-encoded in most URLs.
  return text.replace(WORD, (word) => (/@|%40/.test(word) ? '[email]' : word));
}

/** A request URL with everything that could be personal data replaced. */
export function redactUrl(url: string): string {
  const queryStart = url.indexOf('?');
  if (queryStart === -1) return redactEmails(url);
  const query = url
    .slice(queryStart + 1)
    .split('&')
    .map(redactParam)
    .join('&');
  return `${redactEmails(url.slice(0, queryStart))}?${query}`;
}

function redactParam(param: string): string {
  const [name, value] = param.split(/=(.*)/s, 2);
  if (LOGGED_PARAMS.has(name)) return param;
  if (value === undefined || !/^\w+$/.test(name)) return REDACTED;
  return value === '' ? param : `${name}=${REDACTED}`;
}

export function loggerOptions({ level, pretty }: { level: string; pretty: boolean }) {
  return {
    level,
    serializers: {
      // The same fields Fastify logs, with a safe URL.
      req: (request: FastifyRequest) => ({
        method: request.method,
        url: redactUrl(request.url),
        host: request.host,
        remoteAddress: request.ip,
        remotePort: request.socket?.remotePort,
      }),
    },
    ...(pretty && {
      transport: {
        target: 'pino-pretty',
        options: { translateTime: 'HH:MM:ss', ignore: 'pid,hostname', singleLine: true },
      },
    }),
  };
}
