import { useEffect, useMemo, useRef, useState } from 'react';
import { Legend, PhoneRocketCard, RocketRow, WideRocketCard } from '../components/RocketCard.tsx';
import { SearchButton, SearchPanel } from '../components/chrome.tsx';
import { data, formatDate, rocketById } from '../data.ts';
import { useHashId, usePrefersReducedMotion } from '../hooks.ts';
import { searchText } from '../model.ts';
import { useProfile } from '../profile.tsx';

function useFilteredRockets() {
  const { results } = useProfile();
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [type, setType] = useState<string | null>(null);
  const index = useMemo(
    () => new Map(data.rockets.map((r) => [r.id, searchText(r, data, results?.rockets[r.id])])),
    [results],
  );
  const q = query.trim().toLowerCase();
  const rockets = data.rockets.filter((r) => (!type || r.type === type) && (!q || index.get(r.id)!.includes(q)));
  const filtered = !!q || !!type;

  const header = (
    <>
      <div className="page-head">
        <div className="page-head__title">
          <h1>Lineups</h1>
          <span className="page-head__sub">{formatDate(data.season, false)}</span>
        </div>
        <SearchButton open={searchOpen} active={filtered} onClick={() => setSearchOpen((o) => !o)} />
      </div>
      {searchOpen && (
        <SearchPanel
          query={query}
          onQuery={setQuery}
          placeholder="Grunt, leader or Pokémon"
          label="Search lineups"
          type={type}
          onType={setType}
          onClear={
            filtered
              ? () => {
                  setQuery('');
                  setType(null);
                }
              : undefined
          }
        />
      )}
    </>
  );
  const empty = rockets.length === 0 && <p className="empty">No matches</p>;
  return { rockets, header, empty };
}

export function LineupsPhone() {
  const { rockets, header, empty } = useFilteredRockets();
  const [hashId, setHashId] = useHashId();
  const openId = hashId && rocketById.has(hashId) ? hashId : null;
  const reduceMotion = usePrefersReducedMotion();
  const cards = useRef(new Map<string, HTMLElement>());

  // Bring a card that was just opened (tapped, linked or reached with Back) to the top of the
  // screen. Closing one doesn't scroll.
  useEffect(() => {
    const el = openId ? cards.current.get(openId) : undefined;
    if (!el) return;
    const frame = requestAnimationFrame(() => {
      const top = el.getBoundingClientRect().top + window.scrollY - 8;
      window.scrollTo({ top: Math.max(0, top), behavior: reduceMotion ? 'auto' : 'smooth' });
    });
    return () => cancelAnimationFrame(frame);
    // Only when a different rocket opens, not when the motion preference changes.
  }, [openId]);

  return (
    <div className="page page--phone">
      <header className="lineups-head">
        {header}
        <Legend />
      </header>
      <main className="lineups-list">
        {rockets.map((r) => (
          <PhoneRocketCard
            key={r.id}
            rocket={r}
            open={r.id === openId}
            cardRef={(el) => {
              if (el) cards.current.set(r.id, el);
              else cards.current.delete(r.id);
            }}
            onToggle={() => setHashId(r.id === openId ? null : r.id)}
          />
        ))}
        {empty}
      </main>
    </div>
  );
}

export function LineupsDesktop() {
  const { rockets, header, empty } = useFilteredRockets();
  const [hashId, setHashId] = useHashId();
  const selected = (hashId && rocketById.get(hashId)) || rockets[0] || data.rockets[0]!;
  return (
    <div className="desk">
      <section className="desk__list" aria-label="Rockets">
        {header}
        {rockets.map((r) => (
          <RocketRow key={r.id} rocket={r} selected={r.id === selected.id} onSelect={() => setHashId(r.id)} />
        ))}
        {empty}
      </section>
      <section className="desk__detail" aria-label="Selected rocket">
        <Legend />
        <WideRocketCard rocket={selected} />
      </section>
    </div>
  );
}
