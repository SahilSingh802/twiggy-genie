import type { Request } from 'express';
import { ApiError } from '../domain/api-error.js';

export function assertTrustedOrigin(
  request: Request,
  expectedOrigin = process.env['WEB_ORIGIN'],
): void {
  if (!expectedOrigin) {
    throw new ApiError(
      503,
      'SESSION_CONFIG_ERROR',
      'Browser session origin is not configured.',
    );
  }

  let trustedOrigin: string;
  try {
    const configuredUrl = new URL(expectedOrigin);
    if (configuredUrl.protocol !== 'https:' && configuredUrl.protocol !== 'http:') {
      throw new Error('Unsupported origin protocol.');
    }
    trustedOrigin = configuredUrl.origin;
  } catch {
    throw new ApiError(503, 'SESSION_CONFIG_ERROR', 'Browser session origin is invalid.');
  }

  const origin = request.get('origin');
  if (!origin) {
    throw new ApiError(403, 'CSRF_REJECTED', 'Request origin is not allowed.');
  }
  let requestOrigin: string;
  try {
    const requestUrl = new URL(origin);
    if (requestUrl.protocol !== 'https:' && requestUrl.protocol !== 'http:') {
      throw new Error('Unsupported request origin protocol.');
    }
    requestOrigin = requestUrl.origin;
  } catch {
    throw new ApiError(403, 'CSRF_REJECTED', 'Request origin is not allowed.');
  }

  if (requestOrigin !== trustedOrigin) {
    throw new ApiError(403, 'CSRF_REJECTED', 'Request origin is not allowed.');
  }
}
