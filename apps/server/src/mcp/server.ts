import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { ZodError, z } from 'zod/v4';
import { ApiError } from '../domain/api-error.js';
import type { MenuFilters, RestaurantFilters } from '../domain/commerce.js';
import { addCartItem, getCart } from '../services/cart.js';
import {
  cancelOrder,
  getOrder,
  placeOrder,
  previewOrder,
} from '../services/orders.js';
import {
  getRestaurantMenu,
  listRestaurants,
} from '../services/restaurants.js';
import { confirmationSchema } from '../validation/orders.js';

export interface McpCommerceServices {
  listRestaurants(filters: RestaurantFilters): Promise<unknown>;
  getRestaurantMenu(id: string, filters: MenuFilters): Promise<unknown>;
  addCartItem(
    userId: number,
    restaurantId: string,
    dishId: string,
    quantity: number,
  ): Promise<unknown>;
  getCart(userId: number): Promise<unknown>;
  previewOrder(userId: number): Promise<unknown>;
  placeOrder(
    userId: number,
    deliveryAddress: string,
    confirm: boolean,
  ): Promise<unknown>;
  getOrder(userId: number, orderId: number): Promise<unknown>;
  cancelOrder(userId: number, orderId: number): Promise<unknown>;
}

const commerceServices = {
  listRestaurants,
  getRestaurantMenu,
  addCartItem,
  getCart,
  previewOrder,
  placeOrder,
  getOrder,
  cancelOrder,
} satisfies McpCommerceServices;

const searchRestaurantsSchema = z.strictObject({
  query: z.string().trim().min(1).max(120).optional(),
  city: z.string().trim().min(1).max(100).optional(),
  cuisine: z.string().trim().min(1).max(100).optional(),
  minRating: z.number().finite().min(0).max(5).optional(),
  priceBand: z.number().int().min(1).optional(),
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(100).default(20),
});

const getMenuSchema = z.strictObject({
  restaurantId: z.string().regex(/^R\d{3}$/),
  vegetarian: z.boolean().optional(),
  excludeAllergens: z.array(z.string().trim().min(1).max(80)).max(50).default([]),
  category: z.string().trim().min(1).max(100).optional(),
  maxSpiceLevel: z.number().int().min(0).max(5).optional(),
});

const addToCartSchema = z.strictObject({
  restaurantId: z.string().regex(/^R\d{3}$/),
  dishId: z.string().regex(/^D\d{4}$/),
  quantity: z.number().int().min(1).max(99).default(1),
});

const noArgumentsSchema = z.strictObject({});

const orderIdSchema = z.strictObject({
  orderId: z.number().int().positive(),
});

function successfulResult(value: unknown): CallToolResult {
  return {
    content: [{ type: 'text', text: JSON.stringify(value) ?? 'null' }],
    structuredContent: { result: value },
  };
}

function failedResult(error: unknown): CallToolResult {
  if (error instanceof ApiError) {
    return {
      isError: true,
      content: [{ type: 'text', text: error.message }],
      structuredContent: { error: { code: error.code, message: error.message } },
    };
  }

  if (error instanceof ZodError) {
    const message = error.issues[0]?.message ?? 'Tool arguments are invalid.';
    return {
      isError: true,
      content: [{ type: 'text', text: message }],
      structuredContent: {
        error: { code: 'VALIDATION_ERROR', message },
      },
    };
  }

  console.error(
    'MCP tool failed:',
    error instanceof Error ? error.name : 'UnknownError',
  );
  return {
    isError: true,
    content: [{ type: 'text', text: 'An unexpected error occurred.' }],
    structuredContent: {
      error: {
        code: 'INTERNAL_ERROR',
        message: 'An unexpected error occurred.',
      },
    },
  };
}

async function executeTool(operation: () => Promise<unknown>): Promise<CallToolResult> {
  try {
    return successfulResult(await operation());
  } catch (error) {
    return failedResult(error);
  }
}

export function createMcpServer(
  userId: number,
  services: McpCommerceServices = commerceServices,
): McpServer {
  const server = new McpServer(
    { name: 'twiggy-genie', version: '1.0.0' },
    { capabilities: { tools: {} } },
  );

  server.registerTool(
    'search_restaurants',
    {
      title: 'Search restaurants',
      description: 'Search restaurants by name, city, cuisine, rating, and price band.',
      inputSchema: searchRestaurantsSchema,
    },
    async (args) =>
      executeTool(() =>
        services.listRestaurants({
          search: args.query,
          city: args.city,
          cuisine: args.cuisine,
          minRating: args.minRating,
          priceBand: args.priceBand,
          page: args.page,
          pageSize: args.pageSize,
        }),
      ),
  );

  server.registerTool(
    'get_menu',
    {
      title: 'Get restaurant menu',
      description: 'Get available dishes and filter by dietary, allergen, category, or spice preferences.',
      inputSchema: getMenuSchema,
    },
    async ({ restaurantId, ...filters }) =>
      executeTool(() => services.getRestaurantMenu(restaurantId, filters)),
  );

  server.registerTool(
    'add_to_cart',
    {
      title: 'Add to cart',
      description: 'Add a dish to the authenticated user’s restaurant cart.',
      inputSchema: addToCartSchema,
    },
    async ({ restaurantId, dishId, quantity }) =>
      executeTool(() =>
        services.addCartItem(userId, restaurantId, dishId, quantity),
      ),
  );

  server.registerTool(
    'view_cart',
    {
      title: 'View cart',
      description: 'Return the authenticated user’s cart, items, quantities, and totals.',
      inputSchema: noArgumentsSchema,
    },
    async () => executeTool(() => services.getCart(userId)),
  );

  server.registerTool(
    'preview_order',
    {
      title: 'Preview order',
      description: 'Calculate the authenticated user’s current order total without placing it.',
      inputSchema: noArgumentsSchema,
    },
    async () => executeTool(() => services.previewOrder(userId)),
  );

  server.registerTool(
    'place_order',
    {
      title: 'Place order',
      description: 'Place the authenticated user’s order only after explicit confirmation.',
      inputSchema: confirmationSchema,
    },
    async ({ confirm, deliveryAddress }) =>
      executeTool(() =>
        services.placeOrder(userId, deliveryAddress, confirm),
      ),
  );

  server.registerTool(
    'track_order',
    {
      title: 'Track order',
      description: 'Retrieve an order only if it belongs to the authenticated user.',
      inputSchema: orderIdSchema,
    },
    async ({ orderId }) =>
      executeTool(() => services.getOrder(userId, orderId)),
  );

  server.registerTool(
    'cancel_order',
    {
      title: 'Cancel order',
      description: 'Cancel an eligible order belonging to the authenticated user.',
      inputSchema: orderIdSchema,
    },
    async ({ orderId }) =>
      executeTool(() => services.cancelOrder(userId, orderId)),
  );

  return server;
}
