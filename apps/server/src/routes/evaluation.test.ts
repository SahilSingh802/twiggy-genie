import assert from 'node:assert/strict';
import express from 'express';
import { test } from 'node:test';
import { errorHandler } from '../middleware/errors.js';
import { createEvaluationRouter } from './evaluation.js';

test('evaluation token endpoint uses the existing profile contract and returns the bearer token', async () => {
  let receivedProfile: unknown;
  const app = express();
  app.use(express.json());
  app.use(
    '/api/eval',
    createEvaluationRouter({
      issueToken: async (profile) => {
        receivedProfile = profile;
        return { token: 'evaluation-token', userId: 71 };
      },
    }),
  );
  app.use(errorHandler);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');

  try {
    const response = await fetch(`http://127.0.0.1:${address.port}/api/eval/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        diet: 'vegetarian',
        allergens: ['peanuts'],
        city: 'Chandigarh',
        budget: 500,
      }),
    });
    assert.equal(response.status, 201);
    assert.deepEqual(await response.json(), {
      data: { token: 'evaluation-token' },
      error: null,
    });
    assert.deepEqual(receivedProfile, {
      diet: 'vegetarian',
      allergens: ['peanuts'],
      city: 'Chandigarh',
      budget: 500,
    });
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});
