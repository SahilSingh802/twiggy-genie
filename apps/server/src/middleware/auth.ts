import {
  createHmac,
  timingSafeEqual,
} from 'node:crypto';
import type { Request, RequestHandler } from 'express';
import { db } from '../prisma/db.js';
import { ApiError } from '../domain/api-error.js';
import { hashToken } from '../security/tokens.js';

export type TokenUserLookup = (tokenHash: string) => Promise<number | null>;
export const SESSION_COOKIE_NAME = '__Host-twiggy_session';
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

declare global {
  namespace Express {
    interface Request {
      userId?: number;
      authToken?: string;
      authMethod?: 'bearer' | 'cookie';
    }
  }
}

export function authenticatedUserId(request: Request): number {
  if (request.userId === undefined) {
    throw new ApiError(401, 'UNAUTHORIZED', 'Authentication is required.');
  }
  return request.userId;
}

export function authenticatedToken(request: Request): string {
  if (request.authToken === undefined) {
    throw new ApiError(401, 'UNAUTHORIZED', 'Authentication is required.');
  }
  return request.authToken;
}

export async function lookupUserId(tokenHash: string): Promise<number | null> {
  const user = await db.orm.public.User
    .where({ tokenHash })
    .select('id')
    .first();
  return user?.id ?? null;
}

function sessionSecret(value = process.env['SESSION_SECRET']): string {
  if (!value || Buffer.byteLength(value, 'utf8') < 32) {
    throw new ApiError(
      503,
      'SESSION_CONFIG_ERROR',
      'Browser sessions are unavailable.',
    );
  }
  return value;
}

function sessionSignature(token: string, expiresAt: number, secret: string): Buffer {
  return createHmac('sha256', secret)
    .update(`${token}.${expiresAt}`)
    .digest();
}

export function createSessionCookieValue(
  token: string,
  secret = sessionSecret(),
  expiresAt = Date.now() + SESSION_TTL_MS,
): string {
  if (!/^[A-Za-z0-9_-]{32,}$/.test(token) || !Number.isSafeInteger(expiresAt)) {
    throw new Error('Invalid session cookie payload.');
  }
  const signature = sessionSignature(token, expiresAt, secret).toString('base64url');
  return `${token}.${expiresAt}.${signature}`;
}

function cookieValue(request: Request, name = SESSION_COOKIE_NAME): string | null {
  const matches = (request.get('cookie') ?? '')
    .split(';')
    .map((part) => part.trim())
    .filter((part) => part.startsWith(`${name}=`));
  if (matches.length !== 1) return null;
  return matches[0]!.slice(name.length + 1);
}

function hasCookie(request: Request, name = SESSION_COOKIE_NAME): boolean {
  return (request.get('cookie') ?? '')
    .split(';')
    .some((part) => part.trim().startsWith(`${name}=`));
}

export function readSessionToken(
  request: Request,
  secret = sessionSecret(),
  now = Date.now(),
): string | null {
  const value = cookieValue(request);
  if (!value) return null;
  const [token, rawExpiry, rawSignature, extra] = value.split('.');
  if (
    !token ||
    !rawExpiry ||
    !rawSignature ||
    extra !== undefined ||
    !/^[A-Za-z0-9_-]{32,}$/.test(token) ||
    !/^\d+$/.test(rawExpiry)
  ) {
    return null;
  }
  const expiresAt = Number(rawExpiry);
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= now) return null;

  const expected = sessionSignature(token, expiresAt, secret);
  let actual: Buffer;
  try {
    actual = Buffer.from(rawSignature, 'base64url');
  } catch {
    return null;
  }
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    return null;
  }
  return token;
}

async function authenticateToken(
  request: Request,
  token: string,
  method: 'bearer' | 'cookie',
  findUserId: TokenUserLookup,
  failureMessage = 'A valid authentication token is required.',
): Promise<void> {
  if (!token) {
    throw new ApiError(401, 'UNAUTHORIZED', failureMessage);
  }
  const tokenHash = hashToken(token);
  const userId = await findUserId(tokenHash);
  if (userId === null) {
    throw new ApiError(401, 'UNAUTHORIZED', failureMessage);
  }
  request.userId = userId;
  request.authToken = token;
  request.authMethod = method;
}

export function createAuthenticate(
  findUserId: TokenUserLookup = lookupUserId,
): RequestHandler {
  return async (request, _response, next) => {
    const authorization = request.get('authorization');
    const match = authorization?.match(/^Bearer\s+(\S+)$/i);
    if (!match) {
      throw new ApiError(401, 'UNAUTHORIZED', 'A valid bearer token is required.');
    }

    await authenticateToken(
      request,
      match[1]!,
      'bearer',
      findUserId,
      'A valid bearer token is required.',
    );
    next();
  };
}

export interface SessionAuthenticationOptions {
  findUserId?: TokenUserLookup;
  secret?: string;
  now?: () => number;
}

export function createSessionAuthenticate(
  options: SessionAuthenticationOptions = {},
): RequestHandler {
  const findUserId = options.findUserId ?? lookupUserId;
  return async (request, _response, next) => {
    if (!hasCookie(request)) {
      throw new ApiError(401, 'UNAUTHORIZED', 'A valid browser session is required.');
    }
    const token = readSessionToken(
      request,
      sessionSecret(options.secret),
      options.now?.() ?? Date.now(),
    );
    if (!token) {
      throw new ApiError(401, 'UNAUTHORIZED', 'A valid browser session is required.');
    }
    await authenticateToken(
      request,
      token,
      'cookie',
      findUserId,
      'A valid browser session is required.',
    );
    next();
  };
}

export function createOptionalSessionAuthenticate(
  options: SessionAuthenticationOptions = {},
): RequestHandler {
  const findUserId = options.findUserId ?? lookupUserId;
  return async (request, _response, next) => {
    if (!hasCookie(request)) {
      next();
      return;
    }
    const token = readSessionToken(
      request,
      sessionSecret(options.secret),
      options.now?.() ?? Date.now(),
    );
    if (!token) {
      throw new ApiError(401, 'UNAUTHORIZED', 'A valid browser session is required.');
    }
    await authenticateToken(
      request,
      token,
      'cookie',
      findUserId,
      'A valid browser session is required.',
    );
    next();
  };
}

export function createBearerOrSessionAuthenticate(
  options: SessionAuthenticationOptions = {},
): RequestHandler {
  const findUserId = options.findUserId ?? lookupUserId;
  return async (request, _response, next) => {
    const authorization = request.get('authorization');
    if (authorization !== undefined) {
      const match = authorization.match(/^Bearer\s+(\S+)$/i);
      if (!match) {
        throw new ApiError(401, 'UNAUTHORIZED', 'A valid bearer token is required.');
      }
      await authenticateToken(
        request,
        match[1]!,
        'bearer',
        findUserId,
        'A valid bearer token is required.',
      );
      next();
      return;
    }
    if (!hasCookie(request)) {
      throw new ApiError(401, 'UNAUTHORIZED', 'Authentication is required.');
    }
    const token = readSessionToken(
      request,
      sessionSecret(options.secret),
      options.now?.() ?? Date.now(),
    );
    if (!token) {
      throw new ApiError(401, 'UNAUTHORIZED', 'Authentication is required.');
    }
    await authenticateToken(
      request,
      token,
      'cookie',
      findUserId,
      'A valid browser session is required.',
    );
    next();
  };
}

export const authenticate = createAuthenticate();
