import type { ReactNode } from 'react';
import { Credits } from '../components/chrome.tsx';
import { data, formatDate } from '../data.ts';
import { PROFILE_LABEL, useProfile } from '../profile.tsx';

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="kv">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

const short = (sha: string) => sha.slice(0, 7);

export function Settings() {
  const { results, profile, available, setProfile } = useProfile();
  const v = data.versions;
  const status = !results ? 'missing' : results.sample ? 'sample' : results.stale.length ? 'stale' : 'current';
  const pill = { missing: 'No results', sample: 'Sample', stale: 'Stale', current: 'Current' }[status];
  const teams = results ? Object.keys(results.rockets).length : 0;

  return (
    <div className="page">
      <header className="sheet-head">
        <div className="page-head">
          <h1>Settings</h1>
        </div>
      </header>
      <main className="settings">
        <section className="panel" data-status={status} aria-labelledby="analysis-h">
          <div className="panel__head">
            <h2 id="analysis-h">Analysis</h2>
            <span className={`pill pill--${status}`}>{pill}</span>
          </div>
          {status === 'sample' && (
            <p className="panel__note">Placeholder teams for a few rockets until the engine runs.</p>
          )}
          {results && results.stale.length > 0 && (
            <ul className="panel__warn">
              {results.stale.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ul>
          )}
          <dl className="kvs">
            <Row label="Level profile">
              {available.length > 1 ? (
                <span className="segmented" role="radiogroup" aria-label="Level profile">
                  {available.map((p) => (
                    <button key={p} type="button" role="radio" aria-checked={p === profile} onClick={() => setProfile(p)}>
                      {PROFILE_LABEL[p].name}
                    </button>
                  ))}
                </span>
              ) : (
                PROFILE_LABEL[profile].name
              )}
              <span className="kv-note">{PROFILE_LABEL[profile].detail}</span>
            </Row>
            <Row label="Trainer level">{results?.inputs.trainerLevel ?? '—'}</Row>
            <Row label="Rockets with teams">
              {teams} of {data.rockets.length}
            </Row>
            {results && (
              <>
                <Row label="Generated">{formatDate(results.generatedAt)}</Row>
                <Row label="File">
                  <code>{results.file}</code>
                </Row>
              </>
            )}
          </dl>
          {results && results.issues.length > 0 && (
            <details className="panel__issues">
              <summary>{results.issues.length} result(s) didn't match the lineups and were skipped</summary>
              <ul>
                {results.issues.map((i) => (
                  <li key={i}>{i}</li>
                ))}
              </ul>
            </details>
          )}
        </section>

        <section className="panel" aria-labelledby="data-h">
          <h2 id="data-h">Data</h2>
          <dl className="kvs">
            <Row label="Game master">
              <a href={v.gamemaster.source}>PvPoke {short(v.gamemaster.commit)}</a> · {formatDate(v.gamemaster.commitDate)}
            </Row>
            <Row label="Lineups">
              Leek Duck · {formatDate(v.lineups.season)} season
            </Row>
            <Row label="Mechanics">{v.mechanicsProfile}</Row>
            <Row label="My Pokémon">{v.inventory.count}</Row>
            <Row label="Rules">Grunts 2 · leaders 3 + shields</Row>
            <Row label="Art">
              {v.assets ? (
                <a href={v.assets.source}>PokeMiners {short(v.assets.commit)}</a>
              ) : (
                'Not synced'
              )}
            </Row>
            <Row label="Site built">{formatDate(data.builtAt)}</Row>
          </dl>
        </section>

        <Credits />
      </main>
    </div>
  );
}
