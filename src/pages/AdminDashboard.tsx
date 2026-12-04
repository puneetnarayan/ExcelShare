import { Badge, statusTone } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import { PageHeader } from '@/components/ui/PageHeader';
import { SampleDataBanner } from '@/components/ui/SampleDataBanner';
import { StatCard } from '@/components/ui/StatCard';
import { SAMPLE_ACTIVITY, SAMPLE_CATEGORIES, SAMPLE_MASTER_WORKBOOKS, SAMPLE_VENDORS } from '@/sample-data';

export function AdminDashboard() {
  return (
    <>
      <PageHeader title="Admin dashboard" description="Overview of procurement categories, master workbooks and vendor activity." />
      <SampleDataBanner />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Vendors" value={SAMPLE_VENDORS.filter((v) => v.status === 'ACTIVE').length} hint="active" />
        <StatCard label="Categories" value={SAMPLE_CATEGORIES.length} />
        <StatCard label="Master workbooks" value={SAMPLE_MASTER_WORKBOOKS.length} />
        <StatCard label="Awaiting review" value={SAMPLE_MASTER_WORKBOOKS.reduce((n, m) => n + m.submitted, 0)} hint="submitted by vendors" />
      </div>
      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <Card title="Master workbooks" className="lg:col-span-2">
          <ul className="divide-y divide-navy-100">
            {SAMPLE_MASTER_WORKBOOKS.map((m) => (
              <li key={m.id} className="flex items-center justify-between gap-3 px-5 py-3 text-sm">
                <div>
                  <p className="font-medium">{m.code}</p>
                  <p className="text-xs text-navy-500">{m.vendors.length ? `${m.vendors.length} vendor(s): ${m.vendors.join(', ')}` : 'No vendors assigned'}</p>
                </div>
                <Badge tone={statusTone(m.status)}>{m.status}</Badge>
              </li>
            ))}
          </ul>
        </Card>
        <Card title="Recent activity">
          <ul className="divide-y divide-navy-100">
            {SAMPLE_ACTIVITY.map((a) => (
              <li key={a.id} className="px-5 py-3 text-sm">
                <p>{a.text}</p>
                <p className="text-xs text-navy-500">{a.when}</p>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </>
  );
}
