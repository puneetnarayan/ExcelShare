import { useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { ALWAYS_OPEN_TABS, PASTEL_SWATCHES, appSettingsSchema, isPastel, type AppSettings } from '@shared/schemas/settings';
import { ADMIN_NAV } from './AppShell';
import { stampText } from '@shared/stamp';
import { isSuperAdmin } from '@shared/schemas/auth';
import { useAuth } from '@/auth/AuthContext';
import { Card } from '@/components/ui/Card';
import { PageHeader } from '@/components/ui/PageHeader';
import { adminApi } from '@/lib/admin-api';
import { refreshSettings, setSettingsLocally, useAppSettings } from '@/lib/app-settings';
import { errorMessage } from '@/lib/use-load';
import { ErrorNote } from './ui';

function ColourField({ label, hint, value, onChange, onDone, testId }: { label: string; hint: string; value: string; onChange: (v: string, saveNow: boolean) => void; onDone: () => void; testId: string }) {
  const ok = isPastel(value);
  return (
    <div className="space-y-1.5">
      <p className="text-sm font-medium text-navy-900">{label}</p>
      <p className="text-xs text-navy-500">{hint}</p>
      <div className="flex flex-wrap items-center gap-1.5">
        {PASTEL_SWATCHES.map((c) => (
          <button key={c} type="button" aria-label={`${label} ${c}`} aria-pressed={c.toLowerCase() === value.toLowerCase()} onClick={() => onChange(c, true)} className={`size-7 rounded-md border-2 ${c.toLowerCase() === value.toLowerCase() ? 'border-navy-900' : 'border-navy-100'}`} style={{ background: c }} />
        ))}
        <input data-testid={`${testId}-hex`} aria-label={`${label} as a hex colour`} value={value} onChange={(e) => onChange(e.target.value.trim(), false)} onBlur={onDone} spellCheck={false} className={`ml-2 h-8 w-24 rounded border px-2 font-mono text-xs ${ok ? 'border-navy-200' : 'border-red-400'}`} />
      </div>
      {!ok && <p className="text-xs text-red-700">Use a light, pastel colour such as #c7eef4.</p>}
      <div className="rounded border border-navy-100 px-3 py-2 text-sm text-black" style={{ background: ok ? value : undefined }}>Sample text on this colour</div>
    </div>
  );
}

/** App-wide settings: the colours of the vendor / Admin comment columns, the Admin wording, and how date stamps read. */
export function LiveConfigPage() {
  const { state } = useAuth();
  const current = useAppSettings();
  const [form, setForm] = useState<AppSettings>(current);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    void adminApi.settings().then((r) => alive && setForm(r.settings)).catch((e) => alive && setError(errorMessage(e)));
    return () => {
      alive = false;
    };
  }, []);
  if (state.status === 'authenticated' && !isSuperAdmin(state.user)) return <Navigate to="/admin" replace />;
  /** Changes save by themselves: at once for ticks and colour swatches, and when the cursor leaves a text box. */
  const set = <K extends keyof AppSettings>(k: K, v: AppSettings[K], saveNow = true) => {
    setSaved(false);
    const next = { ...form, [k]: v };
    setForm(next);
    if (saveNow) void save(next);
  };
  async function save(values: AppSettings = form) {
    setError(null);
    const parsed = appSettingsSchema.safeParse(values);
    if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? 'Check the values');
    setBusy(true);
    try {
      const r = await adminApi.saveSettings(parsed.data);
      setSettingsLocally(r.settings);
      setSaved(true);
      void refreshSettings();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  const now = new Date();
  return (
    <>
      <PageHeader title="Config" description="Settings that apply to the whole app: every workbook, for the Admin and for every vendor." />
      <ErrorNote message={error} />
      <div className="space-y-3">
        <Card title="Colours of the comment columns">
          <div className="grid gap-5 p-3 md:grid-cols-2">
            <ColourField testId="vendor-colour" label="Vendor colour" hint="The vendor comment column: its heading and cells. Default: pastel cyan." value={form.vendorColour} onChange={(v, saveNow) => set('vendorColour', v, saveNow)} onDone={() => void save()} />
            <ColourField testId="admin-colour" label="Admin colour" hint="The Admin comment column: its heading and cells (a cell that says Point closed stays green). Default: pastel orange." value={form.adminColour} onChange={(v, saveNow) => set('adminColour', v, saveNow)} onDone={() => void save()} />
          </div>
          <p className="px-3 pb-3 text-xs text-navy-500">Only light, pastel colours are accepted, so the black text stays easy to read.</p>
        </Card>
        <Card title="Wording">
          <div className="space-y-1 p-3">
            <label htmlFor="admin-label" className="text-sm font-medium text-navy-900">Text used for “Admin”</label>
            <p className="text-xs text-navy-500">Whenever an Admin column is added, this text is in its heading (e.g. “{form.adminLabel || 'JSW comments'} dt: {stampText(now, form)}”).</p>
            <input id="admin-label" data-testid="admin-label" value={form.adminLabel} maxLength={60} onChange={(e) => set('adminLabel', e.target.value, false)} onBlur={() => void save()} className="h-9 w-72 rounded border border-navy-200 px-2 text-sm" />
          </div>
        </Card>
        <Card title="Centred texts">
          <div className="space-y-1 p-3">
            <label htmlFor="center-texts" className="text-sm font-medium text-navy-900">Texts that are centred in the cell</label>
            <p className="text-xs text-navy-500">Separate them with a semi-colon. Whenever anyone enters one of these as the whole text of a cell, it is centred. Capital letters do not matter.</p>
            <textarea id="center-texts" data-testid="center-texts" rows={2} maxLength={500} value={form.centerTexts} onChange={(e) => set('centerTexts', e.target.value, false)} onBlur={() => void save()} className="w-full max-w-2xl rounded border border-navy-200 px-2 py-1.5 text-sm" />
          </div>
        </Card>
        <Card title="Date and time stamps">
          <div className="space-y-2 p-3 text-sm">
            <p className="text-xs text-navy-500">Format: dd-mm-yyyy hh:mm:ss (Indian time). Used in the headings of the Admin and vendor comment columns.</p>
            <label className="flex items-center gap-2">
              <input type="checkbox" data-testid="show-seconds" checked={form.showSeconds} disabled={form.dateOnly} onChange={(e) => set('showSeconds', e.target.checked)} />
              Show seconds
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" data-testid="date-only" checked={form.dateOnly} onChange={(e) => set('dateOnly', e.target.checked)} />
              Show the date only
            </label>
            <p className="text-xs text-navy-600">Looks like: <strong data-testid="stamp-sample">{stampText(now, form)}</strong></p>
          </div>
        </Card>
        <Card title="Tints (changed cells)">
          <div className="space-y-2 p-3 text-sm">
            <p className="text-xs text-navy-500">Cells that were changed are tinted. Tick a box to show the tints to that person; untick it to hide them. The yellow cells the master changed after the sheet was allotted always show. Showing every tint makes sheets with many changes slower to open.</p>
            <label className="flex items-center gap-2">
              <input type="checkbox" data-testid="hide-vendor-tints" checked={!form.hideVendorTints} onChange={(e) => set('hideVendorTints', !e.target.checked)} />
              Show tints to vendors
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" data-testid="hide-admin-tints" checked={!form.hideAdminTints} onChange={(e) => set('hideAdminTints', !e.target.checked)} />
              Show tints to the Admin
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" data-testid="hide-admin-tint" checked={!form.hideAdminColumnTint} onChange={(e) => set('hideAdminColumnTint', !e.target.checked)} />
              Show the Admin column colour to vendors (otherwise the Admin comment cells stay white for them; the heading keeps its colour)
            </label>
          </div>
        </Card>
        <Card title="Blinking">
          <div className="space-y-2 p-3 text-sm">
            <p className="text-xs text-navy-500">Texts such as “Syncing…” and “Saved on this device · syncing soon”, and buttons that are working (“Publishing…”, “Assigning…”), blink while they work. Normally they beat slowly like a heart.</p>
            <label className="flex items-center gap-2">
              <input type="checkbox" data-testid="fast-blink" checked={form.fastBlink} onChange={(e) => set('fastBlink', e.target.checked)} />
              Blink fast
            </label>
          </div>
        </Card>
        <Card title="Tables">
          <div className="space-y-2 p-3 text-sm">
            <p className="text-xs text-navy-500">Drag a column heading into the bar above a table to group its rows by that column; drag a second heading to make sub-groups. Untick to switch grouping off in every table.</p>
            <label className="flex items-center gap-2">
              <input type="checkbox" data-testid="allow-grouping" checked={form.allowGrouping} onChange={(e) => set('allowGrouping', e.target.checked)} />
              Allow grouping of tables
            </label>
          </div>
        </Card>
        <Card title="Tool tips">
          <div className="space-y-2 p-3 text-sm">
            <p className="text-xs text-navy-500">On the Flow page, every package and vendor box that takes an Excel file shows a small permanent tip. Untick to hide these tips; dropping files works the same.</p>
            <label className="flex items-center gap-2">
              <input type="checkbox" data-testid="show-drop-tips" checked={form.showDropTips} onChange={(e) => set('showDropTips', e.target.checked)} />
              Show tool tips for drag and drop
            </label>
          </div>
        </Card>
        <Card title="Pages (tabs)">
          <div className="space-y-2 p-3 text-sm">
            <p className="text-xs text-navy-500">Tick a page to show it in the sidebar (it opens in a new tab, as now). Untick it and it disappears from the sidebar and the menus, and the page does not open. The Dashboard and Config always stay.</p>
            <div className="grid gap-x-6 gap-y-1.5 sm:grid-cols-2 lg:grid-cols-3">
              {ADMIN_NAV.map((item) => {
                const fixed = ALWAYS_OPEN_TABS.includes(item.to);
                return (
                  <label key={item.to} className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      data-testid={`tab-allow-${item.to.replace(/^\/admin\/?/, '') || 'dashboard'}`}
                      checked={fixed || !form.blockedTabs.includes(item.to)}
                      disabled={fixed}
                      onChange={(e) => set('blockedTabs', e.target.checked ? form.blockedTabs.filter((t) => t !== item.to) : [...form.blockedTabs, item.to])}
                    />
                    {item.label}
                  </label>
                );
              })}
            </div>
          </div>
        </Card>
        <div className="flex items-center gap-3">
          {busy && <span className="text-sm text-navy-500">Saving…</span>}
          {saved && !busy && <span data-testid="config-saved" className="text-sm text-emerald-700">Saved. Open workbooks pick up the new settings when they are reloaded.</span>}
          {!busy && !saved && <span className="text-xs text-navy-500">Changes save by themselves.</span>}
        </div>
      </div>
    </>
  );
}
