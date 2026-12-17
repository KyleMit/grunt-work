/**
 * Ranks counters for every Rocket in a lineup season and writes
 * data/results/<season>/<profile>.json for the site.
 *
 *   pnpm analyze                                # budget profile, trainer level 80, latest season
 *   pnpm analyze --profile max --trainer-level 50
 *   pnpm analyze --risk 0.5                     # half the default survival and slow-lineup penalties
 *   pnpm analyze --rockets cliff,ghost-type-male-grunt --dry-run
 *   pnpm analyze --workers 0                    # single-threaded
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { formatJson } from '../src/data/json-format.ts';
import { listSeasons } from '../src/data/lineups.ts';
import { listMechanicsProfiles } from '../src/data/mechanics.ts';
import { LEVEL_PROFILES, resultsPath, type LevelProfile, type TeamResult } from '../src/data/results.ts';
import { analyze } from '../src/optimizer/analyze.ts';

const { values } = parseArgs({
  options: {
    profile: { type: 'string', default: 'budget' },
    'trainer-level': { type: 'string', default: '80' },
    season: { type: 'string' },
    mechanics: { type: 'string' },
    risk: { type: 'string', default: '1' },
    workers: { type: 'string' },
    rockets: { type: 'string' },
    out: { type: 'string' },
    'dry-run': { type: 'boolean', default: false },
    quiet: { type: 'boolean', default: false },
  },
});

const levelProfile = values.profile as LevelProfile;
if (!LEVEL_PROFILES.includes(levelProfile)) throw new Error(`--profile must be one of ${LEVEL_PROFILES.join(', ')}`);
const trainerLevel = Number(values['trainer-level']);
const riskTolerance = Number(values.risk);
const season = values.season ?? listSeasons().at(-1);
const mechanicsProfile = values.mechanics ?? listMechanicsProfiles().at(-1);
if (!season) throw new Error('No lineup snapshots. Run `pnpm sync:lineups`.');
if (!mechanicsProfile) throw new Error('No mechanics profiles in data/mechanics/.');
const workers = values.workers !== undefined ? Number(values.workers) : Math.max(1, Math.min(availableParallelism() - 1, 9));
const rocketIds = values.rockets?.split(',').filter(Boolean);

const started = performance.now();
const out = await analyze({
  season,
  levelProfile,
  trainerLevel,
  mechanicsProfile,
  riskTolerance,
  workers,
  ...(rocketIds ? { rocketIds } : {}),
  log: values.quiet ? undefined : (line) => console.error(`[${((performance.now() - started) / 1000).toFixed(0)}s] ${line}`),
});

const name = (t: TeamResult) =>
  t.attackers
    .map((a) => `${a.variant === 'shadow' ? 'Shadow ' : a.variant === 'purified' ? 'Purified ' : ''}${a.speciesId} (${a.fastMove}/${a.chargedMoves.join('+')})`)
    .join(' + ');
const line = (label: string, t: TeamResult) =>
  `  ${label.padEnd(5)} ${t.typicalSeconds.toFixed(1).padStart(5)} s typical, ${t.worstSeconds.toFixed(1).padStart(5)} s worst, ` +
  `faint ${(t.faintChance * 100).toFixed(0).padStart(3)}%, ${t.buddyChance > 0 ? `buddy/loss ${(t.buddyChance * 100).toFixed(1)}%, ` : ''}${name(t)}`;

for (const r of out.results.rockets) {
  console.log(r.rocketId);
  if (r.yours) console.log(line('yours', r.yours));
  else console.log('  yours  (no team)');
  for (const t of r.ideal) console.log(line(t.tier, t));
}
if (out.notes.length) {
  console.log('\nMoveset assignment:');
  for (const n of out.notes) console.log(`  ${n}`);
}
console.log(`\n${out.timings.length} solves in ${((performance.now() - started) / 1000).toFixed(0)} s on ${workers || 1} thread(s).`);

if (!values['dry-run']) {
  if (rocketIds && !values.out) {
    console.log('Partial run (--rockets): pass --out to write it; not overwriting the season results.');
  } else {
    const file = values.out ? path.resolve(values.out) : resultsPath(season, levelProfile);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, formatJson(out.results));
    console.log(`Wrote ${path.relative(process.cwd(), file)}`);
  }
}
