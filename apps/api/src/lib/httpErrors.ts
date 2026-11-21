import { statusText } from '../errors';

export class HttpError extends Error {
  readonly statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.name = 'HttpError';
    this.statusCode = statusCode;
  }

  toJSON() {
    return {
      statusCode: this.statusCode,
      error: statusText(this.statusCode),
      message: this.message,
    };
  }
}

export const httpErrors = {
  badRequest: (message: string) => new HttpError(400, message),
  unauthorized: (message = 'Unauthorized') => new HttpError(401, message),
  forbidden: (message = 'Forbidden') => new HttpError(403, message),
  notFound: (message = 'Not found') => new HttpError(404, message),
  conflict: (message: string) => new HttpError(409, message),
};
