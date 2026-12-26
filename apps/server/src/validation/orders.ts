import { z } from 'zod';

export const confirmationSchema = z.strictObject({
  confirm: z.literal(true),
  deliveryAddress: z.string().trim().min(5).max(500),
});
