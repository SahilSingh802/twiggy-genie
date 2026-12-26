import { randomBytes } from 'node:crypto';
import { db } from '../prisma/db.js';
import { hashToken } from '../security/tokens.js';

export interface UserProfile {
  diet?: string;
  allergens: string[];
  city: string;
  budget: number;
}

export async function issueUserToken(profile: UserProfile) {
  const token = randomBytes(32).toString('base64url');
  const user = await db.orm.public.User.create({
    tokenHash: hashToken(token),
    diet: profile.diet ?? null,
    allergens: profile.allergens,
    city: profile.city,
    budget: profile.budget,
  });
  return { token, userId: user.id };
}

export async function updateUserProfile(userId: number, profile: UserProfile) {
  await db.orm.public.User
    .where({ id: userId })
    .updateFirst({
      diet: profile.diet ?? null,
      allergens: profile.allergens,
      city: profile.city,
      budget: profile.budget,
    });
}
