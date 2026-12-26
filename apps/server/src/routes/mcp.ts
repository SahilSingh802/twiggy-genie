import { Router, type RequestHandler } from 'express';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { authenticatedUserId, authenticate } from '../middleware/auth.js';
import {
  createMcpServer,
  type McpCommerceServices,
} from '../mcp/server.js';

export interface McpRouterOptions {
  authenticate?: RequestHandler;
  services?: McpCommerceServices;
}

export function createMcpRouter(options: McpRouterOptions = {}): Router {
  const router = Router();
  const authentication = options.authenticate ?? authenticate;

  router.all('/', authentication, async (request, response, next) => {
    const server = createMcpServer(authenticatedUserId(request), options.services);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    });
    let closing = false;
    const closeServer = () => {
      if (closing) return;
      closing = true;
      void server.close().catch((error: unknown) => {
        console.error(
          'MCP server shutdown failed:',
          error instanceof Error ? error.name : 'UnknownError',
        );
      });
    };

    response.once('close', closeServer);
    try {
      await server.connect(transport);
      await transport.handleRequest(request, response, request.body);
    } catch (error) {
      closeServer();
      next(error);
    }
  });

  return router;
}
