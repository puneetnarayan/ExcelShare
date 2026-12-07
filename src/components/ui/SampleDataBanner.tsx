/**
 * Shown on every screen that renders data from src/sample-data. Makes it impossible to
 * mistake preview content for real database records.
 */
export function SampleDataBanner({ note }: { note?: string }) {
  return (
    <div role="note" className="mb-5 flex items-start gap-2.5 rounded-md border border-amber-200 bg-amber-50 px-4 py-1.5 text-sm text-amber-900">
      <span className="mt-0.5 rounded bg-amber-200 px-1.5 text-[11px] font-semibold uppercase tracking-wide">Sample</span>
      <span>
        Preview data for UI review only — <strong>not loaded from the database</strong>.{note ? ` ${note}` : ''}
      </span>
    </div>
  );
}
