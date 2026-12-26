import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import test from 'node:test';
import express from 'express';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { ApiError } from '../domain/api-error.js';
import { errorHandler } from '../middleware/errors.js';
import { createAuthenticate } from '../middleware/auth.js';
import type { McpCommerceServices } from '../mcp/server.js';
import { createMcpRouter } from './mcp.js';

const expectedToolNames = [
  'search_restaurants',
  'get_menu',
  'add_to_cart',
  'view_cart',
  'preview_order',
  'place_order',
  'track_order',
  'cancel_order',
].sort();

function tokenHash(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

test('remote MCP authenticates and exposes exactly eight scoped commerce tools', async (context) => {
  const tokenA = randomBytes(24).toString('hex');
  const tokenB = randomBytes(24).toString('hex');
  const userByTokenHash = new Map([
    [tokenHash(tokenA), 71],
    [tokenHash(tokenB), 82],
  ]);
  const calls: Array<{ name: string; arguments: unknown[] }> = [];
  let placeOrderCalls = 0;
  const confirmationValues: boolean[] = [];

  const services: McpCommerceServices = {
    async listRestaurants(filters) {
      calls.push({ name: 'search_restaurants', arguments: [filters] });
      return { items: [], filters };
    },
    async getRestaurantMenu(restaurantId, filters) {
      calls.push({ name: 'get_menu', arguments: [restaurantId, filters] });
      return { restaurantId, dishes: [], filters };
    },
    async addCartItem(userId, restaurantId, dishId, quantity) {
      calls.push({
        name: 'add_to_cart',
        arguments: [userId, restaurantId, dishId, quantity],
      });
      if (dishId === 'D0002') {
        throw new ApiError(
          409,
          'ALLERGEN_RESTRICTED',
          'This dish contains an allergen declared in your profile.',
        );
      }
      return { ownerUserId: userId, restaurantId, dishId, quantity };
    },
    async getCart(userId) {
      calls.push({ name: 'view_cart', arguments: [userId] });
      return { ownerUserId: userId, items: [], subtotal: 0, total: 0 };
    },
    async previewOrder(userId) {
      calls.push({ name: 'preview_order', arguments: [userId] });
      return { ownerUserId: userId, total: 125 };
    },
    async placeOrder(userId, deliveryAddress, confirm) {
      placeOrderCalls += 1;
      confirmationValues.push(confirm);
      calls.push({
        name: 'place_order',
        arguments: [userId, deliveryAddress, confirm],
      });
      return { ownerUserId: userId, status: 'PLACED', deliveryAddress };
    },
    async getOrder(userId, orderId) {
      calls.push({ name: 'track_order', arguments: [userId, orderId] });
      if (userId !== 71) {
        throw new ApiError(404, 'ORDER_NOT_FOUND', 'Order not found.');
      }
      return { ownerUserId: userId, orderId, status: 'PLACED' };
    },
    async cancelOrder(userId, orderId) {
      calls.push({ name: 'cancel_order', arguments: [userId, orderId] });
      if (userId !== 71) {
        throw new ApiError(404, 'ORDER_NOT_FOUND', 'Order not found.');
      }
      return { ownerUserId: userId, orderId, status: 'CANCELLED' };
    },
  };

  const app = express();
  app.use(express.json());
  app.use(
    '/mcp',
    createMcpRouter({
      authenticate: createAuthenticate(
        async (hash) => userByTokenHash.get(hash) ?? null,
      ),
      services,
    }),
  );
  app.use(errorHandler);

  const httpServer = app.listen(0);
  await new Promise<void>((resolve, reject) => {
    httpServer.once('listening', resolve);
    httpServer.once('error', reject);
  });
  const address = httpServer.address();
  assert.ok(address && typeof address !== 'string');
  const endpoint = new URL(`http://127.0.0.1:${address.port}/mcp`);
  const clients: Client[] = [];

  async function connectClient(token: string): Promise<Client> {
    const client = new Client(
      { name: 'twiggy-genie-test-client', version: '1.0.0' },
      { capabilities: {} },
    );
    const transport = new StreamableHTTPClientTransport(endpoint, {
      requestInit: {
        headers: { authorization: `Bearer ${token}` },
      },
    });
    clients.push(client);
    await client.connect(transport);
    return client;
  }

  try {
    await context.test('missing and invalid bearer tokens are rejected', async () => {
      for (const method of ['POST', 'GET', 'DELETE']) {
        for (const authorization of [undefined, 'Bearer invalid-test-token']) {
          const headers = new Headers();
          if (method === 'POST') headers.set('content-type', 'application/json');
          if (authorization !== undefined) headers.set('authorization', authorization);
          const response = await fetch(endpoint, {
            method,
            headers,
            ...(method === 'POST' ? { body: '{}' } : {}),
          });
          const body = (await response.json()) as {
            error?: { code?: string };
          };
          assert.equal(response.status, 401);
          assert.equal(body.error?.code, 'UNAUTHORIZED');
        }
      }
    });

    const ownerClient = await connectClient(tokenA);
    const otherClient = await connectClient(tokenB);

    await context.test('server lists exactly the required tools', async () => {
      const result = await ownerClient.listTools();
      assert.deepEqual(
        result.tools.map(({ name }) => name).sort(),
        expectedToolNames,
      );
    });

    await context.test('all eight tools call the existing service layer with structured results', async () => {
      const cases: Array<{
        name: string;
        arguments: Record<string, unknown>;
        expectedOwner?: number;
      }> = [
        {
          name: 'search_restaurants',
          arguments: {
            query: 'dosa',
            city: 'Bengaluru',
            cuisine: 'Indian',
            minRating: 4,
            priceBand: 2,
            page: 1,
            pageSize: 10,
          },
        },
        {
          name: 'get_menu',
          arguments: {
            restaurantId: 'R001',
            vegetarian: true,
            excludeAllergens: ['peanut'],
            category: 'South Indian',
            maxSpiceLevel: 2,
          },
        },
        {
          name: 'add_to_cart',
          arguments: { restaurantId: 'R001', dishId: 'D0001', quantity: 2 },
          expectedOwner: 71,
        },
        { name: 'view_cart', arguments: {}, expectedOwner: 71 },
        { name: 'preview_order', arguments: {}, expectedOwner: 71 },
        {
          name: 'place_order',
          arguments: {
            confirm: true,
            deliveryAddress: '42 Main Street, Bengaluru',
          },
          expectedOwner: 71,
        },
        { name: 'track_order', arguments: { orderId: 701 }, expectedOwner: 71 },
        { name: 'cancel_order', arguments: { orderId: 701 }, expectedOwner: 71 },
      ];

      for (const tool of cases) {
        const result = await ownerClient.callTool({
          name: tool.name,
          arguments: tool.arguments,
        });
        assert.notEqual(result.isError, true, `${tool.name} returned an MCP error`);
        assert.ok(
          typeof result.structuredContent === 'object' &&
            result.structuredContent !== null,
        );
        assert.ok('result' in result.structuredContent);
        if (tool.expectedOwner !== undefined) {
          const data = result.structuredContent['result'];
          assert.ok(typeof data === 'object' && data !== null);
          assert.equal(
            (data as Record<string, unknown>)['ownerUserId'],
            tool.expectedOwner,
          );
        }
      }

      assert.deepEqual(
        calls.slice(0, 8).map(({ name }) => name).sort(),
        expectedToolNames,
      );
      assert.ok(
        calls.every(
          ({ name, arguments: values }) =>
            !['add_to_cart', 'view_cart', 'preview_order', 'place_order', 'track_order', 'cancel_order'].includes(name) ||
            values[0] === 71,
        ),
      );
      assert.deepEqual(confirmationValues, [true]);
    });

    await context.test('invalid arguments and spoofed user IDs never reach services', async () => {
      const callCount = calls.length;
      const invalidCalls: Array<{
        name: string;
        arguments: Record<string, unknown>;
      }> = [
        { name: 'search_restaurants', arguments: { minRating: 6 } },
        { name: 'get_menu', arguments: { restaurantId: 'invalid' } },
        {
          name: 'add_to_cart',
          arguments: { restaurantId: 'R001', dishId: 'D0001', quantity: 0 },
        },
        { name: 'view_cart', arguments: { userId: 82 } },
        { name: 'preview_order', arguments: { userId: 82 } },
        {
          name: 'place_order',
          arguments: {
            confirm: false,
            deliveryAddress: '42 Main Street, Bengaluru',
          },
        },
        {
          name: 'place_order',
          arguments: {
            confirm: true,
            deliveryAddress: '42 Main Street, Bengaluru',
            userId: 82,
          },
        },
        { name: 'track_order', arguments: { orderId: 0 } },
        { name: 'cancel_order', arguments: { orderId: 701, userId: 82 } },
      ];

      for (const tool of invalidCalls) {
        let result;
        try {
          result = await ownerClient.callTool({
            name: tool.name,
            arguments: tool.arguments,
          });
        } catch {
          continue;
        }
        assert.equal(result.isError, true, `${tool.name} accepted invalid arguments`);
      }
      assert.equal(calls.length, callCount);
      assert.equal(placeOrderCalls, 1);

      const blocked = await ownerClient.callTool({
        name: 'add_to_cart',
        arguments: { restaurantId: 'R001', dishId: 'D0002', quantity: 1 },
      });
      assert.equal(blocked.isError, true);
      assert.deepEqual(blocked.structuredContent, {
        error: {
          code: 'ALLERGEN_RESTRICTED',
          message: 'This dish contains an allergen declared in your profile.',
        },
      });
    });

    await context.test('unconfirmed and omitted order confirmation are rejected', async () => {
      for (const arguments_ of [
        { confirm: false, deliveryAddress: '42 Main Street, Bengaluru' },
        { deliveryAddress: '42 Main Street, Bengaluru' },
      ]) {
        let result;
        try {
          result = await ownerClient.callTool({
            name: 'place_order',
            arguments: arguments_,
          });
        } catch {
          continue;
        }
        assert.equal(result.isError, true);
      }
      assert.equal(placeOrderCalls, 1);
    });

    await context.test('tool identity is bound to bearer token and cross-user order access is denied', async () => {
      const ownerOrder = await ownerClient.callTool({
        name: 'track_order',
        arguments: { orderId: 702 },
      });
      assert.notEqual(ownerOrder.isError, true);

      const otherOrder = await otherClient.callTool({
        name: 'track_order',
        arguments: { orderId: 702 },
      });
      assert.equal(otherOrder.isError, true);
      assert.deepEqual(otherOrder.structuredContent, {
        error: { code: 'ORDER_NOT_FOUND', message: 'Order not found.' },
      });

      const otherCancel = await otherClient.callTool({
        name: 'cancel_order',
        arguments: { orderId: 702 },
      });
      assert.equal(otherCancel.isError, true);
      assert.deepEqual(otherCancel.structuredContent, {
        error: { code: 'ORDER_NOT_FOUND', message: 'Order not found.' },
      });
    });
  } finally {
    await Promise.all(clients.map((client) => client.close()));
    await new Promise<void>((resolve, reject) => {
      httpServer.close((error) => (error ? reject(error) : resolve()));
    });
  }
});
