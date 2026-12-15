import { z } from 'zod';

/** Random per-browser-tab id (kept in sessionStorage); it identifies a tab, not a person. */
export const clientIdSchema = z.string().trim().min(8).max(64).regex(/^[A-Za-z0-9_-]+$/);

export const activityStartSchema = z.object({ clientId: clientIdSchema });
export const activityHeartbeatSchema = z.object({ clientId: clientIdSchema, active: z.boolean() });
export const activityEndSchema = z.object({ clientId: clientIdSchema });

export const REMINDER_MIN_DAYS = 1;
export const REMINDER_MAX_DAYS = 365;
export const reminderSchema = z.object({
  enabled: z.boolean(),
  days: z.number().int().min(REMINDER_MIN_DAYS).max(REMINDER_MAX_DAYS),
});
export type ReminderInput = z.infer<typeof reminderSchema>;

export const activityQuerySchema = z.object({
  vendorId: z.uuid().optional(),
  masterWorkbookId: z.uuid().optional(),
});

/** Admin only: how long a workbook took to open (link pressed -> displayed). */
export const workbookLoadSchema = z.object({
  kind: z.enum(['master', 'vendor', 'compare']),
  id: z.uuid(),
  seconds: z.number().min(0).max(3600),
  /** Who was looking and whether the tints of changed cells were shown (for comparing load times). */
  view: z.enum(['admin', 'vendor']).optional(),
  tints: z.enum(['on', 'off']).optional(),
});
export type WorkbookLoadInput = z.infer<typeof workbookLoadSchema>;

/** A vendor user's own workbook load time (the workbook id is in the URL). */
export const ownLoadSchema = z.object({ seconds: z.number().min(0).max(3600), view: z.enum(['admin', 'vendor']).optional(), tints: z.enum(['on', 'off']).optional() });
