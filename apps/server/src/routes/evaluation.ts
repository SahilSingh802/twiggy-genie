import { Router } from 'express';
import { z } from 'zod';
import { sendSuccess } from '../http/response.js';
import { issueUserToken, type UserProfile } from '../services/identity.js';

export const userProfileSchema = z.strictObject({
  diet: z.string().trim().min(1).max(100).optional(),
  allergens: z.array(z.string().trim().min(1).max(80)).max(50),
  city: z.string().trim().min(1).max(100),
  budget: z.number().finite().min(0).max(1_000_000),
});

export interface EvaluationRouterOptions {
  issueToken?: (profile: UserProfile) => Promise<{ token: string; userId: number }>;
}

export function createEvaluationRouter(
  options: EvaluationRouterOptions = {},
): Router {
  const router = Router();
  const issueToken = options.issueToken ?? issueUserToken;
  router.post('/token', async (request, response) => {
    const profile = userProfileSchema.parse(request.body);
    const { token } = await issueToken(profile);
    response.set('Cache-Control', 'no-store');
    return sendSuccess(response, { token }, 201);
  });
  return router;
}

export const evaluationRouter = createEvaluationRouter();
