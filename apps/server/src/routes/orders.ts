import { Router } from 'express';
import { z } from 'zod';
import { sendSuccess } from '../http/response.js';
import { authenticatedUserId } from '../middleware/auth.js';
import { cancelOrder, getOrder, placeOrder, previewOrder } from '../services/orders.js';
import { confirmationSchema } from '../validation/orders.js';

const orderIdSchema = z.coerce.number().int().positive();

export const orderRouter = Router();

orderRouter.post('/preview', async (request, response) => {
  return sendSuccess(response, await previewOrder(authenticatedUserId(request)));
});

orderRouter.post('/', async (request, response) => {
  const body = confirmationSchema.parse(request.body);
  return sendSuccess(
    response,
    await placeOrder(
      authenticatedUserId(request),
      body.deliveryAddress,
      body.confirm,
    ),
    201,
  );
});

orderRouter.get('/:id', async (request, response) => {
  const orderId = orderIdSchema.parse(request.params.id);
  return sendSuccess(response, await getOrder(authenticatedUserId(request), orderId));
});

orderRouter.post('/:id/cancel', async (request, response) => {
  const orderId = orderIdSchema.parse(request.params.id);
  return sendSuccess(response, await cancelOrder(authenticatedUserId(request), orderId));
});
