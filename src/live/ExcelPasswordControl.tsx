import { useEffect, useId, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { CopyIcon, IconButton, ShieldIcon } from '@/components/ui/IconButton';
import { adminApi } from '@/lib/admin-api';
import { errorMessage } from '@/lib/use-load';
import { EXCEL_PASSWORD_MAX } from '@shared/schemas/excel-password';

/**
 * Admin only. A shield icon beside a vendor's workbook: opens the "Excel password" box. Every new vendor
 * workbook gets its own password by itself; here the Admin reads, changes or removes it (it is visible nowhere else).
 */
export function ExcelPasswordButton({ vendorWorkbookId, vendorLabel, has, onChanged, text }: { vendorWorkbookId: string; vendorLabel: string; has?: boolean | undefined; onChanged?: () => void; /** Show a text button with this wording instead of the shield icon. */ text?: string }) {
  const [open, setOpen] = useState(false);
  const [fetched, setFetched] = useState<boolean | undefined>(undefined);
  const known = has ?? fetched; // lists pass `has`; the single-workbook page looks it up itself
  useEffect(() => {
    if (has !== undefined) return;
    let live = true;
    void adminApi.getExcelPassword(vendorWorkbookId).then((r) => live && setFetched(!!r.password), () => undefined);
    return () => {
      live = false;
    };
  }, [vendorWorkbookId, has]);
  return (
    <>
      {text ? (
        <Button
          icon={false}
          size="sm"
          variant={known ? 'primary' : 'secondary'}
          data-testid={`excel-password-${vendorWorkbookId}`}
          title={known ? `Excel password for ${vendorLabel}: set (open to view or change)` : `Excel password for ${vendorLabel}: none`}
          onClick={() => setOpen(true)}
        >
          {text}
        </Button>
      ) : (
      <IconButton
        label={known ? `Excel password for ${vendorLabel}: set (open to view or change)` : `Excel password for ${vendorLabel}: none`}
        testId={`excel-password-${vendorWorkbookId}`}
        active={!!known}
        onClick={() => setOpen(true)}
      >
        <ShieldIcon />
      </IconButton>
      )}
      {open && (
        <ExcelPasswordDialog
          vendorWorkbookId={vendorWorkbookId}
          vendorLabel={vendorLabel}
          onClose={() => setOpen(false)}
          onSaved={(isSet) => {
            setFetched(isSet);
            onChanged?.();
          }}
        />
      )}
    </>
  );
}

function ExcelPasswordDialog({ vendorWorkbookId, vendorLabel, onClose, onSaved }: { vendorWorkbookId: string; vendorLabel: string; onClose: () => void; onSaved: (isSet: boolean) => void }) {
  const [saved, setSaved] = useState<string | null | undefined>(undefined); // undefined = loading
  const [enabled, setEnabled] = useState(false);
  const [password, setPassword] = useState('');
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const checkId = useId();
  const fieldId = useId();

  useEffect(() => {
    let live = true;
    void adminApi.getExcelPassword(vendorWorkbookId).then(
      (r) => {
        if (!live) return;
        setSaved(r.password);
        setEnabled(!!r.password);
        setPassword(r.password ?? '');
      },
      (e) => live && (setSaved(null), setError(errorMessage(e))),
    );
    return () => {
      live = false;
    };
  }, [vendorWorkbookId]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const changed = enabled ? password !== (saved ?? '') && password.length > 0 : !!saved;
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await adminApi.setExcelPassword(vendorWorkbookId, enabled ? password : null);
      setSaved(r.password);
      onSaved(!!r.password);
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const copy = () => {
    void navigator.clipboard?.writeText(password).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    }, () => undefined);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-navy-900/40 p-4" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={`Excel password for ${vendorLabel}`} className="w-full max-w-md rounded-lg bg-white p-3 shadow-xl">
        <h2 className="text-base font-semibold text-navy-900">Excel password</h2>
        <p className="mt-0.5 text-xs text-navy-600">{vendorLabel}</p>
        <div className="mt-3 space-y-3 text-sm text-navy-700">
          <label htmlFor={checkId} className="flex items-center gap-2">
            <input id={checkId} type="checkbox" data-testid="excel-password-enable" checked={enabled} disabled={saved === undefined} onChange={(e) => setEnabled(e.target.checked)} />
            Protect this vendor&apos;s Excel file with a password
          </label>
          {enabled && (
            <div>
              <label htmlFor={fieldId} className="mb-1 block text-xs font-medium text-navy-800">
                Password (at most {EXCEL_PASSWORD_MAX} characters)
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  id={fieldId}
                  data-testid="excel-password-input"
                  type={shown ? 'text' : 'password'}
                  autoComplete="off"
                  maxLength={EXCEL_PASSWORD_MAX}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="h-9 min-w-0 flex-1 rounded-md border border-navy-200 bg-white px-3 text-sm text-navy-900 focus:border-navy-500"
                />
                <Button size="sm" variant="secondary" icon={false} aria-pressed={shown} onClick={() => setShown((s) => !s)}>
                  {shown ? 'Hide' : 'Show'}
                </Button>
                <IconButton label={copied ? 'Copied' : 'Copy password'} disabled={!password} onClick={copy}>
                  <CopyIcon />
                </IconButton>
              </div>
              <p className="mt-1 text-xs text-navy-500">Every vendor workbook gets its own password automatically; you can change it here. Only Admins can see it. Share it yourself with the people who need to unprotect the file.</p>
            </div>
          )}
          <p className="text-xs text-navy-500">
            Applies to the vendor&apos;s Excel download and the Excel copy e-mailed to them. Locked cells stay locked and cannot be selected or copied; with a password, Excel asks for it before the sheet can be unprotected. Your own Admin exports are not protected.
          </p>
          {error && (
            <p role="alert" className="text-xs text-red-700">
              {error}
            </p>
          )}
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button data-testid="excel-password-save" disabled={busy || saved === undefined || !changed} onClick={() => void save()}>
            {busy ? 'Saving…' : 'Save'}
          </Button>
        </div>
      </div>
    </div>
  );
}
