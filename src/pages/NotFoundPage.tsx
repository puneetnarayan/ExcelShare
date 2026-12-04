import { Link } from 'react-router-dom';
import { useViewMode } from '@/lib/view-mode';

export function NotFoundPage() {
  const { base } = useViewMode();
  return (
    <div className="grid min-h-[60vh] place-items-center text-center">
      <div>
        <p className="text-sm font-semibold text-navy-500">404</p>
        <h1 className="mt-1 text-xl font-semibold text-navy-900">Page not found</h1>
        <Link to={base || '/'} className="mt-4 inline-block text-sm text-navy-700 underline underline-offset-2">Go to home</Link>
      </div>
    </div>
  );
}
