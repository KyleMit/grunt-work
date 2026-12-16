import { useCallback, useSyncExternalStore } from 'react';

export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const mql = window.matchMedia(query);
      mql.addEventListener('change', onChange);
      return () => mql.removeEventListener('change', onChange);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

export const DESKTOP_QUERY = '(min-width: 960px)';

export type Route = 'lineups' | 'pokemon' | 'settings';
export const ROUTE_PATHS: Record<Route, string> = { lineups: '/', pokemon: '/pokemon', settings: '/settings' };

const routeOf = (pathname: string): Route =>
  pathname.startsWith('/pokemon') ? 'pokemon' : pathname.startsWith('/settings') ? 'settings' : 'lineups';

function subscribeLocation(onChange: () => void) {
  window.addEventListener('popstate', onChange);
  window.addEventListener('hashchange', onChange);
  return () => {
    window.removeEventListener('popstate', onChange);
    window.removeEventListener('hashchange', onChange);
  };
}

export function useRoute(): Route {
  return useSyncExternalStore(subscribeLocation, () => routeOf(window.location.pathname), () => 'lineups');
}

export function navigate(path: string) {
  if (path === window.location.pathname + window.location.hash) return;
  window.history.pushState(null, '', path);
  window.dispatchEvent(new PopStateEvent('popstate'));
  window.scrollTo({ top: 0 });
}

/** The rocket id in the URL hash (#ghost-type-male-grunt), so an open rocket can be linked. */
export function useHashId(): [string | null, (id: string | null) => void] {
  const id = useSyncExternalStore(
    subscribeLocation,
    () => decodeURIComponent(window.location.hash.slice(1)) || null,
    () => null,
  );
  const set = useCallback((next: string | null) => {
    const url = window.location.pathname + window.location.search + (next ? `#${encodeURIComponent(next)}` : '');
    window.history.replaceState(null, '', url);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, []);
  return [id, set];
}

export function usePrefersReducedMotion(): boolean {
  return useMediaQuery('(prefers-reduced-motion: reduce)');
}
