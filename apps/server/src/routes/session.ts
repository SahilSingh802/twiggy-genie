import { Router, type RequestHandler, type Response } from 'express';
import { z } from 'zod';
import { ApiError } from '../domain/api-error.js';
import {
  createOptionalSessionAuthenticate,
  createSessionCookieValue,
  SESSION_COOKIE_NAME,
  SESSION_TTL_MS,
  type SessionAuthenticationOptions,
  authenticatedToken,
  authenticatedUserId,
} from '../middleware/auth.js';
import { assertTrustedOrigin } from '../middleware/csrf.js';
import { sendSuccess } from '../http/response.js';
import {
  issueUserToken,
  updateUserProfile,
  type UserProfile,
} from '../services/identity.js';
import { userProfileSchema } from './evaluation.js';

export interface SessionRouterOptions extends SessionAuthenticationOptions {
  webOrigin?: string;
  issueToken?: (profile: UserProfile) => Promise<{ token: string; userId: number }>;
  updateProfile?: (userId: number, profile: UserProfile) => Promise<void>;
  optionalAuthentication?: RequestHandler;
}

function assertSessionSecret(secret = process.env['SESSION_SECRET']): string {
  if (!secret || Buffer.byteLength(secret, 'utf8') < 32) {
    throw new ApiError(
      503,
      'SESSION_CONFIG_ERROR',
      'Browser sessions are unavailable.',
    );
  }
  return secret;
}

function setSessionCookie(
  response: Response,
  token: string,
  secret: string,
  expiresAt: number,
): void {
  response.cookie(
    SESSION_COOKIE_NAME,
    createSessionCookieValue(token, secret, expiresAt),
    {
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      path: '/',
      expires: new Date(expiresAt),
    },
  );
}

export function createSessionRouter(options: SessionRouterOptions = {}): Router {
  const router = Router();
  const authentication =
    options.optionalAuthentication ??
    createOptionalSessionAuthenticate(options);
  const issueToken = options.issueToken ?? issueUserToken;
  const updateProfile = options.updateProfile ?? updateUserProfile;

  router.post('/bootstrap', authentication, async (request, response) => {
    assertTrustedOrigin(request, options.webOrigin);
    const profile = userProfileSchema.parse(request.body);
    const secret = assertSessionSecret(options.secret);
    const expiresAt = (options.now?.() ?? Date.now()) + SESSION_TTL_MS;

    let token: string;
    let userId: number;
    if (request.userId !== undefined) {
      userId = authenticatedUserId(request);
      token = authenticatedToken(request);
      await updateProfile(userId, profile);
    } else {
      ({ token, userId } = await issueToken(profile));
    }

    response.set('Cache-Control', 'no-store');
    setSessionCookie(response, token, secret, expiresAt);
    return sendSuccess(response, { userId, expiresAt });
  });

  router.post('/logout', (request, response) => {
    assertTrustedOrigin(request, options.webOrigin);
    response.set('Cache-Control', 'no-store');
    response.clearCookie(SESSION_COOKIE_NAME, {
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      path: '/',
    });
    return sendSuccess(response, { loggedOut: true });
  });

  return router;
}
