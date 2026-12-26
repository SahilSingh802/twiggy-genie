import { Router } from 'express';
import { z } from 'zod';
import { authenticatedUserId } from '../middleware/auth.js';
import { sendSuccess } from '../http/response.js';
import {
  addCartItem,
  getCart,
  removeCartItem,
  updateCartItem,
} from '../services/cart.js';

const restaurantIdSchema = z.string().regex(/^R\d{3}$/);
const dishIdSchema = z.string().regex(/^D\d{4}$/);
const cartItemIdSchema = z.coerce.number().int().positive();

const addItemSchema = z.strictObject({
  restaurantId: restaurantIdSchema,
  dishId: dishIdSchema,
  quantity: z.number().int().min(1).max(99).default(1),
});

const updateItemSchema = z.strictObject({
  quantity: z.number().int().min(1).max(99),
});

export const cartRouter = Router();

cartRouter.post('/items', async (request, response) => {
  const body = addItemSchema.parse(request.body);
  return sendSuccess(
    response,
    await addCartItem(authenticatedUserId(request), body.restaurantId, body.dishId, body.quantity),
    201,
  );
});

cartRouter.get('/', async (request, response) => {
  return sendSuccess(response, await getCart(authenticatedUserId(request)));
});

cartRouter.patch('/items/:id', async (request, response) => {
  const itemId = cartItemIdSchema.parse(request.params.id);
  const body = updateItemSchema.parse(request.body);
  return sendSuccess(
    response,
    await updateCartItem(authenticatedUserId(request), itemId, body.quantity),
  );
});

cartRouter.delete('/items/:id', async (request, response) => {
  const itemId = cartItemIdSchema.parse(request.params.id);
  return sendSuccess(response, await removeCartItem(authenticatedUserId(request), itemId));
});
