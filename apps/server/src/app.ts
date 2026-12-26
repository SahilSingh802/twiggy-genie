import cors from 'cors';
import express from 'express';
import { errorHandler } from './middleware/errors.js';
import { authenticate } from './middleware/auth.js';
import { cartRouter } from './routes/cart.js';
import { orderRouter } from './routes/orders.js';
import { restaurantRouter } from './routes/restaurants.js';
import { createMcpRouter } from './routes/mcp.js';
import { createAgentRouter } from './routes/agent.js';
import { evaluationRouter } from './routes/evaluation.js';
import { createSessionRouter } from './routes/session.js';
import { sendError, sendSuccess } from './http/response.js';

export const app = express();

app.use(cors());
app.use(express.json({ limit: '1mb' }));

app.get('/health', (_request, response) =>
  sendSuccess(response, { status: 'ok' }),
);
app.use('/mcp', createMcpRouter());
app.use('/api/restaurants', restaurantRouter);
app.use('/api/cart', authenticate, cartRouter);
app.use('/api/orders', authenticate, orderRouter);
app.use('/api/eval', evaluationRouter);
app.use('/api/session', createSessionRouter());
app.use('/api/agent', createAgentRouter());
app.use('/api', (_request, response) =>
  sendError(response, 404, 'NOT_FOUND', 'API endpoint not found.'),
);
app.use(errorHandler);
