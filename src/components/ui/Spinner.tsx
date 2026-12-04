export function Spinner({ label = 'Loading', fullScreen = false }: { label?: string; fullScreen?: boolean }) {
  return (
    <div role="status" className={`flex items-center justify-center gap-3 text-sm text-navy-600 ${fullScreen ? 'min-h-screen' : 'py-10'}`}>
      <span className="size-4 animate-spin rounded-full border-2 border-navy-200 border-t-navy-700" aria-hidden />
      {label}…
    </div>
  );
}
