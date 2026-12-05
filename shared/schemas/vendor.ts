import { z } from 'zod';
import { VENDOR_STATUSES } from '../constants.js';
import { emailSchema } from './auth.js';

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === '' ? undefined : v))
    .optional();

export const createVendorSchema = z.object({
  /** Short stable code used in workbook names, e.g. ABB -> BHQ_PLC_ABB. */
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9_]{2,32}$/, 'Use 2-32 characters: A-Z, 0-9 and underscore'),
  name: z.string().trim().min(2).max(200),
  legalName: optionalText(300),
  contactEmail: emailSchema.optional(),
  phone: optionalText(50),
  notes: optionalText(2000),
});
export type CreateVendorInput = z.infer<typeof createVendorSchema>;

export const vendorSummarySchema = z.object({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  status: z.enum(VENDOR_STATUSES),
  contactEmail: z.string().nullable(),
  createdAt: z.string(),
});
export type VendorSummary = z.infer<typeof vendorSummarySchema>;
