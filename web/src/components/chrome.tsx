import type { MouseEvent, ReactNode } from 'react';
import { TYPES } from '../../../src/data/type-chart.ts';
import { navigate, ROUTE_PATHS, type Route } from '../hooks.ts';
import { capitalize } from '../model.ts';
import { SearchGlyph, TypeIcon } from './art.tsx';

function NavLink({ to, current, className, children }: { to: Route; current: Route; className: string; children: ReactNode }) {
  const href = ROUTE_PATHS[to];
  const onClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    navigate(href);
  };
  return (
    <a href={href} className={className} aria-current={to === current ? 'page' : undefined} onClick={onClick}>
      {children}
    </a>
  );
}

const ICONS: Record<Route, ReactNode> = {
  lineups: (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="4" width="18" height="6" rx="2" />
      <rect x="3" y="14" width="18" height="6" rx="2" />
    </svg>
  ),
  pokemon: (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h6M15 12h6" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  ),
  settings: (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
      <path d="M4 7h9M19 7h1M4 17h3M13 17h7" />
      <circle cx="16" cy="7" r="2.5" />
      <circle cx="10" cy="17" r="2.5" />
    </svg>
  ),
};

const LABELS: Record<Route, string> = { lineups: 'Lineups', pokemon: 'My Pokémon', settings: 'Settings' };
const ROUTES: Route[] = ['lineups', 'pokemon', 'settings'];

export function TabBar({ route }: { route: Route }) {
  return (
    <nav className="tabbar" aria-label="Main">
      {ROUTES.map((r) => (
        <NavLink key={r} to={r} current={route} className="tabbar__link">
          {ICONS[r]}
          {LABELS[r]}
        </NavLink>
      ))}
    </nav>
  );
}

export function TopNav({ route }: { route: Route }) {
  return (
    <nav className="topnav" aria-label="Main">
      <span className="topnav__brand">Grunt Work</span>
      {ROUTES.map((r) => (
        <NavLink key={r} to={r} current={route} className="topnav__link">
          {LABELS[r]}
        </NavLink>
      ))}
    </nav>
  );
}

export function Credits() {
  return (
    <p className="credits">
      Pokémon and Pokémon GO art © Niantic, Inc. and The Pokémon Company, via{' '}
      <a href="https://github.com/PokeMiners/pogo_assets">PokeMiners</a>. Species and moves from{' '}
      <a href="https://github.com/pvpoke/pvpoke">PvPoke</a>. Lineups from Leek Duck. A fan project, not affiliated with
      Niantic, Nintendo or The Pokémon Company.
    </p>
  );
}

export function SearchButton({ open, active, onClick }: { open: boolean; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      className="icon-button"
      data-active={open || active || undefined}
      aria-expanded={open}
      aria-label="Search and filter"
      onClick={onClick}
    >
      <SearchGlyph />
    </button>
  );
}

interface SearchPanelProps {
  query: string;
  onQuery: (q: string) => void;
  placeholder: string;
  label: string;
  /** Grunt type filter; omit to hide the type grid. */
  type?: string | null;
  onType?: (t: string | null) => void;
  /** Extra filter controls (e.g. chips). */
  children?: ReactNode;
  onClear?: () => void;
}

export function SearchPanel({ query, onQuery, placeholder, label, type, onType, children, onClear }: SearchPanelProps) {
  return (
    <div className="search-panel">
      <label className="search-field">
        <SearchGlyph />
        <input
          type="search"
          value={query}
          onChange={(e) => onQuery(e.target.value)}
          placeholder={placeholder}
          aria-label={label}
          autoFocus
        />
      </label>
      {onType && (
        <div className="type-grid" role="group" aria-label="Grunt type">
          {TYPES.map((t) => (
            <button
              key={t}
              type="button"
              className="type-grid__item"
              aria-pressed={t === type}
              onClick={() => onType(t === type ? null : t)}
            >
              <TypeIcon type={t} size={30} label="" />
              <span>{capitalize(t)}</span>
            </button>
          ))}
        </div>
      )}
      {children}
      {onClear && (
        <button type="button" className="text-button" onClick={onClear}>
          Clear
        </button>
      )}
    </div>
  );
}
