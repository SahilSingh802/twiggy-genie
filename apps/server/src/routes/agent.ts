import { randomUUID } from 'node:crypto';
import { Router, type RequestHandler, type Response } from 'express';
import { z } from 'zod';
import { AgentConversationService } from '../agent/conversation.js';
import { ApiError } from '../domain/api-error.js';
import { assertTrustedOrigin } from '../middleware/csrf.js';
import { authenticatedToken, authenticatedUserId, createBearerOrSessionAuthenticate } from '../middleware/auth.js';

const messageSchema = z.strictObject({
  conversationId: z.string().uuid().optional(),
  message: z.string().trim().min(1).max(4_000),
});

export interface AgentRouterOptions {
  authenticate?: RequestHandler;
  webOrigin?: string;
  service?: Pick<AgentConversationService, 'sendMessage'>;
}

function sendEvent(response: Response, event: string, data: unknown): void {
  if (response.destroyed || response.writableEnded) return;
  response.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

export function createAgentRouter(options: AgentRouterOptions = {}): Router {
  const router = Router();
  const authentication =
    options.authenticate ?? createBearerOrSessionAuthenticate();
  const service = options.service ?? new AgentConversationService();

  router.post('/messages', authentication, async (request, response) => {
    if (request.authMethod === 'cookie') {
      assertTrustedOrigin(request, options.webOrigin);
    }
    const input = messageSchema.parse(request.body);
    const conversationId = input.conversationId ?? randomUUID();
    const abortController = new AbortController();
    request.once('aborted', () => {
      console.error('AGENT DIAGNOSTIC: request aborted by client');
      abortController.abort();
    });

    response.once('close', () => {
      console.error('AGENT DIAGNOSTIC: response closed', {
        writableEnded: response.writableEnded,
        destroyed: response.destroyed,
      });

      if (!response.writableEnded) abortController.abort();
    });

    response.status(200);
    response.set({
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    response.flushHeaders();
    sendEvent(response, 'conversation', { conversationId });

    try {
      await service.sendMessage({
        userId: authenticatedUserId(request),
        token: authenticatedToken(request),
        conversationId,
        message: input.message,
        signal: abortController.signal,
        emitText: (text) => sendEvent(response, 'text', { text }),
        emitActivity: (activity) => sendEvent(response, 'activity', activity),
      });
      sendEvent(response, 'done', { conversationId });
    } catch (error) {
      const diagnostic =
        error instanceof Error
          ? {
            name: error.name,
            message: error.message.slice(0, 1000),
            status:
              typeof error === 'object' && error !== null && 'status' in error
                ? error.status
                : undefined,
          }
          : { name: 'UnknownError' };

      console.error('Agent request failed:', diagnostic);
      const message =
        error instanceof ApiError
          ? error.message
          : 'The assistant could not complete this request. Please try again.';
      sendEvent(response, 'error', { message });
    }
    response.end();
  });

  return router;
}
