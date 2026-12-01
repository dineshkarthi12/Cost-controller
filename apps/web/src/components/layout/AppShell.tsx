import { useEffect, useMemo, useRef, useState, type ReactNode, useCallback } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate, type LinkProps } from 'react-router';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import * as Popover from '@radix-ui/react-popover';
import { toast } from 'sonner';
import { Bell, Building2, Camera, ChevronDown, CreditCard, ChevronsLeft, ChevronsRight, Home, Languages, LogOut, Menu as MenuIcon, MoreHorizontal, Search, ShieldCheck, Stamp, Sunrise, User, WifiOff, X } from 'lucide-react';
import { MODULES, MODULE_GROUPS, PRODUCT_NAME, type ModuleDef } from '@toprock/shared';
import { useAuth } from '../../lib/auth';
import { api, type Paged } from '../../lib/api';
import { useOnline, useUploadQueue } from '../../lib/offline';
import { onOutboxSent, removeOutboxItem, retryOutboxItem, useOutbox } from '../../lib/outbox';
import { relativeTime } from '../../lib/format';
import { ModuleIcon } from '../../lib/icons';
import { LANGS, setLang, tr, trNode, useLang } from '../../lib/i18n';
import { CompanyLogo } from './Brand';
import { Badge, Button, Dialog, EmptyState, IconButton, Menu, cx } from '../ui';

const COLLAPSE_KEY = 'tr.sidebarCollapsed';

/** Modules the user may open (organisation's visible modules × permissions). */
function useAllowedModules(): ModuleDef[] {
  const { me, can } = useAuth();
  return useMemo(() => MODULES.filter((m) => (me?.visibleModules ?? []).includes(m.key) || m.key === 'dashboard' || m.key === 'settings').filter((m) => can(m.permission) || !!m.anyPermission?.some((p) => can(p))), [me, can]);
}

/**
 * Whether the signed-in person may open a page. False only for a page that belongs to a module their roles cannot
 * open (or that the company has hidden); pages outside any module are always allowed.
 */
export function useCanOpen() {
  const allowed = useAllowedModules();
  return useCallback(
    (to: string) => {
      const path = to.split(/[?#]/)[0];
      const owner = MODULES.filter((m) => m.path !== '/' && (path === m.path || path.startsWith(`${m.path}/`))).sort((a, b) => b.path.length - a.path.length)[0];
      return !owner || allowed.some((m) => m.key === owner.key);
    },
    [allowed],
  );
}

/** A link that turns into plain text when the person cannot open its page (no click into a "no permission" screen). */
export function GuardedLink({ to, children, className, ...rest }: LinkProps & { to: string }) {
  const canOpen = useCanOpen();
  if (canOpen(to)) return <Link to={to} className={className} {...rest}>{children}</Link>;
  return <span className={cx(className, 'cursor-default hover:bg-transparent hover:no-underline')}>{children}</span>;
}

/** The sidebar: the allowed modules that belong to the user's roles' menus (their own work). */
function useVisibleModules(): ModuleDef[] {
  const { me } = useAuth();
  const allowed = useAllowedModules();
  return useMemo(() => (me?.menuModules ? allowed.filter((m) => me.menuModules!.includes(m.key)) : allowed), [allowed, me]);
}

function Logo({ compact }: { compact?: boolean }) {
  const { me } = useAuth();
  const org = me?.org ?? { name: PRODUCT_NAME };
  return (
    <Link to="/" className="flex min-w-0 items-center gap-2" aria-label={`${org.name} — ${tr('Dashboard')}`}>
      <CompanyLogo org={org} compact={compact} />
    </Link>
  );
}

function SidebarNav({ collapsed, onNavigate }: { collapsed: boolean; onNavigate?: () => void }) {
  const modules = useVisibleModules();
  return (
    <nav className="flex-1 overflow-y-auto px-2 py-2" aria-label={tr('Main navigation')}>
      {MODULE_GROUPS.map((g) => {
        const items = modules.filter((m) => m.group === g);
        if (!items.length) return null;
        return (
          <div key={g} className="mb-2.5">
            {!collapsed && <p className="truncate px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-blue-200/60">{tr(g)}</p>}
            <ul className="space-y-0.5">
              {items.map((m) => (
                <li key={m.key}>
                  <NavLink
                    to={m.path}
                    end={m.path === '/'}
                    onClick={onNavigate}
                    title={tr(m.label)}
                    className={({ isActive }) => cx('group flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[13px] font-medium transition-colors', isActive ? 'bg-brand-600 text-white shadow-sm' : 'text-blue-100/85 hover:bg-white/10 hover:text-white', collapsed && 'justify-center px-2')}
                  >
                    <ModuleIcon name={m.icon} className="h-4 w-4 shrink-0" />
                    {!collapsed && <span className="truncate">{tr(m.navLabel ?? m.label)}</span>}
                  </NavLink>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </nav>
  );
}

function ProjectSwitcher() {
  const { me, projectId, setProjectId } = useAuth();
  const navigate = useNavigate();
  if (!me?.projects.length) return null;
  return (
    <label className="relative flex min-w-0 items-center">
      <span className="sr-only">{tr('Current project')}</span>
      <select
        value={projectId ?? ''}
        onChange={(e) => {
          if (e.target.value === projectId) return; // picking the current project again changes nothing
          setProjectId(e.target.value);
          navigate('/');
        }}
        className="h-9 w-full min-w-0 max-w-[260px] appearance-none truncate rounded-lg border border-line bg-white py-1.5 ps-3 pe-8 text-sm font-medium text-ink focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100"
      >
        {me.projects.map((p) => (
          <option key={p.id} value={p.id}>
            {p.code} · {p.name}
          </option>
        ))}
      </select>
      <ChevronDown className="pointer-events-none absolute end-2.5 h-4 w-4 text-muted" aria-hidden />
    </label>
  );
}

interface SearchHit {
  type: string;
  label: string;
  status?: string | null;
  link: string;
  projectId: string | null;
}

function GlobalSearch({ autoFocus, onDone }: { autoFocus?: boolean; onDone?: () => void }) {
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  const [open, setOpen] = useState(false);
  const { projectId, setProjectId } = useAuth();
  const navigate = useNavigate();
  useEffect(() => {
    const t = setTimeout(() => setDebounced(q), 250);
    return () => clearTimeout(t);
  }, [q]);
  const res = useQuery({ queryKey: ['search', debounced], queryFn: () => api.get<SearchHit[]>('/search', { q: debounced }), enabled: debounced.length >= 2 });
  const go = (h: SearchHit) => {
    if (h.projectId && h.projectId !== projectId) setProjectId(h.projectId);
    navigate(h.link);
    setOpen(false);
    setQ('');
    onDone?.();
  };
  return (
    <Popover.Root open={open && debounced.length >= 2} onOpenChange={setOpen}>
      <Popover.Anchor asChild>
        <div className="relative w-full">
          <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
          <input
            type="search"
            value={q}
            autoFocus={autoFocus}
            onChange={(e) => {
              setQ(e.target.value);
              setOpen(true);
            }}
            onKeyDown={(e) => e.key === 'Enter' && res.data?.[0] && go(res.data[0])}
            placeholder={tr('Search documents, projects, suppliers…')}
            aria-label={tr('Global search')}
            className="h-9 w-full rounded-lg border border-line bg-slate-50 ps-9 pe-3 text-sm focus:border-brand-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-100"
          />
        </div>
      </Popover.Anchor>
      <Popover.Portal>
        <Popover.Content align="start" sideOffset={6} onOpenAutoFocus={(e) => e.preventDefault()} className="z-50 max-h-96 w-[min(560px,calc(100vw-2rem))] overflow-y-auto rounded-lg border border-line bg-white p-1 shadow-lg">
          {res.isLoading && <p className="p-3 text-sm text-muted">Searching…</p>}
          {res.data?.length === 0 && <p className="p-3 text-sm text-muted">No matches for “{debounced}”.</p>}
          {res.data?.map((h, i) => (
            <button key={i} onClick={() => go(h)} className="flex w-full items-center justify-between gap-3 rounded-md px-3 py-2 text-start text-sm hover:bg-slate-50">
              <span className="min-w-0">
                <span className="block truncate font-medium text-ink">{h.label}</span>
                <span className="text-xs text-muted">{h.type}</span>
              </span>
              {h.status && <Badge>{h.status}</Badge>}
            </button>
          ))}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

interface NotificationRow {
  id: string;
  title: string;
  body: string | null;
  link: string | null;
  readAt: string | null;
  createdAt: string;
  type: string;
  projectId: string | null;
}

function NotificationBell() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { projectId, setProjectId } = useAuth();
  const q = useQuery({ queryKey: ['notifications', 'bell'], queryFn: () => api.get<Paged<NotificationRow> & { unread: number; unreadAction?: number }>('/notifications', { pageSize: 8 }), refetchInterval: 60_000 });
  const read = useMutation({ mutationFn: (id: string) => api.post(`/notifications/${id}/read`), onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }) });
  const readAll = useMutation({ mutationFn: () => api.post('/notifications/read-all'), onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }) });
  const unread = q.data?.unread ?? 0;
  // The badge counts alerts that need action; information-only alerts are listed but do not add to it.
  const needAction = q.data?.unreadAction ?? unread;
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button className="relative inline-flex h-9 w-9 items-center justify-center rounded-lg text-muted hover:bg-slate-100 hover:text-ink">
          <span className="sr-only">{`Notifications${needAction ? `, ${needAction} need action` : unread ? `, ${unread} unread` : ''}`}</span>
          <Bell className="h-5 w-5" aria-hidden="true" />
          {needAction > 0 ? (
            <span aria-hidden="true" className="absolute end-1 top-1 min-w-[18px] rounded-full bg-red-600 px-1 text-[10px] font-semibold leading-[18px] text-white">{needAction > 99 ? '99+' : needAction}</span>
          ) : unread > 0 ? (
            <span aria-hidden="true" className="absolute end-1.5 top-1.5 h-2 w-2 rounded-full bg-brand-500" />
          ) : null}
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={8} className="z-50 w-[min(380px,calc(100vw-1.5rem))] rounded-xl border border-line bg-white shadow-xl">
          <div className="flex items-center justify-between border-b border-line px-4 py-3">
            <p className="text-sm font-semibold">{tr('Notifications')}</p>
            <button className="text-xs font-medium text-brand-600 hover:underline disabled:opacity-50" disabled={!unread} onClick={() => readAll.mutate()}>
              {tr('Mark all read')}
            </button>
          </div>
          <ul className="max-h-96 overflow-y-auto">
            {q.data?.items.length === 0 && <li className="p-6 text-center text-sm text-muted">{tr('You’re all caught up.')}</li>}
            {q.data?.items.map((n) => (
              <li key={n.id}>
                <button
                  className={cx('flex w-full gap-3 px-4 py-3 text-start hover:bg-slate-50', !n.readAt && 'bg-brand-50/50')}
                  onClick={() => {
                    if (!n.readAt) read.mutate(n.id);
                    if (n.projectId && n.projectId !== projectId) setProjectId(n.projectId);
                    if (n.link) navigate(n.link);
                  }}
                >
                  <span className={cx('mt-1.5 h-2 w-2 shrink-0 rounded-full', n.readAt ? 'bg-transparent' : 'bg-brand-600')} aria-hidden />
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-ink">{n.title}</span>
                    {n.body && <span className="line-clamp-2 block text-xs text-muted">{n.body}</span>}
                    <span className="text-[11px] text-slate-500">{relativeTime(n.createdAt)}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <Link to="/notifications" className="block border-t border-line px-4 py-2.5 text-center text-sm font-medium text-brand-600 hover:bg-slate-50">
            {tr('View all')}
          </Link>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function UserMenu() {
  const { me, logout } = useAuth();
  const lang = useLang();
  const navigate = useNavigate();
  if (!me) return null;
  const initials = me.user.name
    .split(' ')
    .map((p) => p[0])
    .slice(0, 2)
    .join('');
  return (
    <Menu
      trigger={
        <button className="flex items-center gap-2 rounded-lg px-1.5 py-1 hover:bg-slate-100">
          <span className="sr-only">Account menu: </span>
          <span aria-hidden="true" className="flex h-8 w-8 items-center justify-center rounded-full bg-navy-800 text-xs font-semibold text-white">{initials}</span>
          <span className="hidden text-start leading-tight lg:block">
            <span className="block text-sm font-medium text-ink">{me.user.name}</span>
            <span className="block text-xs text-muted">{me.user.designation ?? me.roles[0]}</span>
          </span>
          <ChevronDown className="hidden h-4 w-4 text-muted lg:block" />
        </button>
      }
      items={[
        { label: 'My profile & security', icon: <User className="h-4 w-4" />, onSelect: () => navigate('/account') },
        { label: 'My approvals', icon: <Stamp className="h-4 w-4" />, onSelect: () => navigate('/approvals') },
        ...(me.org.plan && me.org.plan !== 'STANDARD' ? [{ label: 'Plan & billing', icon: <CreditCard className="h-4 w-4" />, onSelect: () => navigate('/subscription') }] : []),
        ...(me.platformAdmin ? [{ label: 'Platform console', icon: <Building2 className="h-4 w-4" />, onSelect: () => navigate('/platform') }] : []),
        ...LANGS.filter((l) => l.value !== lang).map((l) => ({ label: <span lang={l.value} translate="no">{l.label}</span>, icon: <Languages className="h-4 w-4" />, onSelect: () => void setLang(l.value) })),
        'separator',
        { label: 'Sign out', icon: <LogOut className="h-4 w-4" />, onSelect: () => void logout(), danger: true },
      ]}
    />
  );
}

/** Forms saved offline, waiting to be sent: retry or remove the ones the server refused. */
function OutboxDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const items = useOutbox();
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Saved on this device" description="These forms were filled in without a connection. They are sent automatically when the connection returns.">
      {items.length === 0 ? (
        <p className="text-sm text-muted">{tr('Nothing waiting.')}</p>
      ) : (
        <ul className="divide-y divide-line">
          {items.map((i) => (
            <li key={i.id} className="flex items-start justify-between gap-3 py-2 text-sm">
              <span>
                <span className="font-medium">{i.label}</span>
                <span className="block text-xs text-muted">{i.status === 'failed' ? `Not accepted: ${i.error}` : i.status === 'sending' ? 'Sending…' : `Waiting since ${relativeTime(i.createdAt)}`}</span>
              </span>
              <span className="flex shrink-0 gap-1">
                {i.status === 'failed' && <Button size="sm" variant="outline" onClick={() => retryOutboxItem(i.id)}>Retry</Button>}
                <Button size="sm" variant="ghost" className="text-red-600" onClick={() => removeOutboxItem(i.id)}>Remove</Button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}

function StatusStrip() {
  const online = useOnline();
  const queue = useUploadQueue();
  const pending = queue.filter((q) => q.status !== 'uploaded').length;
  const outbox = useOutbox();
  const [showOutbox, setShowOutbox] = useState(false);
  const qc = useQueryClient();
  useEffect(
    () =>
      onOutboxSent((item, rec) => {
        toast.success(`Sent: ${item.label}${rec.number ? ` (${rec.number})` : ''}`);
        void qc.invalidateQueries({ queryKey: ['p'] });
      }),
    [qc],
  );
  const failed = outbox.filter((i) => i.status === 'failed').length;
  const { project, me, can } = useAuth();
  const access = me?.org.access;
  const trialDays = access?.reason === 'TRIAL' && access.until ? Math.ceil((new Date(access.until).getTime() - Date.now()) / 86_400_000) : null;
  const planLink = (
    <Link to="/subscription" className="ms-2 font-semibold underline">
      {tr(can('settings.manage') ? 'Choose a plan' : 'See plan')}
    </Link>
  );
  return (
    <>
      {trialDays !== null && (
        <div className={cx('px-4 py-1.5 text-center text-xs font-medium', trialDays > 3 ? 'bg-brand-50 text-brand-600' : 'bg-amber-50 text-amber-900')} role="note">
          {`Free trial: ${trialDays} day${trialDays === 1 ? '' : 's'} left`}
          {planLink}
        </div>
      )}
      {access?.mode === 'READ_ONLY' && (
        <div className="bg-red-50 px-4 py-1.5 text-center text-xs font-medium text-red-800" role="alert">
          {access.reason === 'TRIAL_ENDED' ? 'Your free trial has ended. You can view and download everything, but not add or change records.' : 'Your plan has ended. You can view and download everything, but not add or change records.'}
          {can('settings.manage') ? planLink : <span className="ms-1">{tr('Ask your administrator to choose a plan.')}</span>}
        </div>
      )}
      {access?.reason === 'PAYMENT_DUE' && (
        <div className="bg-amber-50 px-4 py-1.5 text-center text-xs font-medium text-amber-900" role="alert">
          {'The last plan payment did not go through. Razorpay will try again; update your payment method if it keeps failing.'}
          {planLink}
        </div>
      )}
      {project?.isDemo && (
        <div className="bg-amber-50 px-4 py-1.5 text-center text-xs font-medium text-amber-900" role="note">
          <ShieldCheck className="me-1 inline h-3.5 w-3.5" aria-hidden />
          DEMO DATA — figures in this project are sample data for evaluation, not real project records.
        </div>
      )}
      {(!online || pending > 0 || outbox.length > 0) && (
        <div className={cx('px-4 py-1.5 text-center text-xs font-medium', online ? 'bg-sky-50 text-sky-800' : 'bg-slate-800 text-white')} role="status">
          {!online && (
            <>
              <WifiOff className="me-1 inline h-3.5 w-3.5" aria-hidden /> You are offline. Site forms you save are kept on this device and sent when you reconnect.
            </>
          )}
          {pending > 0 && (
            <Link to="/evidence?tab=queue" className="ms-2 underline">
              {pending} photo upload(s) pending synchronisation
            </Link>
          )}
          {outbox.length > 0 && (
            <button type="button" className={cx('ms-2 underline', failed > 0 && 'font-semibold')} onClick={() => setShowOutbox(true)}>
              {outbox.length} form(s) waiting to be sent{failed ? ` · ${failed} need attention` : ''}
            </button>
          )}
        </div>
      )}
      {showOutbox && <OutboxDialog open={showOutbox} onOpenChange={setShowOutbox} />}
    </>
  );
}

function MobileBottomNav({ onMore }: { onMore: () => void }) {
  const { can } = useAuth();
  const menu = useVisibleModules();
  // Third button: photo capture for site roles, else the first module of the person's own work.
  const own = menu.find((m) => !['today', 'dashboard', 'projects', 'approvals', 'tasks', 'notifications', 'team'].includes(m.key));
  const item = (to: string, label: string, icon: ReactNode) => (
    <NavLink to={to} end={to === '/'} className={({ isActive }) => cx('flex flex-1 flex-col items-center gap-0.5 py-2 text-[11px] font-medium', isActive ? 'text-navy-800' : 'text-muted')}>
      {icon}
      {tr(label)}
    </NavLink>
  );
  return (
    <nav className="safe-bottom fixed inset-x-0 bottom-0 z-40 flex items-end border-t border-line bg-white/95 backdrop-blur lg:hidden" aria-label={tr('Quick navigation')}>
      {item('/', 'Home', <Home className="h-5 w-5" />)}
      {item('/today', 'Today', <Sunrise className="h-5 w-5" />)}
      {can('evidence.manage') ? (
        <NavLink to="/evidence?capture=1" className="-mt-5 flex flex-1 flex-col items-center gap-0.5 pb-2 text-[11px] font-medium text-navy-800" aria-label={tr('Capture site photo')}>
          <span className="flex h-12 w-12 items-center justify-center rounded-full bg-brand-600 text-white shadow-lg ring-4 ring-white">
            <Camera className="h-5 w-5" />
          </span>
          {tr('Capture')}
        </NavLink>
      ) : own ? (
        item(own.path, own.navLabel ?? own.label, <ModuleIcon name={own.icon} className="h-5 w-5" />)
      ) : null}
      {item('/approvals', 'Approvals', <Stamp className="h-5 w-5" />)}
      <button onClick={onMore} className="flex flex-1 flex-col items-center gap-0.5 py-2 text-[11px] font-medium text-muted">
        <MoreHorizontal className="h-5 w-5" />
        {tr('More')}
      </button>
    </nav>
  );
}

/** Routes that work without a current project. Everything else needs one. */
const PROJECTLESS = ['/', '/projects', '/account', '/subscription', '/platform', '/notifications', '/approvals', '/admin', '/materials'];
/** Under a projectless prefix but still project data. Materials, units and parties are organisation-wide, and the client must exist before the first project. */
const NEEDS_PROJECT = ['/materials/stores'];

function ProjectGate({ children }: { children: ReactNode }) {
  const { me, projectId } = useAuth();
  const { pathname } = useLocation();
  const under = (p: string) => (p === '/' ? pathname === '/' : pathname === p || pathname.startsWith(`${p}/`));
  const free = PROJECTLESS.some(under) && !NEEDS_PROJECT.some(under);
  if (free || projectId || !me) return <>{children}</>;
  return (
    <Page>
      <EmptyState title="No project assigned" description="You are not a member of any active project yet. Ask a project manager or administrator to add you to a project." />
    </Page>
  );
}

export function AppShell() {
  const { me } = useAuth();
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem(COLLAPSE_KEY) === '1';
    } catch {
      return false;
    }
  });
  // A record side panel asks for the narrow menu while it is open (not saved as the user's choice).
  const [peek, setPeek] = useState(false);
  useEffect(() => {
    const on = (e: Event) => setPeek(Boolean((e as CustomEvent<boolean>).detail));
    window.addEventListener('toprock:peek', on);
    return () => window.removeEventListener('toprock:peek', on);
  }, []);
  const rail = collapsed || peek;
  const [drawer, setDrawer] = useState(false);
  const [mobileSearch, setMobileSearch] = useState(false);
  const location = useLocation();
  const mainRef = useRef<HTMLElement>(null);
  useEffect(() => {
    setDrawer(false);
    mainRef.current?.scrollTo({ top: 0 });
  }, [location.pathname]);
  const toggle = () => {
    setCollapsed((c) => {
      try {
        localStorage.setItem(COLLAPSE_KEY, c ? '0' : '1');
      } catch {
        /* ignore */
      }
      return !c;
    });
  };

  return (
    <div className="flex h-full">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:start-2 focus:top-2 focus:z-50 focus:rounded focus:bg-white focus:px-3 focus:py-2">
        Skip to content
      </a>
      {/* Desktop sidebar */}
      <aside className={cx('hidden shrink-0 flex-col bg-navy-900 lg:flex', rail ? 'w-[64px]' : 'w-52')}>
        <div className={cx('flex items-center justify-center bg-white', rail ? 'h-16 px-2' : 'h-[76px] px-3 pt-2')}>
          <Logo compact={rail} />
        </div>
        {/* Under an uploaded logo, the product's name (without a logo it is already beside the company name). */}
        {!rail && !!me?.org.logoVersion && <p className="border-b border-navy-950 bg-white px-3 pt-1 pb-2 text-center text-[9px] font-semibold uppercase leading-tight tracking-wider text-navy-700">{PRODUCT_NAME}</p>}
        <SidebarNav collapsed={rail} />
        <button onClick={toggle} className="flex items-center justify-center gap-2 border-t border-white/10 py-3 text-xs text-blue-100/70 hover:text-white" aria-label={tr(rail ? 'Expand sidebar' : 'Collapse sidebar')}>
          {rail ? <ChevronsRight className="h-4 w-4" /> : <ChevronsLeft className="h-4 w-4" />}
          {!rail && tr('Collapse')}
        </button>
      </aside>

      {/* Mobile / tablet drawer */}
      {drawer && (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
          <div className="absolute inset-0 bg-navy-950/50" onClick={() => setDrawer(false)} />
          <aside className="absolute inset-y-0 start-0 flex w-[min(232px,78vw)] flex-col bg-navy-900 shadow-xl">
            <div className="flex h-[72px] items-center justify-between border-b border-navy-950 bg-white px-3">
              <Logo />
              <IconButton label="Close navigation" onClick={() => setDrawer(false)}>
                <X className="h-5 w-5" />
              </IconButton>
            </div>
            <SidebarNav collapsed={false} onNavigate={() => setDrawer(false)} />
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 border-b border-line bg-white">
          <div className="flex h-16 items-center gap-2 px-3 sm:px-4 lg:gap-4 lg:px-6">
            <IconButton label="Open navigation" className="lg:hidden" onClick={() => setDrawer(true)}>
              <MenuIcon className="h-5 w-5" />
            </IconButton>
            <div className="lg:hidden">
              <CompanyLogo org={me?.org ?? { name: PRODUCT_NAME }} compact />
            </div>
            <div className="min-w-0 flex-1 sm:flex-none">
              <ProjectSwitcher />
            </div>
            <div className="hidden max-w-xl flex-1 md:block">
              <GlobalSearch />
            </div>
            <div className="ms-auto flex items-center gap-1">
              <IconButton label="Search" className="md:hidden" onClick={() => setMobileSearch(true)}>
                <Search className="h-5 w-5" />
              </IconButton>
              <NotificationBell />
              <UserMenu />
            </div>
          </div>
          {mobileSearch && (
            <div className="flex items-center gap-2 border-t border-line px-3 py-2 md:hidden">
              <GlobalSearch autoFocus onDone={() => setMobileSearch(false)} />
              <IconButton label="Close search" onClick={() => setMobileSearch(false)}>
                <X className="h-5 w-5" />
              </IconButton>
            </div>
          )}
          <StatusStrip />
        </header>
        <main id="main" ref={mainRef} className="aurora-bg flex-1 overflow-y-auto pb-24 lg:pb-8">
          <ProjectGate>
            <Outlet />
          </ProjectGate>
        </main>
      </div>
      <MobileBottomNav onMore={() => setDrawer(true)} />
    </div>
  );
}

export function PageHeader({ title, subtitle, actions, breadcrumbs }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; breadcrumbs?: Array<{ label: string; to?: string }> }) {
  return (
    <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        {breadcrumbs && (
          <nav aria-label="Breadcrumb" className="mb-1">
            <ol className="flex flex-wrap items-center gap-1 text-xs text-muted">
              {breadcrumbs.map((b, i) => (
                <li key={i} className="flex items-center gap-1">
                  {i > 0 && <span aria-hidden>/</span>}
                  {b.to ? (
                    <Link to={b.to} className="hover:text-ink hover:underline">
                      {tr(b.label)}
                    </Link>
                  ) : (
                    <span aria-current="page">{tr(b.label)}</span>
                  )}
                </li>
              ))}
            </ol>
          </nav>
        )}
        <h1 className="truncate text-xl font-semibold tracking-tight text-ink sm:text-2xl">{trNode(title)}</h1>
        {subtitle && <p className="mt-1 text-sm text-muted">{trNode(subtitle)}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Page({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx('mx-auto w-full max-w-[1600px] px-3 py-5 sm:px-4 lg:px-6', className)}>{children}</div>;
}
