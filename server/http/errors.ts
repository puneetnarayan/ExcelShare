export class HttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

export const badRequest = (message = 'Bad request', details?: unknown) => new HttpError(400, 'bad_request', message, details);
export const validationFailed = (details: unknown) => new HttpError(422, 'validation_failed', 'Request validation failed', details);
export const unauthorized = (message = 'Authentication required') => new HttpError(401, 'unauthorized', message);
export const forbidden = (message = 'You do not have permission to perform this action') => new HttpError(403, 'forbidden', message);
export const notFound = (message = 'Not found') => new HttpError(404, 'not_found', message);
export const conflict = (message: string, details?: unknown) => new HttpError(409, 'conflict', message, details);
export const payloadTooLarge = () => new HttpError(413, 'payload_too_large', 'Request body is too large');
export const unsupportedMediaType = () => new HttpError(415, 'unsupported_media_type', 'Content-Type must be application/json');
export const tooManyRequests = (message = 'Too many attempts. Try again later.') => new HttpError(429, 'too_many_requests', message);
