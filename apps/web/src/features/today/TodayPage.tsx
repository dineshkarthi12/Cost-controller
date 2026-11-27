import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router';
import { AlertTriangle, BadgeCheck, CheckCircle2, ChevronRight, ClipboardList, FilePen, ListTodo, NotebookPen, PackageMinus, Ruler, Truck, type LucideIcon } from 'lucide-react';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { formatDate } from '../../lib/format';
import { tr } from '../../lib/i18n';
import { Badge, Card, ErrorState, LoadingBlock, cx } from '../../components/ui';
import { Page, PageHeader } from '../../components/layout/AppShell';

interface Item {
  id: string;
  title: string;
  detail?: string;
  link: string | null;
  projectId?: string | null;
  projectCode?: string | null;
  overdue?: boolean;
}
interface Section {
  key: 'approvals' | 'reports' | 'workReport' | 'deliveries' | 'verify' | 'drafts' | 'tasks' | 'lowStock';
  title: string;
  hint: string;
  items: Item[];
  total: number;
  link?: string;
}
interface Today {
  date: string;
  open: number;
  sections: Section[];
}

const ICON: Record<Section['key'], LucideIcon> = { approvals: BadgeCheck, reports: NotebookPen, workReport: ClipboardList, deliveries: Truck, verify: Ruler, drafts: FilePen, tasks: ListTodo, lowStock: PackageMinus };
const DONE_TEXT: Record<Section['key'], string> = {
  approvals: 'Nothing waiting for you',
  reports: 'All of today’s site reports are in',
  workReport: 'Today’s report is submitted',
  deliveries: 'No delivery due',
  verify: 'Nothing to verify',
  drafts: 'No drafts left',
  tasks: 'No task due',
  lowStock: 'Stock is above the reorder levels',
};

/** One list of what to do today, built from the user's roles, across their projects. */
export function TodayPage() {
  const { me } = useAuth();
  const q = useQuery({ queryKey: ['p', 'today'], queryFn: () => api.get<Today>('/today'), refetchInterval: 120_000 });
  const firstName = me?.user.name.split(' ')[0] ?? '';
  const sections = q.data?.sections ?? [];
  const todo = sections.filter((s) => s.total > 0);
  const done = sections.filter((s) => s.total === 0);
  return (
    <Page className="max-w-4xl">
      <PageHeader
        title={`${tr('Today')}${firstName ? ` · ${firstName}` : ''}`}
        subtitle={q.data ? `${formatDate(q.data.date, { weekday: 'long', day: '2-digit', month: 'short', year: 'numeric' })} · ${tr(q.data.open ? `${q.data.open} thing${q.data.open === 1 ? '' : 's'} to do` : 'All done for today')}` : 'What you have to do today'}
      />
      {q.isLoading ? (
        <LoadingBlock rows={6} />
      ) : q.error ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : (
        <div className="space-y-3">
          {!todo.length && (
            <Card>
              <div className="flex items-center gap-3 py-2">
                <CheckCircle2 className="h-8 w-8 text-emerald-600" aria-hidden />
                <div>
                  <p className="font-semibold text-ink">{tr('Nothing pending')}</p>
                  <p className="text-sm text-muted">{tr('Approvals, reports, deliveries and tasks are all up to date.')}</p>
                </div>
              </div>
            </Card>
          )}
          {todo.map((s) => (
            <SectionCard key={s.key} s={s} />
          ))}
          {!!done.length && (
            <Card>
              <ul className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
                {done.map((s) => (
                  <li key={s.key} className="flex items-center gap-2 text-sm text-muted">
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden />
                    {tr(DONE_TEXT[s.key])}
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      )}
    </Page>
  );
}

function SectionCard({ s }: { s: Section }) {
  const { projectId, setProjectId } = useAuth();
  const navigate = useNavigate();
  const Icon = ICON[s.key];
  const late = s.items.filter((i) => i.overdue).length;
  // Items of another project switch to it first, as the pages work on the current project.
  const open = (i: Item) => {
    if (!i.link) return;
    if (i.projectId && i.projectId !== projectId) setProjectId(i.projectId);
    navigate(i.link);
  };
  return (
    <Card bodyClassName="p-0">
      <div className="flex items-start gap-3 border-b border-line px-4 py-3">
        <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-navy-800/5 text-navy-800">
          <Icon className="h-4 w-4" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="flex flex-wrap items-center gap-2 font-semibold text-ink">
            {tr(s.title)}
            <Badge tone={late ? 'danger' : 'info'}>{s.total}</Badge>
            {late > 0 && <Badge tone="danger">{tr(`${late} late`)}</Badge>}
          </h2>
          <p className="text-xs text-muted">{tr(s.hint)}</p>
        </div>
        {s.link && (
          <Link to={s.link} className="shrink-0 text-xs font-medium whitespace-nowrap text-brand-600 hover:underline">
            {tr('See all')}
          </Link>
        )}
      </div>
      <ul className="divide-y divide-line">
        {s.items.map((i) => (
          <li key={i.id}>
            <button type="button" disabled={!i.link} onClick={() => open(i)} className={cx('flex w-full items-center gap-3 px-4 py-2.5 text-start', i.link ? 'hover:bg-slate-50' : 'cursor-default')}>
              {i.overdue ? <AlertTriangle className="h-4 w-4 shrink-0 text-red-500" aria-label={tr('Late')} /> : <span className="h-4 w-4 shrink-0" />}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm text-ink">{tr(i.title)}</span>
                {(i.detail || i.projectCode) && (
                  <span className={cx('block truncate text-xs', i.overdue ? 'text-red-600' : 'text-muted')}>
                    {[i.projectCode, i.detail && tr(i.detail)].filter(Boolean).join(' · ')}
                  </span>
                )}
              </span>
              {i.link && <ChevronRight className="h-4 w-4 shrink-0 text-muted" aria-hidden />}
            </button>
          </li>
        ))}
      </ul>
      {s.total > s.items.length && <p className="border-t border-line px-4 py-2 text-xs text-muted">{tr(`and ${s.total - s.items.length} more`)}</p>}
    </Card>
  );
}
