import { useMemo, useState } from 'react';
import { missingPokemon } from '../../../src/site/missing-pokemon.ts';
import type { SiteResults } from '../../../src/site/types.ts';
import { MonIcon, monName } from '../components/art.tsx';
import { MoveList } from '../components/RocketCard.tsx';
import { SearchButton, SearchPanel } from '../components/chrome.tsx';
import { data, rocketById } from '../data.ts';
import { memberMoves, ownedRows, type OwnedRow } from '../model.ts';
import { useProfile } from '../profile.tsx';

const FILTERS: Record<string, (r: OwnedRow) => boolean> = {
  All: () => true,
  'In a team': (r) => r.teams > 0,
  Shadow: (r) => r.owned.variant === 'shadow',
  'Needs attention': (r) => r.tags.some((t) => t.tone === 'warn'),
};

export function MyPokemon() {
  const { results } = useProfile();
  const rows = useMemo(() => ownedRows(data, results), [results]);
  const missing = useMemo(() => missingPokemon(data, results), [results]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('All');
  const q = query.trim().toLowerCase();
  const shown = rows.filter(FILTERS[filter]!).filter((r) => !q || `${r.name} ${r.owned.nickname ?? ''}`.toLowerCase().includes(q));
  const filtered = filter !== 'All' || !!q;

  return (
    <div className="page">
      <header className="sheet-head">
        <div className="page-head">
          <div className="page-head__title">
            <h1>My Pokémon</h1>
            <span className="page-head__sub">{rows.length}</span>
          </div>
          <SearchButton open={searchOpen} active={filtered} onClick={() => setSearchOpen((o) => !o)} />
        </div>
        {searchOpen && (
          <SearchPanel query={query} onQuery={setQuery} placeholder="Pokémon" label="Search my Pokémon">
            <div className="chips" role="group" aria-label="Filter">
              {Object.keys(FILTERS).map((k) => (
                <button key={k} type="button" className="chip" aria-pressed={k === filter} onClick={() => setFilter(k)}>
                  {k}
                </button>
              ))}
            </div>
          </SearchPanel>
        )}
      </header>
      <main className="owned-list">
        {results?.alternateBuilds?.length ? <AlternateBuilds builds={results.alternateBuilds} /> : null}
        {missing.length > 0 && (
          <details className="inventory-recommendations">
            <summary>Top {missing.length} missing from inventory</summary>
            <p>Each Rocket counts once across its ideal team tiers.</p>
            {missing.some((row) => row.eliteMoves.length > 0) && <p>✦ An Elite move improved at least one ideal team.</p>}
            <ol className="missing-pokemon__list">
              {missing.map(({ speciesId, variant, rockets, eliteMoves }) => {
                const label = eliteMoves.map((move) => data.moves[move]?.name ?? move).join(', ');
                return (
                  <li key={`${speciesId}:${variant}`}>
                    <div className="missing-pokemon__row">
                      <MonIcon speciesId={speciesId} variant={variant} size={32} decorative />
                      <span>
                        {monName(speciesId, variant)}
                        {label && (
                          <span className="missing-pokemon__elite" title={`Elite TM · ${label}`}>
                            <span aria-hidden="true">✦</span>
                            <span className="visually-hidden"> Elite TM moves {label}</span>
                          </span>
                        )}
                      </span>
                      <span className="missing-pokemon__count">{rockets} {rockets === 1 ? 'Rocket' : 'Rockets'}</span>
                    </div>
                  </li>
                );
              })}
            </ol>
          </details>
        )}
        {shown.map((r) => (
          <OwnedCard key={r.owned.id} row={r} />
        ))}
        <p className="empty">
          {shown.length} of {rows.length}
        </p>
      </main>
    </div>
  );
}

function AlternateBuilds({ builds }: { builds: NonNullable<SiteResults['alternateBuilds']> }) {
  return (
    <details className="inventory-recommendations">
      <summary>Recommended second builds</summary>
      <ul className="alternate-builds">
        {builds.map((build) => {
          const { inventoryId, speciesId, variant, rocketIds, fastMove, chargedMoves } = build;
          const targets = rocketIds.map((id) => rocketById.get(id)?.name ?? id).join(', ');
          const moves = memberMoves(build, undefined, data);
          const elite = moves.filter(({ moveId }) => data.species[speciesId]?.eliteMoves.includes(moveId)).map(({ name }) => name);
          return (
            <li key={[inventoryId, fastMove, ...chargedMoves].join(':')}>
              <MonIcon speciesId={speciesId} variant={variant} size={32} decorative />
              <div className="owned__text">
                <strong>{monName(speciesId, variant)}</strong>
                <MoveList moves={moves} />
                <span className="alternate-builds__detail">{targets}</span>
                {elite.length > 0 && <span className="alternate-builds__detail">Elite TM · {elite.join(', ')}</span>}
              </div>
            </li>
          );
        })}
      </ul>
    </details>
  );
}

function OwnedCard({ row }: { row: OwnedRow }) {
  const { owned } = row;
  const current = memberMoves(owned, undefined, data);
  const teamNames = row.rocketIds.map((id) => rocketById.get(id)?.name ?? id).join(', ');
  return (
    <article className="owned">
      <MonIcon speciesId={owned.speciesId} variant={owned.variant} size={48} decorative />
      <div className="owned__text">
        <div className="owned__top">
          <h2 className="owned__name">
            {owned.variant !== 'normal' && <span className="visually-hidden">{owned.variant} </span>}
            {row.name}
          </h2>
          <span className="owned__stats">
            L{owned.level} · {owned.ivs.atk}/{owned.ivs.def}/{owned.ivs.hp}
            {owned.cp ? ` · CP ${owned.cp.toLocaleString('en-US')}` : ''}
          </span>
        </div>
        <MoveList moves={current} />
        {row.seasonMoves && (
          <div className="owned__season">
            <span className="owned__season-label">This season</span>
            <MoveList moves={row.seasonMoves} />
          </div>
        )}
        <div className="tags">
          {row.tags.map((t) => (
            <span key={t.text} className={`tag tag--${t.tone}`} title={t.tone === 'team' ? teamNames : undefined}>
              {t.text}
            </span>
          ))}
        </div>
      </div>
    </article>
  );
}
