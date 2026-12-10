import { z } from 'zod';

/** A user as other users see them: never their email. */
export const userProfileSchema = z.object({
  userId: z.string(),
  /** What they chose to be shown as on what they share; null when they haven't. */
  displayName: z.string().nullable(),
});
export type UserProfile = z.infer<typeof userProfileSchema>;
