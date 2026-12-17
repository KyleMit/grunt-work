import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { indexGamemaster, loadGamemaster, type GamemasterMeta } from '../data/gamemaster.ts';
import { exclusiveMoves, gamemasterIdFor, loadInventory, retainsExclusiveMoves } from '../data/inventory.ts';
import { listSeasons, loadLineups, type LineupSnapshot } from '../data/lineups.ts';
import { listMechanicsProfiles, loadMechanics } from '../data/mechanics.ts';
import { paths, repoRoot } from '../data/paths.ts';
import {
  crossCheckResults,
  ResultsFileSchema,
  sha256File,
  type LevelProfile,
  type ResultsFile,
} from '../data/results.ts';
import { weaknesses } from '../data/type-chart.ts';
import { createContext } from '../engine/team.ts';
import { loadAssetsManifest, localAsset, neededSpecies, portraitFor } from './assets.ts';
import { eliteBuildMoves } from './elite-builds.ts';
import type { SiteData, SiteMove, SiteResults, SiteRocketResult, SiteSpecies } from './types.ts';

/**
 * Level profiles the site ships, default first. V1 ships budget only. Add 'max' here once the
 * engine writes data/results/<season>/max.json: with two profiles the Settings page shows a
 * toggle and the whole UI switches between them.
 */
export const SITE_PROFILES: LevelProfile[] = ['budget'];

const defaultInventoryFile = path.join(paths.inventoryDir, 'mine.json');
const repoRel = (file: string) => path.relative(repoRoot, file).split(path.sep).join('/');

/**
 * The results file for a profile: this season's if the engine wrote one, else the newest earlier
 * season's (shown as stale), else the hand-made sample, which only stands in for budget.
 */
export function resolveResultsFile(season: string, profile: LevelProfile, resultsDir = paths.resultsDir): string | null {
  const seasons = [season, ...listSeasons().filter((s) => s < season).reverse()];
  for (const s of seasons) {
    const file = path.join(resultsDir, s, `${profile}.json`);
    if (existsSync(file)) return file;
  }
  return profile === 'budget' ? paths.sampleResults : null;
}

/** Files whose changes should rebuild the site data (for the dev server). */
export function siteDataInputs(): string[] {
  return [path.join(repoRoot, 'data'), path.join(repoRoot, 'web', 'public', 'assets', 'manifest.json')];
}

function staleReasons(
  results: ResultsFile,
  current: { relevantHash: string; season: string; inventorySha256: string; mechanicsProfile: string },
): string[] {
  const out: string[] = [];
  const { inputs } = results;
  if (inputs.gamemasterRelevantHash !== current.relevantHash) out.push('The game master changed');
  if (inputs.lineupSeason !== current.season) out.push(`Lineups changed (${inputs.lineupSeason} → ${current.season})`);
  if (inputs.inventorySha256 !== current.inventorySha256) out.push('Your Pokémon changed');
  if (inputs.mechanicsProfile !== current.mechanicsProfile) {
    out.push(`Mechanics profile changed (${inputs.mechanicsProfile} → ${current.mechanicsProfile})`);
  }
  return out;
}

/** Keeps the rockets whose teams line up with the lineup snapshot; reports the rest. */
function alignedRockets(results: ResultsFile, lineups: LineupSnapshot) {
  const rockets: Record<string, SiteRocketResult> = {};
  const issues: string[] = [];
  for (const rocket of results.rockets) {
    const found = crossCheckResults({ ...results, season: lineups.season, rockets: [rocket] }, lineups);
    if (found.length) issues.push(...found);
    else rockets[rocket.rocketId] = rocket;
  }
  return { rockets, issues };
}

interface SiteDataOptions {
  resultsFiles?: Partial<Record<LevelProfile, string>>;
  lineupSeason?: string;
  inventoryFile?: string;
}

/** Builds the site from the current inputs unless a lineup, inventory or results file is specified. */
export function buildSiteData({
  resultsFiles = {},
  lineupSeason,
  inventoryFile = defaultInventoryFile,
}: SiteDataOptions = {}): SiteData {
  const gm = loadGamemaster();
  const idx = indexGamemaster(gm);
  const meta = JSON.parse(readFileSync(paths.gamemasterMeta, 'utf8')) as GamemasterMeta;
  const lineups = loadLineups(lineupSeason);
  const inventory = loadInventory(inventoryFile);
  const knownSpecies = new Set(idx.pokemon.keys());
  const owned = new Map(inventory.pokemon.map((p) => {
    const exclusive = exclusiveMoves(idx.pokemon.get(gamemasterIdFor(p, knownSpecies)));
    return [p.id, { pokemon: p, exclusive }];
  }));
  function preservesOwnedMoves(suggestion: { inventoryId?: string; fastMove: string; chargedMoves: string[] }): boolean {
    const entry = suggestion.inventoryId ? owned.get(suggestion.inventoryId) : undefined;
    return !entry || retainsExclusiveMoves(entry.pokemon, suggestion, entry.exclusive);
  }
  const mechanicsProfile = listMechanicsProfiles().at(-1)!;
  const mechanics = loadMechanics(mechanicsProfile);
  const inventorySha256 = sha256File(inventoryFile);
  const current = { relevantHash: meta.relevantHash, season: lineups.season, inventorySha256, mechanicsProfile };

  const loaded = SITE_PROFILES.flatMap((profile) => {
    const file = resultsFiles[profile] ?? resolveResultsFile(lineups.season, profile);
    if (!file) return [];
    return [{ profile, file, results: ResultsFileSchema.parse(JSON.parse(readFileSync(file, 'utf8'))) }];
  });

  const profiles: SiteResults[] = loaded.map(({ profile, file, results }) => {
    const { rockets, issues } = alignedRockets(results, lineups);
    const stale = staleReasons(results, current);
    let blocked = false;
    for (const entry of Object.values(rockets)) {
      if (!entry.yours || entry.yours.attackers.every(preservesOwnedMoves)) continue;
      rockets[entry.rocketId] = { ...entry, yours: null };
      blocked = true;
    }
    const assignments = results.inventory.flatMap((assignment) => {
      if (!preservesOwnedMoves(assignment)) {
        blocked ||= assignment.rocketIds.length > 0;
        return [];
      }
      const rocketIds = assignment.rocketIds.filter((id) => rockets[id]?.yours);
      return rocketIds.length ? [{ ...assignment, rocketIds }] : [];
    });
    if (blocked) stale.push('Saved teams that would replace protected moves need a fresh analysis');
    const alternateBuilds = results.sample || stale.length ? [] : (results.alternateBuilds ?? []).flatMap((build) => {
      const pokemon = owned.get(build.inventoryId)?.pokemon;
      if (!pokemon || !build.rocketIds.every((id) => Object.hasOwn(rockets, id))) return [];
      return [{ ...build, speciesId: pokemon.speciesId, variant: pokemon.variant }];
    });
    return {
      profile,
      file: repoRel(file),
      sample: results.sample === true,
      generatedAt: results.generatedAt,
      inputs: results.inputs,
      stale,
      issues,
      rockets,
      inventory: assignments,
      ...(alternateBuilds.length ? { alternateBuilds } : {}),
    };
  });

  const speciesIds = neededSpecies({ lineups, inventory, results: loaded.map((l) => l.results) });
  const species: Record<string, SiteSpecies> = {};
  for (const id of speciesIds) {
    const p = idx.pokemon.get(id);
    if (!p) throw new Error(`Species "${id}" is not in the gamemaster.`);
    const types = p.types.filter((t) => t !== 'none');
    species[id] = {
      name: p.speciesName,
      types,
      weaknesses: weaknesses(types, mechanics.damage),
      eliteMoves: p.eliteMoves ?? [],
      icon: existsSync(localAsset.pokemon(id)),
    };
  }

  const moveIds = new Set<string>();
  for (const p of inventory.pokemon) [p.fastMove, ...p.chargedMoves].forEach((m) => moveIds.add(m));
  for (const { results } of loaded) {
    for (const r of results.rockets) {
      for (const t of [...(r.yours ? [r.yours] : []), ...r.ideal]) {
        for (const a of t.attackers) [a.fastMove, ...a.chargedMoves].forEach((m) => moveIds.add(m));
      }
    }
    for (const a of results.inventory) [a.fastMove, ...a.chargedMoves].forEach((m) => moveIds.add(m));
  }
  for (const profile of profiles) {
    for (const a of profile.alternateBuilds ?? []) [a.fastMove, ...a.chargedMoves].forEach((m) => moveIds.add(m));
  }
  const moves: Record<string, SiteMove> = {};
  for (const id of [...moveIds].sort()) {
    const m = idx.moves.get(id);
    if (!m) throw new Error(`Move "${id}" is not in the gamemaster.`);
    moves[id] = { name: m.name, type: m.type, kind: m.energy > 0 ? 'charged' : 'fast' };
  }

  const assets = loadAssetsManifest();
  const site: SiteData = {
    builtAt: new Date().toISOString(),
    season: lineups.season,
    rockets: lineups.rockets.map((r) => ({
      id: r.id,
      name: r.name,
      kind: r.kind,
      type: r.type,
      gender: r.gender,
      quote: r.quote,
      portrait: portraitFor(r),
      slots: r.slots.map((s) => ({
        catchable: s.catchable,
        options: s.options.map((o) => ({ speciesId: o.speciesId, name: o.name })),
      })),
    })),
    species,
    moves,
    inventory: [...owned.values()].map(({ pokemon, exclusive }) => {
      const protectedMoves = [pokemon.fastMove, ...pokemon.chargedMoves].filter((move) => exclusive.has(move));
      return { ...pokemon, chargedMoves: [...pokemon.chargedMoves], ...(protectedMoves.length ? { protectedMoves } : {}) };
    }),
    profiles,
    versions: {
      gamemaster: {
        source: `https://github.com/pvpoke/pvpoke/tree/${meta.upstreamCommit}`,
        commit: meta.upstreamCommit,
        commitDate: meta.upstreamCommitDate,
        relevantHash: meta.relevantHash,
      },
      lineups: { source: lineups.source.url, season: lineups.season, fetchedAt: lineups.source.fetchedAt },
      mechanicsProfile,
      inventory: { count: inventory.pokemon.length, sha256: inventorySha256 },
      assets: assets
        ? { source: assets.source, commit: assets.upstreamCommit, commitDate: assets.upstreamCommitDate }
        : null,
    },
  };
  for (const profile of profiles) {
    if (profile.sample || profile.inputs.gamemasterRelevantHash !== current.relevantHash ||
      profile.inputs.mechanicsProfile !== mechanicsProfile) continue;
    const ctx = createContext({ gamemaster: gm, profile: mechanics, trainerLevel: profile.inputs.trainerLevel });
    profile.eliteBuildMoves = eliteBuildMoves(ctx, lineups, site, profile);
  }
  return site;
}

/** Problems worth printing during a site build. */
export function siteDataWarnings(data: SiteData): string[] {
  const out: string[] = [];
  const noIcon = Object.entries(data.species)
    .filter(([, s]) => !s.icon)
    .map(([id]) => id);
  if (noIcon.length) out.push(`No icon for ${noIcon.join(', ')}. Run \`pnpm sync:assets\`.`);
  for (const p of data.profiles) {
    if (p.sample) out.push(`${p.profile}: showing the sample results (${p.file}).`);
    for (const s of p.stale) out.push(`${p.profile}: results are stale: ${s}.`);
    for (const i of p.issues) out.push(`${p.profile}: dropped ${i}`);
  }
  return out;
}
