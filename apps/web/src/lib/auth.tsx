import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, setUnauthorizedHandler } from './api';
import type { AccessReason } from '@toprock/shared';

export interface MeProject {
  id: string;
  code: string;
  name: string;
  status: string;
  currency: string;
  isDemo: boolean;
  location: string | null;
  clientId?: string | null;
}

export interface Me {
  user: { id: string; name: string; email: string; designation: string | null; department: string | null; mfaEnabled: boolean; employeeId: string | null };
  org: {
    id: string;
    name: string;
    code: string;
    baseCurrency: string;
    isDemo: boolean;
    /** TRIAL (signed up on its own) | STANDARD */
    plan?: string;
    trialEndsAt?: string | null;
    /** Changes when the company logo does; null = no logo uploaded. */
    logoVersion?: number | null;
    billingCycle?: string | null;
    subscriptionStatus?: string | null;
    currentPeriodEnd?: string | null;
    /** FULL, or READ_ONLY once the trial or paid plan has ended (view and download only). */
    access?: { mode: 'FULL' | 'READ_ONLY'; reason: AccessReason; until: string | null };
  };
  projects: MeProject[];
  /** Where this person last worked (else the first active project): opened when nothing is remembered. */
  defaultProjectId?: string | null;
  permissions: string[];
  roles: string[];
  visibleModules: string[];
  /** Sidebar of the user's roles; null = every module they may open. */
  menuModules: string[] | null;
  whatsappContacts?: Array<{ name: string; role: string; phone: string }>;
  /** Runs the service (PLATFORM_ADMIN_EMAILS): may open the platform console. */
  platformAdmin?: boolean;
  /** The person's role requires two-step sign-in and it is not set up yet: only My account opens. */
  mfaEnrolmentRequired?: boolean;
}

interface AuthState {
  me: Me | null;
  loading: boolean;
  project: MeProject | null;
  projectId: string | null;
  setProjectId: (id: string) => void;
  can: (perm: string | null | undefined) => boolean;
  refresh: () => Promise<unknown>;
  logout: () => Promise<void>;
}

const Ctx = createContext<AuthState | null>(null);
const KEY = 'tr.project';

function readStored() {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [projectId, setProjectIdState] = useState<string | null>(readStored());
  const meQuery = useQuery({
    queryKey: ['me', projectId],
    queryFn: () => api.get<Me>('/auth/me', { projectId: projectId ?? undefined }),
    retry: false,
    staleTime: 60_000,
    // Keep the previous profile while refetching for another project, so the shell does not flash.
    placeholderData: (prev) => prev,
  });
  const me = meQuery.isError ? null : (meQuery.data ?? null);
  // Resolved synchronously so pages never request project data with an empty id.
  const effectiveId = me ? (me.projects.some((p) => p.id === projectId) ? projectId : (me.defaultProjectId ?? me.projects[0]?.id ?? null)) : null;

  useEffect(() => {
    if (me && effectiveId !== projectId) setProjectIdState(effectiveId);
  }, [me, effectiveId, projectId]);

  const setProjectId = useCallback(
    (id: string) => {
      try {
        localStorage.setItem(KEY, id);
      } catch {
        /* storage unavailable */
      }
      setProjectIdState(id);
      // Project-scoped data must never leak between projects in the cache.
      qc.removeQueries({ predicate: (q) => q.queryKey[0] === 'p' });
    },
    [qc],
  );

  useEffect(() => {
    setUnauthorizedHandler(() => {
      qc.setQueryData(['me', projectId], undefined);
      void qc.invalidateQueries({ queryKey: ['me'] });
    });
  }, [qc, projectId]);

  const value = useMemo<AuthState>(() => {
    const perms = new Set(me?.permissions ?? []);
    return {
      me,
      loading: meQuery.isLoading,
      project: me?.projects.find((p) => p.id === effectiveId) ?? null,
      projectId: effectiveId,
      setProjectId,
      can: (perm) => !perm || perms.has(perm),
      refresh: () => meQuery.refetch(),
      logout: async () => {
        await api.post('/auth/logout').catch(() => undefined);
        // Lists cached for offline forms belong to this user: drop them at sign-out.
        navigator.serviceWorker?.controller?.postMessage('clear-api');
        qc.clear();
        window.location.href = '/login';
      },
    };
  }, [me, meQuery, effectiveId, setProjectId, qc]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const c = useContext(Ctx);
  if (!c) throw new Error('useAuth outside AuthProvider');
  return c;
}

/** Current project id — pages under the shell can rely on it being set. */
export function useProjectId(): string {
  const { projectId } = useAuth();
  return projectId ?? '';
}
