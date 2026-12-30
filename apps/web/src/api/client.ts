const TOKEN_STORAGE_KEY = 'switchboard.token';

const API_BASE = '/api';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string | null;
  readonly details: unknown;

  constructor(status: number, message: string, code: string | null = null, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_STORAGE_KEY);
}

export function storeToken(token: string | null): void {
  if (token) {
    localStorage.setItem(TOKEN_STORAGE_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
  }
}

let unauthorizedHandler: (() => void) | null = null;

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

type QueryParams = Record<string, string | number | boolean | null | undefined>;

interface RequestOptions {
  query?: QueryParams;
  accept?: string;
  body?: unknown;
  // A failed login is a 401 as well, but it must not end the current session.
  keepSessionOn401?: boolean;
}

// The API has two error shapes: { error: { code, message } } on the newer
// routes and { statusCode, error, message } everywhere else.
interface ErrorPayload {
  error?: { code?: string; message?: string; details?: unknown } | string;
  message?: string | string[];
}

function buildUrl(path: string, query?: QueryParams): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined || value === null || value === '') continue;
    params.set(key, String(value));
  }
  const queryString = params.toString();
  return `${API_BASE}${path}${queryString ? `?${queryString}` : ''}`;
}

async function toApiError(response: Response): Promise<ApiError> {
  const fallback = response.statusText || `Request failed with status ${response.status}`;
  // Proxies and crashes can produce bodies that are not JSON at all.
  const payload = (await response.json().catch(() => null)) as ErrorPayload | null;
  if (!payload || typeof payload !== 'object') {
    return new ApiError(response.status, fallback);
  }
  if (payload.error && typeof payload.error === 'object') {
    const { code, message, details } = payload.error;
    return new ApiError(response.status, message || fallback, code ?? null, details);
  }
  const message = Array.isArray(payload.message) ? payload.message.join(', ') : payload.message;
  const label = typeof payload.error === 'string' ? payload.error : null;
  return new ApiError(response.status, message || label || fallback);
}

const networkError = () =>
  new ApiError(
    0,
    'Could not reach the server. Check your connection and try again.',
    'NETWORK_ERROR',
  );

/** Sends an authenticated request and throws an ApiError unless it succeeds. */
async function send(method: string, path: string, options: RequestOptions): Promise<Response> {
  const headers: Record<string, string> = { Accept: options.accept ?? 'application/json' };
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';

  let response: Response;
  try {
    response = await fetch(buildUrl(path, options.query), {
      method,
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });
  } catch {
    throw networkError();
  }

  if (!response.ok) {
    const error = await toApiError(response);
    if (response.status === 401 && !options.keepSessionOn401) {
      unauthorizedHandler?.();
    }
    throw error;
  }
  return response;
}

async function request<T>(method: string, path: string, options: RequestOptions = {}): Promise<T> {
  const response = await send(method, path, options);
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

export interface DownloadedFile {
  blob: Blob;
  // The name the server suggests, if it sent one.
  name: string | null;
}

// A plain link cannot carry the bearer token, so files are fetched like any other request.
async function download(path: string, query?: QueryParams): Promise<DownloadedFile> {
  const response = await send('GET', path, { query, accept: '*/*' });
  const disposition = response.headers.get('Content-Disposition') ?? '';
  const name = /filename="([^"]+)"/.exec(disposition)?.[1] ?? null;
  try {
    return { blob: await response.blob(), name };
  } catch {
    // The connection dropped part-way. Never hand over an incomplete file.
    throw networkError();
  }
}

export const api = {
  get: <T>(path: string, query?: QueryParams) => request<T>('GET', path, { query }),
  post: <T>(path: string, body?: unknown, options?: Pick<RequestOptions, 'keepSessionOn401'>) =>
    request<T>('POST', path, { ...options, body: body ?? {} }),
  patch: <T>(path: string, body: unknown) => request<T>('PATCH', path, { body }),
  delete: <T = void>(path: string) => request<T>('DELETE', path),
  download,
};

export function isApiError(error: unknown, codeOrStatus?: string | number): error is ApiError {
  if (!(error instanceof ApiError)) return false;
  if (codeOrStatus === undefined) return true;
  return typeof codeOrStatus === 'number'
    ? error.status === codeOrStatus
    : error.code === codeOrStatus;
}

export function errorMessage(
  error: unknown,
  fallback = 'Something went wrong. Please try again.',
): string {
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}
