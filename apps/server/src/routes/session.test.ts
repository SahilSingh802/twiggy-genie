import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import express from 'express';
import { test } from 'node:test';
import { errorHandler } from '../middleware/errors.js';
import {
  createOptionalSessionAuthenticate,
  SESSION_COOKIE_NAME,
} from '../middleware/auth.js';
import { createSessionRouter } from './session.js';

const sessionSecret = 'session-test-secret-with-at-least-thirty-two-bytes';
const origin = 'https://twiggy.example';
const token = 't'.repeat(43);
const tokenHash = createHash('sha256').update(token).digest('hex');
const now = 1_800_000_000_000;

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

test('bootstrap sets a secure HttpOnly cookie, reuses its user, and does not return the token', async () => {
  let issueCount = 0;
  let updatedUserId: number | undefined;
  const knownTokens = new Map([[tokenHash, 17]]);
  const app = express();
  app.use(express.json());
  app.use(
    '/api/session',
    createSessionRouter({
      secret: sessionSecret,
      webOrigin: origin,
      now: () => now,
      findUserId: async (hash) => knownTokens.get(hash) ?? null,
      optionalAuthentication: createOptionalSessionAuthenticate({
        secret: sessionSecret,
        now: () => now,
        findUserId: async (hash) => knownTokens.get(hash) ?? null,
      }),
      issueToken: async () => {
        issueCount += 1;
        knownTokens.set(tokenHash, 17);
        return { token, userId: 17 };
      },
      updateProfile: async (userId) => {
        updatedUserId = userId;
      },
    }),
  );
  app.use(errorHandler);

  await withServer(app, async (baseUrl) => {
    const firstResponse = await fetch(`${baseUrl}/api/session/bootstrap`, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({
        city: 'Chandigarh',
        diet: 'vegetarian',
        allergens: ['peanuts'],
        budget: 500,
      }),
    });
    assert.equal(firstResponse.status, 200);
    const firstBody = await firstResponse.text();
    assert.equal(firstBody.includes(token), false);
    const setCookie = firstResponse.headers.get('set-cookie');
    assert.ok(setCookie);
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /Secure/i);
    assert.match(setCookie, /SameSite=Lax/i);
    assert.match(setCookie, /Path=\//i);
    assert.match(setCookie, /Expires=/i);

    const cookieValue = setCookie.split(';', 1)[0]!;
    const secondResponse = await fetch(`${baseUrl}/api/session/bootstrap`, {
      method: 'POST',
      headers: {
        origin,
        'content-type': 'application/json',
        cookie: cookieValue,
      },
      body: JSON.stringify({
        city: 'Chandigarh',
        diet: 'vegetarian',
        allergens: [],
        budget: 600,
      }),
    });
    assert.equal(secondResponse.status, 200);
    assert.equal(issueCount, 1);
    assert.equal(updatedUserId, 17);
  });
});

test('bootstrap rejects a foreign origin and logout clears the session cookie', async () => {
  const app = express();
  app.use(express.json());
  app.use(
    '/api/session',
    createSessionRouter({
      secret: sessionSecret,
      webOrigin: origin,
      now: () => now,
      issueToken: async () => ({ token, userId: 17 }),
    }),
  );
  app.use(errorHandler);

  await withServer(app, async (baseUrl) => {
    const forbidden = await fetch(`${baseUrl}/api/session/bootstrap`, {
      method: 'POST',
      headers: { origin: 'https://attacker.example', 'content-type': 'application/json' },
      body: JSON.stringify({
        city: 'Chandigarh',
        allergens: [],
        budget: 500,
      }),
    });
    assert.equal(forbidden.status, 403);

    const logout = await fetch(`${baseUrl}/api/session/logout`, {
      method: 'POST',
      headers: { origin },
    });
    assert.equal(logout.status, 200);
    assert.match(logout.headers.get('set-cookie') ?? '', new RegExp(`^${SESSION_COOKIE_NAME}=`));
    assert.match(logout.headers.get('set-cookie') ?? '', /Expires=/i);
  });
});
