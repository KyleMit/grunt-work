/**
 * Scrapes leekduck's Rocket lineups (we need the grunt quotes, which ScrapedDuck's JSON lacks),
 * maps every defender to a pvpoke species ID, and writes data/lineups/<season>.json.
 *
 *   pnpm sync:lineups             # write a snapshot if the lineups changed
 *   pnpm sync:lineups --dry-run   # report only
 *   pnpm sync:lineups --check     # also cross-check slots against ScrapedDuck's daily JSON
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { loadGamemaster } from '../src/data/gamemaster.ts';
import { formatJson } from '../src/data/json-format.ts';
import {
  diffLineups,
  listSeasons,
  loadLineups,
  loadSpeciesOverrides,
  normalizeLineups,
  parseLeekduckLineups,
  snapshotPath,
  type LineupSnapshot,
} from '../src/data/lineups.ts';

const SOURCE_URL = 'https://leekduck.com/rocket-lineups/';
const SCRAPEDDUCK_URL = 'https://raw.githubusercontent.com/bigfoott/ScrapedDuck/data/rocketLineups.json';
const USER_AGENT = 'grunt-work-lineup-sync (personal, non-commercial; runs on demand)';

const args = new Set(process.argv.slice(2));
const dryRun = args.has('--dry-run');
const check = args.has('--check');

const res = await fetch(SOURCE_URL, { headers: { 'User-Agent': USER_AGENT } });
if (!res.ok) throw new Error(`leekduck returned ${res.status}`);
const raw = parseLeekduckLineups(await res.text());

const { rockets, unresolved, typeMismatches } = normalizeLineups(raw, loadGamemaster(), loadSpeciesOverrides());

if (unresolved.length) {
  console.error(`Unresolved defender names (add to data/lineups/species-overrides.json): ${unresolved.join(', ')}`);
  process.exit(1);
}
for (const m of typeMismatches) {
  console.warn(
    `Type mismatch for ${m.name} → ${m.speciesId}: leekduck [${m.leekduck}] vs pvpoke [${m.pvpoke}]. Check the form mapping.`,
  );
}

if (check) {
  const sdRes = await fetch(SCRAPEDDUCK_URL, { headers: { 'User-Agent': USER_AGENT } });
  const sd = (await sdRes.json()) as Array<Record<string, unknown>>;
  const slotKeys = ['firstPokemon', 'secondPokemon', 'thirdPokemon'];
  const problems: string[] = [];
  for (const r of rockets) {
    const other = sd.find((x) => x.name === r.name);
    if (!other) {
      problems.push(`${r.name}: missing from ScrapedDuck`);
      continue;
    }
    r.slots.forEach((slot, i) => {
      const ours = slot.options.map((o) => o.name).join(', ');
      const theirs = ((other[slotKeys[i]!] as Array<{ name: string }>) ?? []).map((p) => p.name).join(', ');
      if (ours !== theirs) problems.push(`${r.name} slot ${i + 1}: leekduck [${ours}] vs ScrapedDuck [${theirs}]`);
    });
  }
  console.log(problems.length ? `ScrapedDuck disagrees:\n  ${problems.join('\n  ')}` : 'ScrapedDuck agrees on every slot.');
}

const snapshot: LineupSnapshot = {
  season: raw.updated,
  source: { url: SOURCE_URL, fetchedAt: new Date().toISOString() },
  rockets,
};

const previousSeason = listSeasons().filter((s) => s !== snapshot.season).at(-1);
const sameSeasonFile = snapshotPath(snapshot.season);
const existing = existsSync(sameSeasonFile)
  ? (JSON.parse(readFileSync(sameSeasonFile, 'utf8')) as LineupSnapshot)
  : undefined;

if (existing && JSON.stringify(existing.rockets) === JSON.stringify(snapshot.rockets)) {
  console.log(`Lineups unchanged for season ${snapshot.season} (${rockets.length} rockets).`);
  process.exit(0);
}

const baseline = existing ?? (previousSeason ? loadLineups(previousSeason) : undefined);
const changes = baseline ? diffLineups(baseline.rockets, snapshot.rockets) : [];
console.log(
  existing
    ? `Season ${snapshot.season} was edited upstream:`
    : `New season ${snapshot.season}${baseline ? ` (previous: ${baseline.season})` : ''}: ${rockets.length} rockets.`,
);
for (const line of changes) console.log(`  ${line}`);

if (dryRun) {
  console.log('(dry run: nothing written)');
  process.exit(0);
}
writeFileSync(sameSeasonFile, formatJson(snapshot));
console.log(`Wrote ${sameSeasonFile}`);
