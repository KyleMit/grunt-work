/**
 * Downloads the Pokémon GO art the site needs from PokeMiners/pogo_assets into web/public/assets/
 * (committed). Covers every defender in the newest lineup snapshot, every Pokémon in
 * data/inventory/mine.json and every attacker in data/results/, plus the 18 type icons, the
 * shadow/purified badges and the rocket portraits. Fails when an icon can't be found upstream.
 *
 *   pnpm sync:assets           # download what's new or changed, prune what's no longer needed
 *   pnpm sync:assets --check   # no network: exit 1 if any expected file is missing locally
 *
 * Set GITHUB_TOKEN to raise the GitHub API rate limit (a handful of calls per run).
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { loadGamemaster } from '../src/data/gamemaster.ts';
import { loadInventory } from '../src/data/inventory.ts';
import { formatJson } from '../src/data/json-format.ts';
import { loadLineups } from '../src/data/lineups.ts';
import { ResultsFileSchema } from '../src/data/results.ts';
import { TYPES } from '../src/data/type-chart.ts';
import {
  assetsDir,
  assetsManifestPath,
  expectedAssetFiles,
  listResultsFiles,
  loadAssetsManifest,
  missingAssetFiles,
  neededSpecies,
  portraitFor,
  type AssetsManifest,
  type PortraitKey,
} from '../src/site/assets.ts';

const REPO = 'PokeMiners/pogo_assets';
const BRANCH = 'master';
const ICON_DIR = 'Images/Pokemon - 256x256/Addressable Assets';

/** pvpoke form names (from "Weezing (Galarian)") that PokeMiners spells differently. */
const FORM_NAMES: Record<string, string> = { ALOLAN: 'ALOLA', PALDEAN: 'PALDEA' };

/** speciesId → upstream icon file name, for ids the naming rules below get wrong. */
const ICON_OVERRIDES: Record<string, string> = {
  darmanitan_galarian_standard: 'pm555.fGALARIAN_STANDARD.icon.png',
};

interface Crop {
  /** Source box in pixels; may extend past the image (padded with transparency). */
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Head-and-shoulders crops, written as 128×128 squares. The leader billboards are stored
 * stretched sideways (the chest R is ~1.45× too wide), so their boxes are 1/0.7 as wide as tall
 * and get squeezed back to true proportions. The grunt and Giovanni icons are true to proportion.
 */
const PORTRAIT_SOURCES: Record<PortraitKey, { file: string; crop: Crop }> = {
  'grunt-male': { file: 'Images/NPCs/MaleGrunt_icon.png', crop: { x: 8, y: -3, w: 34, h: 34 } },
  'grunt-female': { file: 'Images/NPCs/FemaleGrunt_icon.png', crop: { x: 7, y: -3, w: 34, h: 34 } },
  giovanni: { file: 'Images/NPCs/Giovanni_icon.png', crop: { x: 6, y: -3, w: 34, h: 34 } },
  cliff: { file: 'Images/NPCs/cliff_billboard.png', crop: { x: 226, y: -40, w: 429, h: 300 } },
  arlo: { file: 'Images/NPCs/arlo_billboard.png', crop: { x: 72, y: -35, w: 400, h: 280 } },
  sierra: { file: 'Images/NPCs/sierra_billboard.png', crop: { x: 91, y: -35, w: 429, h: 300 } },
};
const PORTRAIT_SIZE = 128;

const BADGE_SOURCES = { shadow: 'Images/Rocket/ic_shadow.png', purified: 'Images/Rocket/ic_purified.png' };
const typeSource = (type: string) => `Images/Types/POKEMON_TYPE_${type.toUpperCase()}.png`;

// ---------------------------------------------------------------------------

const rel = (p: string) => path.relative(process.cwd(), p);

function gatherNeeds() {
  const gm = loadGamemaster();
  const lineups = loadLineups();
  const inventory = loadInventory();
  const results = listResultsFiles().map((f) => ResultsFileSchema.parse(JSON.parse(readFileSync(f, 'utf8'))));
  const species = neededSpecies({ lineups, inventory, results });
  return { gm, lineups, species, expected: expectedAssetFiles(species, lineups) };
}

if (process.argv.includes('--check')) {
  const { expected } = gatherNeeds();
  const missing = missingAssetFiles(expected);
  if (missing.length) {
    console.error(`✗ ${missing.length} asset(s) missing in ${rel(assetsDir)}; run \`pnpm sync:assets\`:\n  ${missing.join('\n  ')}`);
    process.exit(1);
  }
  console.log(`✓ all ${expected.length} assets present`);
  process.exit(0);
}

const headers: Record<string, string> = { Accept: 'application/vnd.github+json', 'User-Agent': 'grunt-work-sync-assets' };
if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;

async function api<T>(route: string): Promise<T> {
  const res = await fetch(`https://api.github.com/repos/${REPO}/${route}`, { headers });
  if (!res.ok) throw new Error(`GitHub API ${route}: ${res.status} ${res.statusText}\n${await res.text()}`);
  return (await res.json()) as T;
}

interface TreeEntry {
  path: string;
  type: string;
  sha: string;
}

async function listDir(commit: string, dir: string): Promise<Map<string, string>> {
  const tree = await api<{ tree: TreeEntry[]; truncated: boolean }>(`git/trees/${commit}:${encodeURIComponent(dir)}`);
  if (tree.truncated) throw new Error(`Listing of ${dir} was truncated by the GitHub API.`);
  return new Map(tree.tree.filter((e) => e.type === 'blob').map((e) => [e.path, e.sha]));
}

async function download(commit: string, file: string): Promise<Buffer> {
  const url = `https://raw.githubusercontent.com/${REPO}/${commit}/${file.split('/').map(encodeURIComponent).join('/')}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`GET ${url}: ${res.status} ${res.statusText}`);
  return Buffer.from(await res.arrayBuffer());
}

/** pvpoke "Darmanitan (Galarian Standard)" → "GALARIAN_STANDARD"; no parentheses → null. */
function formOf(speciesName: string): string | null {
  const m = /\(([^)]+)\)\s*$/.exec(speciesName);
  if (!m) return null;
  return m[1]!
    .trim()
    .toUpperCase()
    .split(/\s+/)
    .map((w) => FORM_NAMES[w] ?? w)
    .join('_');
}

function iconCandidates(dex: number, speciesName: string): string[] {
  const form = formOf(speciesName);
  return form ? [`pm${dex}.f${form}.icon.png`] : [`pm${dex}.icon.png`, `pm${dex}.fNORMAL.icon.png`];
}

/** Crops `box` out of the image and resamples it to size×size (premultiplied box + bilinear). */
function cropSquare(input: Buffer, box: Crop, size: number): Buffer {
  const src = PNG.sync.read(input);
  const out = new PNG({ width: size, height: size });
  const sx = box.w / size;
  const sy = box.h / size;
  const nx = Math.max(1, Math.ceil(sx));
  const ny = Math.max(1, Math.ceil(sy));
  const px = (x: number, y: number, c: number) => {
    if (x < 0 || y < 0 || x >= src.width || y >= src.height) return 0;
    return src.data[(y * src.width + x) * 4 + c]!;
  };
  const sample = (x: number, y: number): [number, number, number, number] => {
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const fx = x - x0;
    const fy = y - y0;
    const acc = [0, 0, 0, 0] as [number, number, number, number];
    for (const [dx, dy, w] of [
      [0, 0, (1 - fx) * (1 - fy)],
      [1, 0, fx * (1 - fy)],
      [0, 1, (1 - fx) * fy],
      [1, 1, fx * fy],
    ] as const) {
      const a = px(x0 + dx, y0 + dy, 3) / 255;
      acc[0] += px(x0 + dx, y0 + dy, 0) * a * w;
      acc[1] += px(x0 + dx, y0 + dy, 1) * a * w;
      acc[2] += px(x0 + dx, y0 + dy, 2) * a * w;
      acc[3] += a * w;
    }
    return acc;
  };
  for (let oy = 0; oy < size; oy++) {
    for (let ox = 0; ox < size; ox++) {
      const acc = [0, 0, 0, 0];
      for (let j = 0; j < ny; j++) {
        for (let i = 0; i < nx; i++) {
          const s = sample(box.x + (ox + (i + 0.5) / nx) * sx - 0.5, box.y + (oy + (j + 0.5) / ny) * sy - 0.5);
          for (let c = 0; c < 4; c++) acc[c]! += s[c]!;
        }
      }
      const n = nx * ny;
      const a = acc[3]! / n;
      const o = (oy * size + ox) * 4;
      out.data[o] = a > 0 ? Math.round(acc[0]! / n / a) : 0;
      out.data[o + 1] = a > 0 ? Math.round(acc[1]! / n / a) : 0;
      out.data[o + 2] = a > 0 ? Math.round(acc[2]! / n / a) : 0;
      out.data[o + 3] = Math.round(a * 255);
    }
  }
  return PNG.sync.write(out);
}

const gitBlobSha = (buf: Buffer) =>
  createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex');

// ---------------------------------------------------------------------------

const { gm, lineups, species } = gatherNeeds();
const byId = new Map(gm.pokemon.map((p) => [p.speciesId, p]));

const head = await api<{ sha: string; commit: { committer: { date: string } } }>(`commits/${BRANCH}`);
const commit = head.sha;
console.log(`${REPO}@${commit.slice(0, 7)} (${head.commit.committer.date.slice(0, 10)})`);

const [icons, typeFiles, rocketFiles, npcFiles] = await Promise.all([
  listDir(commit, ICON_DIR),
  listDir(commit, 'Images/Types'),
  listDir(commit, 'Images/Rocket'),
  listDir(commit, 'Images/NPCs'),
]);
const upstreamSha = (file: string): string | undefined => {
  const dir = path.posix.dirname(file);
  const name = path.posix.basename(file);
  const listing = { [ICON_DIR]: icons, 'Images/Types': typeFiles, 'Images/Rocket': rocketFiles, 'Images/NPCs': npcFiles }[dir];
  return listing?.get(name);
};

/** Local file (relative to assetsDir) → where it comes from. */
const plan = new Map<string, { from: string; crop?: Crop }>();
const missing: string[] = [];

for (const id of species) {
  const p = byId.get(id);
  if (!p) {
    missing.push(`${id}: not in the gamemaster`);
    continue;
  }
  const candidates = ICON_OVERRIDES[id] ? [ICON_OVERRIDES[id]] : iconCandidates(p.dex, p.speciesName);
  const found = candidates.find((c) => icons.has(c));
  if (!found) {
    const forms = [...icons.keys()].filter((f) => f.startsWith(`pm${p.dex}.`) && !f.includes('.s.')).join(', ');
    missing.push(`${id} ("${p.speciesName}", dex ${p.dex}): tried ${candidates.join(', ')}; upstream has ${forms || 'nothing'}`);
    continue;
  }
  plan.set(`pokemon/${id}.png`, { from: `${ICON_DIR}/${found}` });
}
for (const t of TYPES) plan.set(`types/${t}.png`, { from: typeSource(t) });
for (const [name, from] of Object.entries(BADGE_SOURCES)) plan.set(`badges/${name}.png`, { from });
for (const key of [...new Set(lineups.rockets.map(portraitFor))].sort()) {
  const src = PORTRAIT_SOURCES[key];
  plan.set(`portraits/${key}.png`, { from: src.file, crop: src.crop });
}

for (const [local, { from }] of plan) {
  if (!upstreamSha(from)) missing.push(`${local}: ${from} not found upstream`);
}
if (missing.length) {
  console.error(`✗ ${missing.length} asset(s) not found upstream. Fix the naming rules or add ICON_OVERRIDES:\n  ${missing.join('\n  ')}`);
  process.exit(1);
}

const previous = loadAssetsManifest();
const manifest: AssetsManifest = {
  source: `https://github.com/${REPO}/tree/${commit}`,
  upstreamCommit: commit,
  upstreamCommitDate: head.commit.committer.date,
  fetchedAt: new Date().toISOString(),
  files: {},
};

let downloaded = 0;
let kept = 0;
const queue = [...plan.entries()];
async function worker() {
  for (let next = queue.shift(); next; next = queue.shift()) {
    const [local, { from, crop }] = next;
    const sha = upstreamSha(from)!;
    const cropKey = crop ? `${crop.x},${crop.y},${crop.w},${crop.h}@${PORTRAIT_SIZE}` : undefined;
    const target = path.join(assetsDir, local);
    const prev = previous?.files[local];
    manifest.files[local] = { from, sha, ...(cropKey ? { crop: cropKey } : {}) };
    if (prev && prev.from === from && prev.sha === sha && prev.crop === cropKey && existsSync(target)) {
      kept++;
      continue;
    }
    const raw = await download(commit, from);
    if (gitBlobSha(raw) !== sha) throw new Error(`${from}: downloaded bytes don't match blob ${sha}`);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, crop ? cropSquare(raw, crop, PORTRAIT_SIZE) : raw);
    downloaded++;
  }
}
await Promise.all(Array.from({ length: 8 }, worker));

// Prune files no longer needed.
let pruned = 0;
for (const dir of ['pokemon', 'types', 'badges', 'portraits']) {
  const full = path.join(assetsDir, dir);
  if (!existsSync(full)) continue;
  for (const name of readdirSync(full)) {
    if (!plan.has(`${dir}/${name}`)) {
      rmSync(path.join(full, name));
      pruned++;
    }
  }
}

manifest.files = Object.fromEntries(Object.entries(manifest.files).sort(([a], [b]) => a.localeCompare(b)));
writeFileSync(assetsManifestPath, formatJson(manifest));
console.log(
  `✓ ${plan.size} assets (${species.length} Pokémon): ${downloaded} downloaded, ${kept} unchanged, ${pruned} pruned → ${rel(assetsDir)}`,
);
