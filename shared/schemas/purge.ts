import { z } from 'zod';

/** Permanent delete: the Admin must type the item's code to confirm. */
export const purgeSchema = z.object({ confirm: z.string().trim().min(1).max(200) });
export type PurgeInput = z.infer<typeof purgeSchema>;
