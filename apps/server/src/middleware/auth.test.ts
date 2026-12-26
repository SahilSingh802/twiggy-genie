import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import express from 'express';
import { test } from 'node:test';
import {
  createAuthenticate,
  createBearerOrSessionAuthenticate,
  createSessionAuthenticate,
  createSessionCookieValue,
  SESSION_COOKIE_NAME,
} from './auth.js';
import { errorHandler } from './errors.js';

const secret = 'test-session-secret-that-is-at-least-32-bytes';

function tokenHash(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

async function withServer(
  app: express.Express,
  run: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const server = createServer(app);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Test server did not bind.');
  try {
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
}

function authApp(
  middleware: express.RequestHandler,
): express.Express {
  const app = express();
  app.get('/private', middleware, (request, response) =>
    response.json({ userId: request.userId, authMethod: request.authMethod }),
  );
  app.use(errorHandler);
  return app;
}

test('cookie authentication verifies the signed token through the existing token hash lookup', async () => {
  const token = randomBytes(32).toString('base64url');
  const now = Date.now();
  const middleware = createSessionAuthenticate({
    secret,
    now: () => now,
    findUserId: async (hash) => (hash === tokenHash(token) ? 71 : null),
  });
  const cookie = createSessionCookieValue(token, secret, now + 60_000);

  await withServer(authApp(middleware), async (baseUrl) => {
    const response = await fetch(`${baseUrl}/private`, {
      headers: { cookie: `${SESSION_COOKIE_NAME}=${cookie}` },
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { userId: 71, authMethod: 'cookie' });
  });
});

test('cookie authentication rejects invalid, unknown, and expired session tokens', async () => {
  const now = Date.now();
  const validToken = randomBytes(32).toString('base64url');
  const unknownToken = randomBytes(32).toString('base64url');
  const middleware = createSessionAuthenticate({
    secret,
    now: () => now,
    findUserId: async (hash) => (hash === tokenHash(validToken) ? 71 : null),
  });
  const app = authApp(middleware);

  await withServer(app, async (baseUrl) => {
    const invalidCookie = `${unknownToken}.${now + 60_000}.invalid`;
    const unknownUserCookie = createSessionCookieValue(
      unknownToken,
      secret,
      now + 60_000,
    );
    const expiredCookie = createSessionCookieValue(validToken, secret, now - 1);
    for (const cookie of [invalidCookie, unknownUserCookie, expiredCookie]) {
      const response = await fetch(`${baseUrl}/private`, {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${cookie}` },
      });
      assert.equal(response.status, 401);
    }
  });
});

test('existing bearer authentication remains available', async () => {
  const token = randomBytes(32).toString('base64url');
  const middleware = createAuthenticate(async (hash) =>
    hash === tokenHash(token) ? 82 : null,
  );

  await withServer(authApp(middleware), async (baseUrl) => {
    const response = await fetch(`${baseUrl}/private`, {
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { userId: 82, authMethod: 'bearer' });
  });
});

test('agent authentication accepts the HttpOnly session or the existing bearer contract', async () => {
  const token = randomBytes(32).toString('base64url');
  const middleware = createBearerOrSessionAuthenticate({
    secret,
    now: () => Date.now(),
    findUserId: async (hash) => (hash === tokenHash(token) ? 91 : null),
  });
  const app = authApp(middleware);
  const cookie = createSessionCookieValue(token, secret, Date.now() + 60_000);

  await withServer(app, async (baseUrl) => {
    const cookieResponse = await fetch(`${baseUrl}/private`, {
      headers: { cookie: `${SESSION_COOKIE_NAME}=${cookie}` },
    });
    assert.equal(cookieResponse.status, 200);
    assert.deepEqual(await cookieResponse.json(), { userId: 91, authMethod: 'cookie' });

    const bearerResponse = await fetch(`${baseUrl}/private`, {
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(bearerResponse.status, 200);
    assert.deepEqual(await bearerResponse.json(), { userId: 91, authMethod: 'bearer' });

    const missingResponse = await fetch(`${baseUrl}/private`);
    assert.equal(missingResponse.status, 401);
  });
});
