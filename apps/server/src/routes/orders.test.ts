import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import express from 'express';
import test from 'node:test';
import { errorHandler } from '../middleware/errors.js';
import { orderRouter } from './orders.js';

test('REST order placement rejects missing or false confirmation before service execution', async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/orders', (request, _response, next) => {
    request.userId = 71;
    next();
  }, orderRouter);
  app.use(errorHandler);

  const server = createServer(app);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');

  try {
    for (const body of [
      { confirm: false, deliveryAddress: '42 Main Street, Chandigarh' },
      { deliveryAddress: '42 Main Street, Chandigarh' },
    ]) {
      const httpResponse: globalThis.Response = await fetch(
        `http://127.0.0.1:${address.port}/api/orders`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        },
      );
      assert.equal(httpResponse.status, 400);
      const result = (await httpResponse.json()) as {
        error?: { code?: string };
      };
      assert.equal(result.error?.code, 'VALIDATION_ERROR');
    }
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});
