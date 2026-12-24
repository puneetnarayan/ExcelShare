import { z } from 'zod';

/** Admin decision on a submitted vendor workbook. "reopen" = request changes (also used to reopen an accepted workbook). */
export const reviewSchema = z
  .object({
    action: z.enum(['approve', 'reopen']),
    comment: z.string().trim().max(2000).optional(),
  })
  .refine((v) => v.action === 'approve' || (v.comment ?? '').length >= 3, { path: ['comment'], message: 'Tell the vendor what to change (at least 3 characters)' });
export type ReviewInput = z.infer<typeof reviewSchema>;

export interface SubmissionHistoryItem {
  round: number;
  status: string;
  submittedAt: string;
  submittedBy: string | null;
  reviewedAt: string | null;
  reviewComment: string | null;
  reopenedAt: string | null;
  reopenReason: string | null;
}
export interface AdminVendorWorkbookDetail {
  id: string;
  code: string;
  name: string;
  fileName: string;
  status: string;
  vendorId: string;
  vendorCode: string;
  vendorName: string;
  masterWorkbookId: string;
  masterWorkbookName: string;
  packageCode: string;
  packageName: string;
  /** The department the package belongs to (used in the downloaded file's name). */
  departmentName?: string;
  canEdit: true;
  sheets: { id: string; name: string; position: number; extra?: boolean; pictures?: boolean }[];
  submissions: SubmissionHistoryItem[];
  review: null;
}
