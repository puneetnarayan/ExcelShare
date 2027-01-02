import { Fragment, type ReactNode } from 'react';
import { AppLink } from '@/components/ui/AppLink';
import { Card } from '@/components/ui/Card';
import { PageHeader } from '@/components/ui/PageHeader';
import { FLOW_TONES, type FlowTone } from '@/components/ui/flow-tones';
import { NavTile } from './AppShell';

/** How a department, its packages, master workbooks and vendors are connected. Plain text: this page asks the server for nothing. */
interface Step {
  name: string;
  short: string;
  tone: FlowTone;
  icon: string;
  page: { to: string; label: string };
  todo: ReactNode[];
  result: string;
}
const B = ({ children }: { children: ReactNode }) => <strong className="font-semibold text-navy-900">{children}</strong>;

const STEPS: Step[] = [
  {
    name: 'Department', short: 'for example BHQ', tone: 'peach', icon: '🏛️', page: { to: '/admin/departments', label: 'Departments' },
    todo: [<>If the department is new, press <B>Add department</B>.</>, <>Choose it in the <B>DEPARTMENT</B> box at the top of the sidebar.</>],
    result: 'Everything you add from now on goes into this department.',
  },
  {
    name: 'Package', short: 'for example UPS', tone: 'amber', icon: '🗂️', page: { to: '/admin/categories', label: 'Packages' },
    todo: [<>Press <B>Add package</B>.</>, <>Give a code and a name, for example UPS.</>],
    result: 'The package belongs to the chosen department.',
  },
  {
    name: 'Master workbook', short: 'your Excel file', tone: 'green', icon: '📊', page: { to: '/admin/workbooks', label: 'Master workbooks' },
    todo: [<>Press <B>Upload .xlsx</B> and choose or drop your Excel file.</>, <>In the <B>Category</B> box choose the package, then import.</>, <>Open the workbook, check it, then press <B>Publish workbook</B>.</>],
    result: 'The package has its master workbook.',
  },
  {
    name: 'Vendor and login', short: 'company and person', tone: 'blue', icon: '🏢', page: { to: '/admin/vendors', label: 'Vendor/User' },
    todo: [<>Press <B>Add vendor</B> if the company is not in the list yet.</>, <>Fill in <B>User name</B> and <B>User email</B> too: this is the login.</>, <>Note the password. It is shown only once.</>],
    result: 'The company has a person who can sign in.',
  },
  {
    name: 'Assign', short: 'joins vendor and master', tone: 'lav', icon: '🔗', page: { to: '/admin/categories', label: 'Packages' },
    todo: [<>Press the <B>Assign vendors</B> icon beside the package.</>, <>Tick the people who get the workbook.</>, <>Press <B>Assign to … people</B>.</>],
    result: 'Each vendor gets its own workbook, for example UPS_ABB, with a "Vendor comment" column on every worksheet.',
  },
  {
    name: 'Check', short: 'see the connection', tone: 'mint', icon: '🧭', page: { to: '/admin/flow', label: 'Flow' },
    todo: [<>The package box should be joined to each of its vendors.</>, <>Send each vendor the app link, the sign-in e-mail and the password yourself.</>],
    result: 'Finished. The vendors can start.',
  },
];

const NOTES: [string, string][] = [
  ['Check the department first', 'New packages, workbooks and vendors go into the department selected in the sidebar.'],
  ['"Category" and "Package" are the same', 'The Master workbooks page calls the package a category.'],
  ['A vendor belongs to one department', 'ABB of one department cannot be assigned to a package of another. Add ABB again in that department.'],
  ['Add a vendor only once per department', 'Then assign it to as many packages as needed.'],
  ['You tick people, not companies', 'A vendor without a login cannot be ticked. Open the vendor and press "Add user" first.'],
  ['Where do vendors type?', 'In the "Vendor comment" column, which the app adds when you assign. Your own columns stay locked for them.'],
  ['Publish before you assign', 'The app does not force this order, so check the master workbook first.'],
  ['Vendors get no e-mail from the app', 'Send the link and the login yourself.'],
  ['One master workbook per package is simplest', 'A package can have more, but each one is assigned separately.'],
];
/** One line for every page in the sidebar (tests/help-page.test.ts fails when a page is missing here). */
const PAGES: [string, string][] = [
  ['Setup guide', 'Shows what each package still needs and takes you through the steps.'],
  ['Flow', 'All packages and their vendors as a diagram. Excel files can be dropped here.'],
  ['Dashboard', 'Figures of the department and the latest activity.'],
  ['Search', 'Finds vendors, users, packages and workbooks.'],
  ['Departments', 'Add, rename, archive or delete departments, and their administrators.'],
  ['Vendor/User', 'Vendor companies and the people who sign in for them.'],
  ['Packages', 'Packages, their master workbooks and the vendors who have them.'],
  ['Master workbooks', 'Upload, open, publish and rename master workbooks.'],
  ['Archived', 'Deleted items: restore them or delete them permanently.'],
  ['Compare vendors', 'The answers of the vendors side by side.'],
  ['Vendor activity', 'When vendors opened, worked in and submitted their workbooks, and reminders.'],
  ['Time untouched', 'How long nobody has worked in each vendor workbook.'],
  ['Package connections', 'Which package is connected to which vendor and e-mail address.'],
  ['Storage usage (MB)', 'Space used, and the full backup.'],
  ['Network transfer (MB)', 'Size of each workbook when it is opened.'],
  ['Network usage by action', 'What each action sends from the database.'],
  ['Network graph', 'Transfer per page, and per day, week and month.'],
  ['Network usage by browser tab', 'Transfer of every browser tab.'],
  ['Workbook opening times', 'How long workbooks took to open on this device.'],
  ['Config', 'Settings for the whole app, and which pages are shown.'],
  ['Help', 'This page.'],
];
const LATER: [string, ReactNode][] = [
  ['Add one more vendor', <>Do step 4 if the company is new, then step 5.</>],
  ['Remove a vendor from a package', <>On <B>Packages</B>, press the bin icon beside the vendor. The entries are kept.</>],
  ['Stop a vendor from editing', <>On <B>Packages</B>, press the freeze icon beside the vendor. The vendor can still read.</>],
  ['Add a worksheet for all vendors', <>On <B>Flow</B>, drop the Excel file on the package box, check the list of worksheets, tick the ones you want and press <B>Continue with</B>. The list always shows every worksheet of the file, also while something is typed in &quot;Filter this page&quot;. Comment columns in the file are ignored; the comments in the app always count.</>],
  ['Replace a worksheet that exists already', <>Drop the new file on the package box. If the rows and columns are the same, choose <B>Replace</B>: text, colours and pictures come from the file, and every comment stays. Or choose <B>Add</B> to keep both; the new one is called, for example, GTP (2). Workbooks that were submitted or approved are reopened.</>],
  ['New file with rows added or deleted', <>It cannot replace the old worksheet. The app lists the changes and asks you to <B>Accept</B>. Then BOQ stays as it is with all its comments, and BOQ (2) is added with every vendor&apos;s comments for the rows that are in both. The same happens when your columns are added, deleted or moved. To update BOQ (2) later, name the worksheet BOQ (2) in the Excel file.</>],
  ['When is it still the same row?', <>When only some of its text was changed, for example 60 kVA to 80 kVA. A row that was rewritten almost completely counts as one deleted and one added row.</>],
  ['Add a worksheet for one vendor', <>On <B>Flow</B>, drop the Excel file on that vendor&apos;s box. Worksheets that the vendor has already are not ticked; tick one to add it as a separate worksheet, for example GTP (2). Replace is possible only on the package box.</>],
  ['Let vendors fill in one of your own columns', <>Open the master workbook, click the column letter, press <B>⚙ Settings</B>, tick <B>Vendors can edit this column</B> and save.</>],
  ['Delete a department', <>On <B>Departments</B>, press the bin icon. The app asks whether to keep its packages and vendors under &quot;No department&quot; or to delete everything.</>],
  ['See all connections in one table', <>Open <B>Package connections</B>.</>],
];

export function LiveHelpPage() {
  return (
    <>
      <PageHeader title="Help" description="How to connect a department, its packages, master workbooks and vendors. Follow the steps from left to right." />
      <div className="space-y-3">
        <p className="rounded-lg border border-lav-200 bg-lav-50 px-3 py-2 text-sm text-navy-800">
          <B>Quickest way:</B> the <AppLink to="/admin/setup">Setup guide</AppLink> shows what every package still needs and takes you through steps 2 to 6 on one page.
        </p>
        <Card title="The order: each step needs the one before it">
          <ol className="flex flex-wrap items-stretch gap-y-2 p-3" data-testid="help-chain">
            {STEPS.map((s, i) => {
              const c = FLOW_TONES[s.tone];
              return (
                <Fragment key={s.name}>
                  {i > 0 && <li aria-hidden="true" className="self-center px-1.5 text-lg text-navy-400">→</li>}
                  <li className="min-w-[7.5rem] flex-1 rounded-lg border px-2.5 py-2" style={{ background: c.fill, borderColor: c.stroke, color: c.text }}>
                    <p className="text-sm font-bold">{i + 1}. {s.name}</p>
                    <p className="text-xs">{s.short}</p>
                  </li>
                </Fragment>
              );
            })}
          </ol>
        </Card>
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {STEPS.map((s, i) => (
            <section key={s.name} data-testid={`help-step-${i + 1}`} className="flex flex-col rounded-lg border bg-white" style={{ borderColor: FLOW_TONES[s.tone].stroke }}>
              <header className="flex items-center gap-2 rounded-t-lg border-b px-3 py-2" style={{ background: FLOW_TONES[s.tone].fill, borderColor: FLOW_TONES[s.tone].stroke }}>
                <NavTile icon={s.icon} />
                <h2 className="text-sm font-semibold text-navy-900">Step {i + 1}: {s.name}</h2>
              </header>
              <ol className="list-decimal space-y-1 py-2 pl-8 pr-3 text-sm text-navy-700">
                {s.todo.map((t, n) => <li key={n}>{t}</li>)}
              </ol>
              <p className="px-3 pb-2 text-xs text-navy-600"><B>Result:</B> {s.result}</p>
              <div className="mt-auto px-3 pb-3">
                <AppLink to={s.page.to} data-plain className="btn btn-secondary h-7 px-2.5 text-xs" data-testid={`help-open-${i + 1}`}>Open {s.page.label}</AppLink>
              </div>
            </section>
          ))}
        </div>
        <div className="grid items-start gap-3 xl:grid-cols-2">
          <Card title="What usually causes confusion">
            <dl className="divide-y divide-navy-100 text-sm" data-testid="help-notes">
              {NOTES.map(([t, d]) => <div key={t} className="px-3 py-1.5"><dt className="font-semibold text-navy-900">{t}</dt><dd className="text-navy-600">{d}</dd></div>)}
            </dl>
          </Card>
          <Card title="Later changes">
            <dl className="divide-y divide-navy-100 text-sm" data-testid="help-later">
              {LATER.map(([t, d]) => <div key={t} className="px-3 py-1.5"><dt className="font-semibold text-navy-900">{t}</dt><dd className="text-navy-600">{d}</dd></div>)}
            </dl>
          </Card>
        </div>
        <Card title="What each page is for">
          <dl className="grid gap-x-4 px-3 py-1.5 text-sm md:grid-cols-2 xl:grid-cols-3" data-testid="help-pages">
            {PAGES.map(([t, d]) => <div key={t} className="py-1"><dt className="font-semibold text-navy-900">{t}</dt><dd className="text-navy-600">{d}</dd></div>)}
          </dl>
        </Card>
      </div>
    </>
  );
}
