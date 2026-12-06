import { useState, type FormEvent } from 'react';
import type { AdminCategory } from '@shared/schemas/admin';
import { Button } from '@/components/ui/Button';
import { Field } from '@/components/ui/Field';
import { errorMessage } from '@/lib/use-load';
import { ErrorNote, SelectField, TextAreaField } from '../ui';

export interface WorkbookFormValues {
  name: string;
  code?: string;
  description: string;
  categoryId: string;
}

/** Name, description and category of a master workbook (used to create and to edit). */
export function WorkbookForm({
  initial,
  categories,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  initial: WorkbookFormValues;
  categories: AdminCategory[];
  submitLabel: string;
  onSubmit: (v: WorkbookFormValues) => Promise<void>;
  onCancel: () => void;
}) {
  const [v, setV] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Archived categories cannot receive workbooks, but the current one must stay visible when editing.
  const options = categories.filter((c) => c.status === 'ACTIVE' || c.id === initial.categoryId);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (v.name.trim().length < 2) return setError('Enter a workbook name (at least 2 characters).');
    if (!v.categoryId) return setError('Choose a category.');
    setBusy(true);
    try {
      await onSubmit({ ...v, name: v.name.trim(), description: v.description.trim() });
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-navy-900/40 p-4" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && onCancel()}>
      <form onSubmit={submit} role="dialog" aria-modal="true" aria-label={submitLabel} className="w-full max-w-lg space-y-2.5 rounded-lg bg-white p-3 shadow-xl">
        <h2 className="text-base font-semibold text-navy-900">{submitLabel}</h2>
        <ErrorNote message={error} />
        {initial.code !== undefined && <Field label="Workbook code" hint="A label only: linked vendor workbooks keep working if you change it" value={v.code ?? ''} onChange={(e) => setV({ ...v, code: e.target.value.toUpperCase() })} maxLength={60} />}
        <Field label="Workbook name" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} maxLength={200} autoFocus placeholder="e.g. PLC Master Specification" />
        <TextAreaField label="Description (optional)" value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} maxLength={2000} />
        <SelectField label="Category" value={v.categoryId} onChange={(e) => setV({ ...v, categoryId: e.target.value })}>
          <option value="">Select a category…</option>
          {options.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name} ({c.code})
            </option>
          ))}
        </SelectField>
        {options.length === 0 && <p className="text-xs text-amber-800">No active categories yet. Create one under “Categories” first.</p>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? 'Saving…' : submitLabel}
          </Button>
        </div>
      </form>
    </div>
  );
}
