import type { ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';
import { ApiError } from '../domain/api-error.js';
import { sendError } from '../http/response.js';

export const errorHandler: ErrorRequestHandler = (
  error: unknown,
  _request,
  response,
  _next,
) => {
  if (error instanceof ApiError) {
    return sendError(response, error.status, error.code, error.message);
  }

  if (error instanceof ZodError) {
    return sendError(response, 400, 'VALIDATION_ERROR', 'Request validation failed.');
  }

  if (
    typeof error === 'object' &&
    error !== null &&
    'type' in error &&
    error.type === 'entity.parse.failed'
  ) {
    return sendError(response, 400, 'INVALID_JSON', 'Request body must be valid JSON.');
  }

  const status =
    typeof error === 'object' &&
    error !== null &&
    'status' in error &&
    typeof error.status === 'number'
      ? error.status
      : 500;
  if (status === 413) {
    return sendError(response, 413, 'PAYLOAD_TOO_LARGE', 'Request body is too large.');
  }

  console.error(
    'Unhandled API error:',
    error instanceof Error ? error.name : 'UnknownError',
  );
  return sendError(response, 500, 'INTERNAL_ERROR', 'An unexpected error occurred.');
};
