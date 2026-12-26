import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import express from 'express';
import { test } from 'node:test';
import type { AgentTurn } from '../agent/conversation.js';
import { createSessionCookieValue, createBearerOrSessionAuthenticate, SESSION_COOKIE_NAME } from '../middleware/auth.js';
import { errorHandler } from '../middleware/errors.js';
import { createAgentRouter } from './agent.js';

const secret = 'agent-route-test-secret-with-at-least-32-bytes';
const trustedOrigin = 'https://twiggy.example';

function hashToken(token: string): string {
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

test('agent endpoint streams events using the verified token identity', async () => {
  const token = randomBytes(32).toString('base64url');
  let received: AgentTurn | undefined;
  const service = {
    async sendMessage(turn: AgentTurn) {
      received = turn;
      turn.emitActivity({ toolName: 'search_restaurants', state: 'started' });
      turn.emitText('Found a restaurant.');
      turn.emitActivity({
        toolName: 'search_restaurants',
        state: 'completed',
        result: '{"id":"R001"}',
      });
    },
  };
  const app = express();
  app.use(express.json());
  app.use(
    '/api/agent',
    createAgentRouter({
      authenticate: createBearerOrSessionAuthenticate({
        secret,
        findUserId: async (hash) => (hash === hashToken(token) ? 71 : null),
      }),
      webOrigin: trustedOrigin,
      service,
    }),
  );
  app.use(errorHandler);

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/agent/messages`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ message: 'Find a restaurant.' }),
    });
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type') ?? '', /text\/event-stream/);
    const body = await response.text();
    assert.match(body, /event: conversation/);
    assert.match(body, /event: activity/);
    assert.match(body, /event: text/);
    assert.match(body, /event: done/);
    assert.equal(body.includes(token), false);
    assert.equal(received?.userId, 71);
    assert.equal(received?.token, token);
  });
});

test('cookie-authenticated agent requests enforce trusted origin and reject spoofed identity fields', async () => {
  const token = randomBytes(32).toString('base64url');
  const cookie = createSessionCookieValue(token, secret, Date.now() + 60_000);
  let serviceCalls = 0;
  const app = express();
  app.use(express.json());
  app.use(
    '/api/agent',
    createAgentRouter({
      authenticate: createBearerOrSessionAuthenticate({
        secret,
        findUserId: async (hash) => (hash === hashToken(token) ? 82 : null),
      }),
      webOrigin: trustedOrigin,
      service: {
        async sendMessage() {
          serviceCalls += 1;
        },
      },
    }),
  );
  app.use(errorHandler);

  await withServer(app, async (baseUrl) => {
    const forbidden = await fetch(`${baseUrl}/api/agent/messages`, {
      method: 'POST',
      headers: {
        cookie: `${SESSION_COOKIE_NAME}=${cookie}`,
        origin: 'https://attacker.example',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ message: 'Search restaurants.' }),
    });
    assert.equal(forbidden.status, 403);
    assert.equal(serviceCalls, 0);

    const spoofedIdentity = await fetch(`${baseUrl}/api/agent/messages`, {
      method: 'POST',
      headers: {
        cookie: `${SESSION_COOKIE_NAME}=${cookie}`,
        origin: trustedOrigin,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ message: 'Search restaurants.', userId: 71 }),
    });
    assert.equal(spoofedIdentity.status, 400);
    assert.equal(serviceCalls, 0);
  });
});
