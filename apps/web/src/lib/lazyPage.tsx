import { lazy, Suspense, type ComponentProps, type ComponentType, type ReactNode } from 'react';
import { LoadingBlock } from '../components/ui';

const RELOAD_KEY = 'toprock:chunk-reload';

/**
 * Loads a module's chunk; if it is gone (the app was redeployed while this tab was open),
 * reloads the page once so the browser picks up the new build instead of showing a blank page.
 */
async function loadWithReload<M>(load: () => Promise<M>): Promise<M> {
  try {
    const mod = await load();
    try { sessionStorage.removeItem(RELOAD_KEY); } catch { /* storage unavailable */ }
    return mod;
  } catch (err) {
    let reloaded = false;
    try { reloaded = sessionStorage.getItem(RELOAD_KEY) === '1'; } catch { /* storage unavailable */ }
    if (!reloaded && typeof window !== 'undefined') {
      try { sessionStorage.setItem(RELOAD_KEY, '1'); } catch { /* storage unavailable */ }
      window.location.reload();
      return new Promise<M>(() => {});
    }
    throw err;
  }
}

/**
 * A component whose code is downloaded only when it is first shown, so the first page
 * does not wait for every module of the app. Use it exactly like the original component.
 */
export function lazyNamed<M extends Record<string, unknown>, K extends keyof M & string>(
  load: () => Promise<M>,
  name: K,
  fallback: ReactNode = <LoadingBlock rows={6} />,
): M[K] {
  type C = M[K] & ComponentType<any>;
  const Lazy = lazy(async () => ({ default: (await loadWithReload(load))[name] as C }));
  function LazyPage(props: ComponentProps<C>) {
    return (
      <Suspense fallback={fallback}>
        <Lazy {...props} />
      </Suspense>
    );
  }
  LazyPage.displayName = `Lazy(${name})`;
  return LazyPage as unknown as M[K];
}
