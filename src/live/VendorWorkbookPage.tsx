import { useCallback, useMemo, useRef, useState } from 'react';
import { useTabName } from '@/lib/tab-identity';
import { useParams } from 'react-router-dom';
import { Link } from '@/components/ui/AppLink';
import { Badge, statusTone } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Spinner } from '@/components/ui/Spinner';
import { ApiError } from '@/lib/api';
import { adminApi } from '@/lib/admin-api';
import { errorMessage, useLoad } from '@/lib/use-load';
import { adminVendorApi, vendorApi, type MissingRequired } from '@/live/vendor-api';
import { EmailExcelDialog } from './EmailExcelDialog';
import { ExportDialog } from './editor/ExportDialog';
import { ReviewActions } from './editor/ReviewActions';
import { ReturnedExcelDialog, ReturnedExcelDrop } from '@/live/ReturnedExcelDialog';
import { ExcelPasswordButton } from '@/live/ExcelPasswordControl';
import { exportVendorWorkbook } from '@/lib/export/run';
import { formatDate } from './ui';
import { ErrorNote } from './ui';
import { PageMenu } from './PageMenu';
import { CommentColumnButtons } from './CommentColumnButtons';
import { paintReviewColumns, type Palette } from './compare-docs';
import { ensureSettings } from '@/lib/app-settings';
import type { VendorSheetDocument } from '@shared/sheet-document';
/** A vendor with "Hide tints from vendors" ticked sees what they type in their own column on white, and the Admin column on white when "Hide the Admin column colour" is ticked (the Admin always sees the Config colours); the headings keep their colour. */
const paletteOf = async (admin: boolean): Promise<Palette> => {
  const s = await ensureSettings();
  return { vendor: admin ? (s.hideAdminTints ? '#ffffff' : s.vendorColour) : s.hideVendorTints ? '#ffffff' : s.vendorColour, admin: admin ? (s.hideAdminTints ? '#ffffff' : s.adminColour) : s.hideAdminColumnTint ? '#ffffff' : s.adminColour, headVendor: s.vendorColour, headAdmin: s.adminColour };
};
import { blankSheetDocument } from './extra-sheet-document';
import { useWorkbookActivity } from './use-workbook-activity';
import { LazySheetEngine, splitForOpening, type EngineApi, type LaterSheet, type LoadedDocument } from './sheet';

interface Loaded {
  docs: LoadedDocument[];
  versions: Record<string, Map<string, number>>;
  /** Worksheets that are loaded when their tab is opened, and the order of all tabs. */
  later: LaterSheet[];
  order: string[];
}

/** One worksheet as the spreadsheet engine takes it, with the version of each answered cell. */
function toLoaded(d: VendorSheetDocument, palette: Palette): { doc: LoadedDocument; versions: Map<string, number> } {
  const versions = new Map<string, number>();
  for (const c of d.cells) {
    const row = d.rows[c.r];
    const col = d.columns[c.c];
    if (c.ver && row && col) versions.set(`${row.id}|${col.id}`, c.ver);
  }
  return { doc: paintReviewColumns({ sheetId: d.masterSheetId, name: d.name, revision: 0, columns: d.columns, rows: d.rows, cells: d.cells, styles: d.styles as LoadedDocument['styles'], config: d.config, edited: d.edited, changeColour: d.changeColour, ...(d.images?.length ? { images: d.images } : {}), ...(d.extra ? { extra: true } : {}) }, palette), versions };
}

/** /vendor/workbooks/:id - the vendor's own copy, in the same spreadsheet engine, limited to what the Admin opened up. */
export function VendorWorkbookPage({ admin = false }: { admin?: boolean }) {
  const { id = '' } = useParams();
  // The Admin opens a vendor's workbook through its own endpoints (no restrictions); the page and engine are the same.
  const vapi = admin ? adminVendorApi : vendorApi;
  const [reloadKey, setReloadKey] = useState(0);
  // After rows, columns or worksheets were changed the workbook is loaded again, on the worksheet the Admin was in.
  const openAt = useRef<{ sheet?: string; recalculate?: boolean } | null>(null);
  // One request for the workbook, used by the page and by the worksheets below (they used to ask for it twice).
  const detail = useMemo(() => {
    let asked: ReturnType<typeof vapi.get> | null = null;
    return { round: reloadKey, get: () => (asked ??= vapi.get(id)) };
  }, [id, reloadKey, vapi]);
  const wb = useLoad(() => detail.get(), [detail]);
  useTabName(wb.data?.workbook.fileName);
  // Vendors only: the Admin's view is never tracked.
  useWorkbookActivity(id, !admin);
  const loaded = useLoad<Loaded>(async () => {
    // Only the first worksheet (and those with pictures) is loaded now; the others when their tab is opened. The requests go out together.
    const [{ workbook: w }, palette] = await Promise.all([detail.get(), paletteOf(admin)]);
    const { now, later } = splitForOpening(w.sheets, openAt.current?.sheet);
    const loadedNow = (await Promise.all(now.map((sheet) => vapi.document(id, sheet.id)))).map((r) => toLoaded(r.document, palette));
    return { docs: loadedNow.map((x) => x.doc), versions: Object.fromEntries(loadedNow.map((x) => [x.doc.sheetId, x.versions])), later, order: w.sheets.map((x) => x.id) };
  }, [detail]);

  const [engineReady, setEngineReady] = useState<number | null>(null);
  const released = engineReady === reloadKey;
  const [missing, setMissing] = useState<MissingRequired[] | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportingForVendor, setExportingForVendor] = useState(false);
  const [emailingExcel, setEmailingExcel] = useState(false);
  const [returning, setReturning] = useState(false);
  const [returnedFile, setReturnedFile] = useState<File | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [mailNote, setMailNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [mailing, setMailing] = useState(false);
  const [emailAfterSubmit, setEmailAfterSubmit] = useState(true);

  const engineApi = useMemo<EngineApi>(
    () => ({
      ...(admin
        ? {
            removeStructure: async (sheetId: string, ids: { columnIds: string[]; rowIds: string[] }) => void (await adminVendorApi.removeStructure(id, sheetId, ids)),
            addStructure: async (sheetId: string, add: { kind: 'row' | 'column'; afterId: string | null; count: number }) => void (await adminVendorApi.addStructure(id, sheetId, add)),
            vendorSheets: {
              add: async () => {
                const made = await adminApi.createExtraSheet(id, 'Sheet');
                await adminApi.saveSheetDocument(made.sheetId, blankSheetDocument());
                return made.sheetId;
              },
              rename: async (sheetId: string, name: string) => void (await adminVendorApi.renameSheet(id, sheetId, name)),
              remove: async (sheetId: string) => void (await adminVendorApi.removeSheet(id, sheetId)),
            },
          }
        : {}),
      saveResponses: async (sheetId, edits, opts) => ({ versions: (await vapi.saveResponses(id, sheetId, { edits }, opts)).result.versions }),
      loadSheet: async (sheetId) => {
        const palette = await paletteOf(admin);
        return toLoaded((await vapi.document(id, sheetId)).document, palette);
      },
    }),
    [id, vapi, admin],
  );
  const reload = useCallback(() => {
    setMissing(null);
    openAt.current = null;
    setReloadKey((k) => k + 1);
  }, []);
  const reopen = useCallback((sheet?: string, recalculate?: boolean) => {
    setMissing(null);
    openAt.current = { ...(sheet ? { sheet } : {}), ...(recalculate ? { recalculate } : {}) };
    setReloadKey((k) => k + 1);
  }, []);

  /** E-mails the submitted Excel file to the vendor's configured address (Cc: the package's Cc list). */
  async function sendCopy() {
    setMailing(true);
    try {
      const r = await vendorApi.emailCopy(id);
      const who = `${r.to.join(', ')}${r.cc.length ? ` (Cc: ${r.cc.join(', ')})` : ''}`;
      if (r.result === 'sent') setMailNote({ ok: true, text: `Excel copy ${r.fileName} was e-mailed to ${who}.` });
      else if (r.result === 'duplicate') setMailNote({ ok: true, text: 'An Excel copy was just e-mailed; wait a minute before sending another.' });
      else setMailNote({ ok: false, text: `The Excel copy was not sent${r.error ? `: ${r.error}` : '.'}` });
    } catch (e) {
      setMailNote({ ok: false, text: `The Excel copy was not sent: ${errorMessage(e)}` });
    } finally {
      setMailing(false);
    }
  }

  /** E-mails the current Excel file to the signed-in user only (any time, saved data). */
  async function sendToMe() {
    setMailing(true);
    try {
      const r = await vendorApi.emailMe(id);
      if (r.result === 'sent') setMailNote({ ok: true, text: `Excel file ${r.fileName} was e-mailed to ${r.to.join(', ')}.` });
      else if (r.result === 'duplicate') setMailNote({ ok: true, text: 'An Excel copy was just e-mailed to you; wait a minute before sending another.' });
      else setMailNote({ ok: false, text: `The Excel file was not sent${r.error ? `: ${r.error}` : '.'}` });
    } catch (e) {
      setMailNote({ ok: false, text: `The Excel file was not sent: ${errorMessage(e)}` });
    } finally {
      setMailing(false);
    }
  }

  async function submit(controller: { flush(): Promise<void>; hasUnsavedChanges(): boolean; syncFailed?(): boolean } | null) {
    setSubmitting(true);
    setSubmitError(null);
    try {
      await controller?.flush();
      if (controller?.hasUnsavedChanges()) {
        // A sync that is still running is not an error: say so, and let the vendor submit again once it has finished.
        setSubmitError(controller.syncFailed?.() ? 'Your latest answers could not be saved yet. Fix the problem shown above, then submit again.' : 'Syncing is still in progress. Please wait until it shows "All changes saved", then submit again.');
        return;
      }
      await vendorApi.submit(id);
      if (emailAfterSubmit) await sendCopy();
      reload();
    } catch (e) {
      if (e instanceof ApiError && e.status === 409 && (e.details as { missing?: MissingRequired[] } | undefined)?.missing) {
        setMissing((e.details as { missing: MissingRequired[] }).missing);
        setSubmitError(e.message);
      } else setSubmitError(errorMessage(e));
    } finally {
      setSubmitting(false);
    }
  }

  const [controller, setController] = useState<Parameters<typeof submit>[0]>(null);

  if (wb.error && !wb.data) {
    return (
      <>
        <ErrorNote message={wb.error} />
        <Link to="/vendor" className="text-sm">
          Back to my workbooks
        </Link>
      </>
    );
  }
  if (!wb.data) return <Spinner label="Loading workbook" />;
  const workbook = wb.data.workbook;

  return (
    <div className="flex h-[calc(100vh-0.75rem)] min-h-[520px] flex-col">
      {!admin && workbook.status === 'REOPENED' && (
        <p role="status" data-testid="changes-requested" className="mb-1 rounded-md border border-amber-300 bg-amber-50 px-3 py-1.5 text-sm text-amber-900">
          <strong>Changes requested</strong>
          {workbook.review?.comment ? `: ${workbook.review.comment}` : '.'} Your earlier answers are kept; edit what is needed, then submit again.
        </p>
      )}
      {!workbook.canEdit && (
        <p role="status" className="mb-3 rounded-md border border-navy-200 bg-navy-50 px-3 py-2 text-sm text-navy-800">
          {workbook.frozen && ['NOT_STARTED', 'IN_PROGRESS', 'REOPENED'].includes(workbook.status)
            ? 'This workbook has been frozen by the Admin. You can view it but not change or submit it.'
            : workbook.status === 'ACCEPTED' ? 'This workbook has been approved and is read-only.' : 'This workbook is read-only because it has been submitted.'}
        </p>
      )}
      {mailNote && (
        <p role="status" data-testid="mail-note" className={`mb-1 rounded-md border px-3 py-1.5 text-sm ${mailNote.ok ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-red-200 bg-red-50 text-red-800'}`}>
          {mailNote.text}{' '}
          <button type="button" className="btn-link" onClick={() => setMailNote(null)}>
            Dismiss
          </button>
        </p>
      )}
      {submitError && (
        <div role="alert" data-testid="submit-error" className="mb-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
          <p>{submitError}</p>
          {missing && missing.length > 0 && (
            <ul className="mt-1 list-disc pl-5">
              {missing.slice(0, 10).map((m) => (
                <li key={`${m.rowId}-${m.columnId}`}>
                  {m.sheetName}: row {m.row}, column {m.column}
                </li>
              ))}
              {missing.length > 10 && <li>…and {missing.length - 10} more</li>}
            </ul>
          )}
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-hidden rounded-lg border border-navy-200 bg-white" data-testid="editor-frame">
        {loaded.error && !loaded.data && !released ? (
          <div className="p-4">
            <ErrorNote message={loaded.error} />
          </div>
        ) : !loaded.data && !released ? (
          <Spinner label="Loading worksheets" />
        ) : (
          <LazySheetEngine
            key={`${id}-${reloadKey}`}
            mode="vendor"
            adminView={admin}
            loadLabel={[workbook.departmentName, `${workbook.packageName} (${workbook.packageCode})`, workbook.vendorName, `${workbook.code} ${workbook.fileName}`].filter(Boolean).join(' · ')}
            cacheKey={id}
            onLoaded={(s, t) => void (admin ? adminApi.recordLoad('vendor', id, s, t) : vendorApi.recordLoad(id, s, t)).catch(() => undefined)}
            docs={loaded.data?.docs ?? []}
            vendorVersions={loaded.data?.versions}
            later={loaded.data?.later}
            order={loaded.data?.order}
            api={engineApi}
            readOnly={!workbook.canEdit}
            saveLabel={admin ? 'Save' : 'Save draft'}
            toolbarLeading={
              <>
              <PageMenu title={workbook.name} badge={<Badge tone={statusTone(workbook.status)}>{workbook.status}</Badge>}>
                <p className="text-xs text-navy-500">
                  <span className="font-mono">{workbook.fileName}</span> · {workbook.packageName} ({workbook.packageCode})
                </p>
                {admin && (
                  <>
                    <p className="text-sm text-navy-700">
                      Vendor: <strong>{workbook.vendorName}</strong> <span className="font-mono text-xs">{workbook.vendorCode}</span>
                    </p>
                    <p className="text-xs text-navy-500">You can edit every cell here, including cells locked or hidden for the vendor. You can also add or delete rows and columns (right-click a row number or column letter) and worksheets (the tabs below). All of it changes only this vendor&apos;s workbook, never the master or another vendor. Rows above and columns left of the frozen lines are added or deleted in the master workbook only.</p>
                    {workbook.masterWorkbookId && (
                      <Link to={`/admin/workbooks/${workbook.masterWorkbookId}`} className="block text-sm">
                        Open master workbook{workbook.masterWorkbookName ? `: ${workbook.masterWorkbookName}` : ''}
                      </Link>
                    )}
                    {workbook.submissions && workbook.submissions.length > 0 && (
                      <div data-testid="submission-history">
                        <p className="text-xs font-semibold uppercase text-navy-500">Submission history</p>
                        <ul className="mt-1 space-y-1 text-xs text-navy-700">
                          {workbook.submissions.map((h) => (
                            <li key={h.round}>
                              Round {h.round}: {h.status.toLowerCase()} · submitted {formatDate(h.submittedAt)}
                              {h.reopenReason ? ` · changes requested: ${h.reopenReason}` : h.reviewComment ? ` · ${h.reviewComment}` : ''}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </>
                )}
                {!admin && workbook.canEdit && (
                  <>
                    <label className="flex items-center gap-2 text-xs text-navy-700">
                      <input type="checkbox" data-testid="email-after-submit" checked={emailAfterSubmit} onChange={(e) => setEmailAfterSubmit(e.target.checked)} />
                      E-mail the Excel file to our configured address after submitting
                    </label>
                  </>
                )}
              </PageMenu>
              <span className="max-w-[28rem] truncate text-sm font-semibold text-navy-900" data-testid="workbook-identity" title={`${workbook.packageCode} · ${workbook.vendorName ?? ''}`}>
                <span className="font-mono">{workbook.packageCode}</span>
                {workbook.vendorName ? <> · {workbook.vendorName}</> : null}
              </span>
              </>
            }
            toolbarActions={
              admin ? (
                <>
                  {workbook.masterWorkbookId && <CommentColumnButtons masterWorkbookId={workbook.masterWorkbookId} onChanged={reload} vendor={(workbook as { vendorId?: string }).vendorId ? { id: (workbook as { vendorId?: string }).vendorId!, name: workbook.vendorName ?? '', code: workbook.vendorCode ?? '' } : undefined} />}
                  <ExcelPasswordButton text="Excel password" vendorWorkbookId={id} vendorLabel={`${workbook.vendorName ?? 'Vendor'} ${workbook.code}`} />
                  <ReviewActions workbookId={id} status={workbook.status} size="sm" onDone={() => reload()} />
                  <Button data-testid="export-open" icon={false} size="sm" variant="secondary" onClick={() => setExporting(true)}>
                    Download excel
                  </Button>
                  <Button data-testid="export-for-vendor" size="sm" variant="secondary" icon={false} title="Downloads the Excel file exactly as the vendor would download it (locked cells, padlocks, password) so you can send it without logging in as the vendor" onClick={() => setExportingForVendor(true)}>
                    Download excel for vendor
                  </Button>
                  <Button data-testid="email-excel" size="sm" variant="secondary" icon={false} title="E-mail the Excel file (same as Download excel for vendor) through Resend" onClick={() => setEmailingExcel(true)}>
                    E-mail Excel
                  </Button>
                  <ReturnedExcelDrop onOpen={(f) => { setReturnedFile(f); setReturning(true); }} />
                </>
              ) : (
                <>
                  {workbook.canEdit && (
                    <Button data-testid="submit-workbook" size="sm" disabled={submitting || !controller} onClick={() => void submit(controller)}>
                      {submitting ? 'Submitting…' : 'Submit workbook'}
                    </Button>
                  )}
                  <Button data-testid="export-open" icon={false} size="sm" variant="secondary" onClick={() => setExporting(true)}>
                    Download Excel / PDF
                  </Button>
                  <Button data-testid="email-me" size="sm" variant="secondary" disabled={mailing} onClick={() => void sendToMe()} title="E-mail the Excel file of your saved answers to yourself">
                    {mailing ? 'Sending…' : 'E-mail me this file'}
                  </Button>
                  {!workbook.canEdit && (workbook.status === 'SUBMITTED' || workbook.status === 'ACCEPTED') && (
                    <Button data-testid="email-copy" size="sm" variant="secondary" disabled={mailing} onClick={() => void sendCopy()}>
                      {mailing ? 'Sending…' : 'E-mail Excel copy'}
                    </Button>
                  )}
                </>
              )
            }
            onReload={reload}
            onStructure={reopen}
            onController={(c) => {
              setController(c);
              if (c) {
                setEngineReady(reloadKey);
                if (openAt.current?.recalculate) c.recalculate();
                openAt.current = null;
                loaded.clear();
              }
            }}
          />
        )}
      </div>
      {emailingExcel && <EmailExcelDialog vendorWorkbookId={id} vendorLabel={`${workbook.vendorName ?? 'Vendor'} ${workbook.code}`} onClose={() => setEmailingExcel(false)} />}
      {exportingForVendor && (
        <ExportDialog
          kind="workbook"
          title="Excel for the vendor"
          hint="The file as the vendor sees it: locked cells cannot be selected or edited, and it carries your Excel password (if you set one) and hidden ids so the returned copy can be checked. E-mail this file to the vendor."
          onRun={(format, options) => exportVendorWorkbook(id, format, options, 'send')}
          onClose={() => setExportingForVendor(false)}
        />
      )}
      {returning && <ReturnedExcelDialog initialFile={returnedFile} vendorWorkbookId={id} vendorLabel={`${workbook.vendorName ?? 'Vendor'} ${workbook.code}`} status={workbook.status} submittedAt={workbook.submissions?.[0]?.submittedAt ?? null} onClose={() => { setReturning(false); setReturnedFile(null); }} onImported={() => reload()} />}
      {exporting && (
        <ExportDialog
          kind="workbook"
          title={admin ? "Export this vendor workbook" : "Download your workbook"}
          hint="Exports the saved version: the master content with this vendor's saved answers. Save your latest changes first."
          onRun={(format, options) => exportVendorWorkbook(id, format, options, admin ? 'admin' : 'vendor')}
          onClose={() => setExporting(false)}
        />
      )}
    </div>
  );
}
