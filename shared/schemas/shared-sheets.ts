import { z } from 'zod';

/*
 * Flow: an Excel file dropped on a package. Kept apart from master-workbook.ts, which belongs to the code that builds worksheet
 * documents: a change there makes every browser load its worksheets again.
 */

const pairs = (max: number) => z.array(z.tuple([z.uuid(), z.uuid()])).max(max);

/** A new worksheet made next to an existing one whose rows had changed: [old id, new id] of the rows and columns that are in both. */
export const copyCommentsSchema = z.object({ fromSheetId: z.uuid(), toSheetId: z.uuid(), rows: pairs(5000), columns: pairs(200) });
export type CopyComments = z.infer<typeof copyCommentsSchema>;

export const dropSheetsSchema = z
  .object({
    /** New worksheets (made and filled before), now given to every vendor. */
    sheetIds: z.array(z.uuid()).max(100),
    /** Existing worksheets whose content was replaced: the vendors have them already. */
    replacedIds: z.array(z.uuid()).max(100).optional(),
    copies: z.array(copyCommentsSchema).max(100).optional(),
  })
  .refine((v) => v.sheetIds.length + (v.replacedIds?.length ?? 0) > 0, 'Name at least one worksheet')
  .refine((v) => (v.copies ?? []).every((c) => v.sheetIds.includes(c.toSheetId)), 'Comments are copied to new worksheets only');
export type DropSheetsInput = z.infer<typeof dropSheetsSchema>;

export interface CopiedComments {
  sheetId: string;
  /** Comments and answers copied, for all vendors together. */
  copied: number;
  /** Left in the old worksheet: the new one has no such comment column. */
  notCopied: number;
}
