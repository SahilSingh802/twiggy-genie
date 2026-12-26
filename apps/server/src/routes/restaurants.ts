import { Router } from 'express';
import { z } from 'zod';
import { sendSuccess } from '../http/response.js';
import {
  getRestaurant,
  getRestaurantMenu,
  listRestaurants,
} from '../services/restaurants.js';

const restaurantIdSchema = z.string().regex(/^R\d{3}$/);

const listQuerySchema = z.strictObject({
  search: z.string().trim().min(1).max(120).optional(),
  city: z.string().trim().min(1).max(100).optional(),
  cuisine: z.string().trim().min(1).max(100).optional(),
  minRating: z.coerce.number().finite().min(0).max(5).optional(),
  priceBand: z.coerce.number().int().min(1).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

const menuQuerySchema = z.strictObject({
  vegetarian: z.enum(['true', 'false']).transform((value) => value === 'true').optional(),
  excludeAllergens: z
    .string()
    .max(300)
    .optional()
    .transform((value) =>
      value === undefined
        ? []
        : value
            .split(',')
            .map((allergen) => allergen.trim())
            .filter(Boolean),
    ),
  category: z.string().trim().min(1).max(100).optional(),
  maxSpiceLevel: z.coerce.number().int().min(0).max(5).optional(),
});

export const restaurantRouter = Router();

restaurantRouter.get('/', async (request, response) => {
  const filters = listQuerySchema.parse(request.query);
  return sendSuccess(response, await listRestaurants(filters));
});

restaurantRouter.get('/:id/menu', async (request, response) => {
  const id = restaurantIdSchema.parse(request.params.id);
  const filters = menuQuerySchema.parse(request.query);
  return sendSuccess(response, await getRestaurantMenu(id, filters));
});

restaurantRouter.get('/:id', async (request, response) => {
  const id = restaurantIdSchema.parse(request.params.id);
  return sendSuccess(response, await getRestaurant(id));
});
