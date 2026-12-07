import { z } from 'zod';

/** One line of the packages sheet. */
export const packageImportRowSchema = z.object({
  row: z.number().int().min(1),
  code: z.string().max(100).default(''),
  name: z.string().max(300).default(''),
  description: z.string().max(2000).default(''),
});
export type PackageImportRow = z.infer<typeof packageImportRowSchema>;

export const MAX_PACKAGE_IMPORT_ROWS = 1000;
export const packageImportRequestSchema = z.object({
  dryRun: z.boolean().default(true),
  rows: z.array(packageImportRowSchema).min(1, 'The file has no package rows').max(MAX_PACKAGE_IMPORT_ROWS),
});
export type PackageImportRequest = z.infer<typeof packageImportRequestSchema>;

export interface PackageImportResult {
  dryRun: boolean;
  created: number;
  /** Codes already present in this department; left unchanged. */
  existing: number;
  issues: { row: number; message: string }[];
}
