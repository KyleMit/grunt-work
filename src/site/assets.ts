import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { Gamemaster } from '../data/gamemaster.ts';
import type { Inventory } from '../data/inventory.ts';
import type { LineupSnapshot, Rocket } from '../data/lineups.ts';
import { repoRoot, paths } from '../data/paths.ts';
import type { ResultsFile } from '../data/results.ts';
import { TYPES } from '../data/type-chart.ts';

/**
 * The Pokémon GO art the site serves from web/public/assets/ (committed, written by
 * `pnpm sync:assets`). Local files are named by our own ids so the site needs no lookup table:
 * pokemon/<speciesId>.png, types/<type>.png, badges/<name>.png, portraits/<key>.png.
 */

export const assetsDir = path.join(repoRoot, 'web', 'public', 'assets');
export const assetsManifestPath = path.join(assetsDir, 'manifest.json');

export const BADGES = ['shadow', 'purified'] as const;
export const PORTRAITS = ['grunt-male', 'grunt-female', 'giovanni', 'cliff', 'arlo', 'sierra'] as const;
export type PortraitKey = (typeof PORTRAITS)[number];

export const localAsset = {
  pokemon: (speciesId: string) => path.join(assetsDir, 'pokemon', `${speciesId}.png`),
  type: (type: string) => path.join(assetsDir, 'types', `${type}.png`),
  badge: (name: string) => path.join(assetsDir, 'badges', `${name}.png`),
  portrait: (key: string) => path.join(assetsDir, 'portraits', `${key}.png`),
};

export interface AssetsManifest {
  source: string;
  upstreamCommit: string;
  upstreamCommitDate: string;
  fetchedAt: string;
  /** Local path (relative to web/public/assets) → upstream path and git blob sha it came from. */
  files: Record<string, { from: string; sha: string; crop?: string }>;
}

export function loadAssetsManifest(): AssetsManifest | null {
  return existsSync(assetsManifestPath) ? (JSON.parse(readFileSync(assetsManifestPath, 'utf8')) as AssetsManifest) : null;
}

/** Which portrait a rocket's header shows. The untyped and decoy grunts use the plain grunt art. */
export function portraitFor(rocket: Pick<Rocket, 'id' | 'kind' | 'gender'>): PortraitKey {
  if (rocket.kind === 'boss') return 'giovanni';
  if (rocket.kind === 'leader') {
    if ((PORTRAITS as readonly string[]).includes(rocket.id)) return rocket.id as PortraitKey;
    throw new Error(`No portrait for leader "${rocket.id}". Add one to PORTRAITS and to scripts/sync-assets.ts.`);
  }
  return rocket.gender === 'female' ? 'grunt-female' : 'grunt-male';
}

/** Every results file in data/results/, the sample included. */
export function listResultsFiles(): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.json') && !entry.name.endsWith('.schema.json')) out.push(full);
    }
  };
  walk(paths.resultsDir);
  return out.sort();
}

/** Attacker species named in a results file (yours and ideal teams). */
export function resultsSpecies(results: Pick<ResultsFile, 'rockets'>): string[] {
  return results.rockets.flatMap((r) => [...(r.yours ? [r.yours] : []), ...r.ideal].flatMap((t) => t.attackers.map((a) => a.speciesId)));
}

/**
 * Species the site can show: every defender in the lineup snapshot, every owned Pokémon and every
 * attacker in any results file. Sorted, non-shadow ids.
 */
export function neededSpecies(input: {
  lineups: LineupSnapshot;
  inventory: Inventory;
  results: Array<Pick<ResultsFile, 'rockets'>>;
}): string[] {
  const ids = new Set<string>();
  for (const r of input.lineups.rockets) for (const s of r.slots) for (const o of s.options) ids.add(o.speciesId);
  for (const p of input.inventory.pokemon) ids.add(p.speciesId);
  for (const file of input.results) for (const id of resultsSpecies(file)) ids.add(id);
  return [...ids].map((id) => id.replace(/_shadow$/, '')).sort();
}

/** Local asset files the site expects, relative to web/public/assets. */
export function expectedAssetFiles(species: string[], lineups: LineupSnapshot): string[] {
  const portraits = new Set(lineups.rockets.map(portraitFor));
  return [
    ...species.map((id) => `pokemon/${id}.png`),
    ...TYPES.map((t) => `types/${t}.png`),
    ...BADGES.map((b) => `badges/${b}.png`),
    ...[...portraits].sort().map((p) => `portraits/${p}.png`),
  ];
}

export function missingAssetFiles(expected: string[]): string[] {
  return expected.filter((f) => !existsSync(path.join(assetsDir, f)));
}

/** Gamemaster dex for a species, used to find its upstream icon. */
export function dexOf(gm: Gamemaster, speciesId: string): number | undefined {
  return gm.pokemon.find((p) => p.speciesId === speciesId)?.dex;
}
