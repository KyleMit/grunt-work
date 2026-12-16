/**
 * Pulls pvpoke's gamemaster.json into data/upstream/pvpoke/, reformatted for readable git diffs,
 * and records what changed in the sections that affect battle results.
 *
 *   pnpm sync:gamemaster            # update if upstream moved
 *   pnpm sync:gamemaster --dry-run  # report changes without writing
 *   pnpm sync:gamemaster --force    # re-download even if the commit is unchanged
 *
 * Set GITHUB_TOKEN to avoid GitHub's unauthenticated API rate limit.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  diffGamemaster,
  formatDiff,
  isEmptyDiff,
  loadGamemaster,
  relevantHash,
  sectionHashes,
  type Gamemaster,
  type GamemasterMeta,
} from '../src/data/gamemaster.ts';
import { formatJson } from '../src/data/json-format.ts';
import { paths } from '../src/data/paths.ts';

const OWNER = 'pvpoke';
const REPO = 'pvpoke';
const BRANCH = 'master';
const FILE = 'src/data/gamemaster.json';

const args = new Set(process.argv.slice(2));
const dryRun = args.has('--dry-run');
const force = args.has('--force');

const headers: Record<string, string> = {
  'User-Agent': 'grunt-work-data-sync',
  Accept: 'application/vnd.github+json',
};
if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;

async function latestCommit(): Promise<{ sha: string; date: string }> {
  const url = `https://api.github.com/repos/${OWNER}/${REPO}/commits?path=${FILE}&sha=${BRANCH}&per_page=1`;
  const res = await fetch(url, { headers });
  if (!res.ok) throw new Error(`GitHub API ${res.status} for ${url}: ${await res.text()}`);
  const [commit] = (await res.json()) as Array<{ sha: string; commit: { committer: { date: string } } }>;
  if (!commit) throw new Error(`No commits found for ${FILE}`);
  return { sha: commit.sha, date: commit.commit.committer.date };
}

function readMeta(): GamemasterMeta | undefined {
  return existsSync(paths.gamemasterMeta)
    ? (JSON.parse(readFileSync(paths.gamemasterMeta, 'utf8')) as GamemasterMeta)
    : undefined;
}

const commit = await latestCommit();
const prevMeta = readMeta();

if (prevMeta?.upstreamCommit === commit.sha && !force) {
  console.log(`Up to date with pvpoke ${commit.sha.slice(0, 8)} (${commit.date}).`);
  process.exit(0);
}

const source = `https://raw.githubusercontent.com/${OWNER}/${REPO}/${commit.sha}/${FILE}`;
const res = await fetch(source, { headers: { 'User-Agent': headers['User-Agent']! } });
if (!res.ok) throw new Error(`Download failed: ${res.status} ${source}`);
const raw = await res.text();
const next = JSON.parse(raw) as Gamemaster;

for (const section of ['pokemon', 'moves', 'shadowPokemon'] as const) {
  if (!Array.isArray(next[section]) || next[section].length === 0) {
    throw new Error(`Upstream gamemaster is missing "${section}"; refusing to overwrite.`);
  }
}

const prev = existsSync(paths.gamemaster) ? loadGamemaster(paths.gamemaster) : undefined;
const meta: GamemasterMeta = {
  source,
  upstreamCommit: commit.sha,
  upstreamCommitDate: commit.date,
  upstreamTimestamp: next.timestamp,
  fetchedAt: new Date().toISOString(),
  rawSha256: createHash('sha256').update(raw).digest('hex'),
  sectionHashes: sectionHashes(next),
  relevantHash: relevantHash(next),
};

const heading = `## ${meta.fetchedAt.slice(0, 10)}: pvpoke ${commit.sha.slice(0, 8)} (${commit.date.slice(0, 10)})`;
let report: string;
if (!prev) {
  report = `- Initial import: ${next.pokemon.length} Pokémon/forms, ${next.moves.length} moves, ${next.shadowPokemon.length} shadow-eligible.`;
} else if (prevMeta?.relevantHash === meta.relevantHash) {
  report = '';
} else {
  const diff = diffGamemaster(prev, next);
  report = isEmptyDiff(diff)
    ? '- Section contents reordered or changed in fields this project ignores.'
    : formatDiff(diff);
}

console.log(`${heading}\n`);
console.log(report || '- Only cups/rankings changed. Battle results are still valid.');

if (dryRun) {
  console.log('\n(dry run: nothing written)');
  process.exit(0);
}

mkdirSync(path.dirname(paths.gamemaster), { recursive: true });
writeFileSync(paths.gamemaster, formatJson(next));
writeFileSync(paths.gamemasterMeta, formatJson(meta));

if (report) {
  const intro =
    '# pvpoke gamemaster changes\n\nWritten by `pnpm sync:gamemaster`. Only changes that can affect battle results are listed.\n';
  const existing = existsSync(paths.gamemasterChanges)
    ? readFileSync(paths.gamemasterChanges, 'utf8').replace(intro, '').trimStart()
    : '';
  writeFileSync(paths.gamemasterChanges, `${intro}\n${heading}\n\n${report}\n${existing ? `\n${existing}` : ''}`);
  console.log('\nBattle-relevant data changed: re-run the analysis.');
}
