import { useState, type FormEvent } from 'react';
import { checkCellValue } from '@shared/cell-values';
import type { ColumnDataType } from '@shared/constants';
import type { MasterColumn } from '@shared/schemas/master-workbook';
import { Button } from '@/components/ui/Button';
import { Field } from '@/components/ui/Field';
import { errorMessage } from '@/lib/use-load';
import { ErrorNote, SelectField } from '../ui';
import { COLUMN_TYPE_LABELS, COLUMN_TYPE_ORDER, toInputText } from './labels';

/** Create or edit one column: header, type, vendor-editable, required, default value, dropdown options. */
export function ColumnDialog({
  column,
  onSubmit,
  onClose,
}: {
  column?: MasterColumn;
  onSubmit: (body: Record<string, unknown>) => Promise<void>;
  onClose: () => void;
}) {
  const [header, setHeader] = useState(column?.header ?? '');
  const [dataType, setDataType] = useState<ColumnDataType>(column?.dataType ?? 'TEXT');
  const [vendorEditable, setVendorEditable] = useState(column?.owner === 'VENDOR');
  const [isRequired, setIsRequired] = useState(column?.isRequired ?? false);
  const [choicesText, setChoicesText] = useState((column?.choices ?? []).join('\n'));
  const [currency, setCurrency] = useState(column?.currency ?? 'INR');
  const [defaultText, setDefaultText] = useState(toInputText(column?.defaultValue ?? null));
  const [width, setWidth] = useState(String(column?.width ?? 160));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const choices = choicesText.split('\n').map((c) => c.trim()).filter(Boolean);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!header.trim()) return setError('Enter a column header.');
    if (dataType === 'SELECT' && choices.length === 0) return setError('Add at least one dropdown option (one per line).');
    const check = checkCellValue({ dataType, choices }, defaultText);
    if (!check.ok) return setError(`Default value: ${check.message}`);
    const w = Number(width);
    if (!Number.isInteger(w) || w < 24 || w > 2000) return setError('Width must be a whole number between 24 and 2000.');
    const body: Record<string, unknown> = {
      header: header.trim(),
      dataType,
      owner: vendorEditable ? 'VENDOR' : 'MASTER',
      isRequired,
      width: w,
      defaultValue: check.value,
      ...(dataType === 'SELECT' ? { choices } : {}),
      ...(dataType === 'CURRENCY' ? { currency: currency.trim().toUpperCase() } : {}),
    };
    setBusy(true);
    try {
      await onSubmit(body);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-navy-900/40 p-4" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form
        onSubmit={submit}
        role="dialog"
        aria-modal="true"
        aria-label={column ? 'Edit column' : 'Add column'}
        className="w-full max-w-lg space-y-2.5 rounded-lg bg-white p-3 shadow-xl"
      >
        <h2 className="text-base font-semibold text-navy-900">{column ? 'Edit column' : 'Add column'}</h2>
        <ErrorNote message={error} />
        <Field label="Header" value={header} onChange={(e) => setHeader(e.target.value)} maxLength={200} autoFocus />
        <div className="grid gap-3 sm:grid-cols-2">
          <SelectField label="Type" value={dataType} onChange={(e) => setDataType(e.target.value as ColumnDataType)}>
            {COLUMN_TYPE_ORDER.map((t) => (
              <option key={t} value={t}>
                {COLUMN_TYPE_LABELS[t]}
              </option>
            ))}
          </SelectField>
          <Field label="Width (px)" inputMode="numeric" value={width} onChange={(e) => setWidth(e.target.value)} />
        </div>
        {dataType === 'SELECT' && (
          <div>
            <label htmlFor="col-choices" className="mb-1.5 block text-sm font-medium text-navy-800">
              Dropdown options (one per line)
            </label>
            <textarea
              id="col-choices"
              rows={4}
              value={choicesText}
              onChange={(e) => setChoicesText(e.target.value)}
              className="w-full rounded-md border border-navy-200 bg-white px-3 py-2 text-sm text-navy-900"
              placeholder={'Yes\nNo\nNot applicable'}
            />
            <p className="mt-1 text-xs text-navy-500">Removing an option that is already used in a cell is blocked, so stored data stays valid.</p>
          </div>
        )}
        {dataType === 'CURRENCY' && <Field label="Currency code" value={currency} onChange={(e) => setCurrency(e.target.value)} maxLength={3} hint="3 letters, e.g. INR, USD, EUR" />}
        {dataType === 'BOOLEAN' ? (
          <SelectField label="Default value" value={defaultText} onChange={(e) => setDefaultText(e.target.value)}>
            <option value="">(none)</option>
            <option value="true">Yes</option>
            <option value="false">No</option>
          </SelectField>
        ) : dataType === 'SELECT' ? (
          <SelectField label="Default value" value={defaultText} onChange={(e) => setDefaultText(e.target.value)}>
            <option value="">(none)</option>
            {choices.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </SelectField>
        ) : (
          <Field
            label="Default value"
            type={dataType === 'DATE' ? 'date' : 'text'}
            inputMode={dataType === 'NUMBER' || dataType === 'CURRENCY' ? 'decimal' : undefined}
            value={defaultText}
            onChange={(e) => setDefaultText(e.target.value)}
            hint="Applied to new rows (and to existing rows when a column is first added)."
          />
        )}
        <fieldset className="space-y-2">
          <label className="flex items-start gap-2 text-sm text-navy-800">
            <input type="checkbox" checked={vendorEditable} onChange={(e) => setVendorEditable(e.target.checked)} className="mt-0.5" />
            <span>
              <strong>Vendors can edit this column</strong> (used in a future phase; the Admin always edits master content)
            </span>
          </label>
          <label className="flex items-start gap-2 text-sm text-navy-800">
            <input type="checkbox" checked={isRequired} onChange={(e) => setIsRequired(e.target.checked)} className="mt-0.5" />
            <span>
              <strong>Required</strong> (enforced when vendors submit, in a future phase)
            </span>
          </label>
        </fieldset>
        <div className="flex justify-end gap-2 pt-1">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? 'Saving…' : column ? 'Save column' : 'Add column'}
          </Button>
        </div>
      </form>
    </div>
  );
}
