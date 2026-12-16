import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { paths } from './paths.ts';

/** The subset of pvpoke's gamemaster.json this project relies on. */
export interface GmPokemon {
  dex: number;
  speciesId: string;
  speciesName: string;
  baseStats: { atk: number; def: number; hp: number };
  /** Second entry is "none" for single-type Pokémon. */
  types: [string, string];
  fastMoves: string[];
  chargedMoves: string[];
  eliteMoves?: string[];
  legacyMoves?: string[];
  tags?: string[];
  released?: boolean;
  thirdMoveCost?: number | false;
  family?: { id: string; parent?: string; evolutions?: string[] };
}

export interface GmMove {
  moveId: string;
  name: string;
  type: string;
  power: number;
  energy: number;
  energyGain: number;
  cooldown: number;
  turns?: number;
  buffs?: number[];
  buffTarget?: string;
  buffApplyChance?: string;
  buffsSelf?: number[];
  buffsOpponent?: number[];
}

export interface Gamemaster {
  timestamp: string;
  pokemon: GmPokemon[];
  moves: GmMove[];
  shadowPokemon: string[];
  [section: string]: unknown;
}

export interface GamemasterMeta {
  source: string;
  upstreamCommit: string;
  upstreamCommitDate: string;
  upstreamTimestamp: string;
  fetchedAt: string;
  /** sha256 of the upstream file's raw bytes (before reformatting). */
  rawSha256: string;
  sectionHashes: Record<RelevantSection, string>;
  /** Hash of the sections that affect battle results. Results are stale when this changes. */
  relevantHash: string;
}

/** Sections whose changes can change battle results. Cups, rankings etc. are ignored. */
export const RELEVANT_SECTIONS = ['pokemon', 'moves', 'shadowPokemon'] as const;
export type RelevantSection = (typeof RELEVANT_SECTIONS)[number];

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

export function sectionHashes(gm: Gamemaster): Record<RelevantSection, string> {
  return Object.fromEntries(RELEVANT_SECTIONS.map((s) => [s, sha256(JSON.stringify(gm[s]))])) as Record<
    RelevantSection,
    string
  >;
}

export function relevantHash(gm: Gamemaster): string {
  return sha256(RELEVANT_SECTIONS.map((s) => JSON.stringify(gm[s])).join('\n'));
}

let cached: Gamemaster | undefined;

export function loadGamemaster(file = paths.gamemaster): Gamemaster {
  if (file === paths.gamemaster && cached) return cached;
  const gm = JSON.parse(readFileSync(file, 'utf8')) as Gamemaster;
  if (file === paths.gamemaster) cached = gm;
  return gm;
}

export function indexGamemaster(gm: Gamemaster) {
  return {
    pokemon: new Map(gm.pokemon.map((p) => [p.speciesId, p])),
    moves: new Map(gm.moves.map((m) => [m.moveId, m])),
    shadowEligible: new Set(gm.shadowPokemon),
  };
}

// ---------------------------------------------------------------------------
// Diffing, for the change report written on every sync.

const POKEMON_FIELDS = [
  'speciesName',
  'baseStats',
  'types',
  'fastMoves',
  'chargedMoves',
  'eliteMoves',
  'legacyMoves',
  'released',
  'tags',
] as const;

const MOVE_FIELDS = [
  'name',
  'type',
  'power',
  'energy',
  'energyGain',
  'cooldown',
  'turns',
  'buffs',
  'buffTarget',
  'buffApplyChance',
  'buffsSelf',
  'buffsOpponent',
] as const;

export interface FieldChange {
  field: string;
  /** For list fields: entries added and removed. For everything else: before and after. */
  added?: unknown[];
  removed?: unknown[];
  before?: unknown;
  after?: unknown;
}

export interface EntityChange {
  id: string;
  changes: FieldChange[];
}

export interface GamemasterDiff {
  pokemon: { added: string[]; removed: string[]; changed: EntityChange[] };
  moves: { added: string[]; removed: string[]; changed: EntityChange[] };
  shadowPokemon: { added: string[]; removed: string[] };
}

const UNORDERED_LIST_FIELDS = new Set(['fastMoves', 'chargedMoves', 'eliteMoves', 'legacyMoves', 'tags']);

function diffFields<T extends object>(before: T, after: T, fields: readonly string[]): FieldChange[] {
  const out: FieldChange[] = [];
  for (const field of fields) {
    const a = (before as Record<string, unknown>)[field];
    const b = (after as Record<string, unknown>)[field];
    if (UNORDERED_LIST_FIELDS.has(field) && (Array.isArray(a) || Array.isArray(b))) {
      const sa = new Set((a as unknown[] | undefined) ?? []);
      const sb = new Set((b as unknown[] | undefined) ?? []);
      const added = [...sb].filter((x) => !sa.has(x));
      const removed = [...sa].filter((x) => !sb.has(x));
      if (added.length || removed.length) out.push({ field, added, removed });
    } else if (JSON.stringify(a) !== JSON.stringify(b)) {
      out.push({ field, before: a, after: b });
    }
  }
  return out;
}

function diffEntities<T extends object>(
  before: T[],
  after: T[],
  key: (x: T) => string,
  fields: readonly string[],
) {
  const a = new Map(before.map((x) => [key(x), x]));
  const b = new Map(after.map((x) => [key(x), x]));
  const added = [...b.keys()].filter((k) => !a.has(k));
  const removed = [...a.keys()].filter((k) => !b.has(k));
  const changed: EntityChange[] = [];
  for (const [id, next] of b) {
    const prev = a.get(id);
    if (!prev) continue;
    const changes = diffFields(prev, next, fields);
    if (changes.length) changed.push({ id, changes });
  }
  return { added, removed, changed };
}

export function diffGamemaster(before: Gamemaster, after: Gamemaster): GamemasterDiff {
  const sa = new Set(before.shadowPokemon);
  const sb = new Set(after.shadowPokemon);
  return {
    pokemon: diffEntities(before.pokemon, after.pokemon, (p) => p.speciesId, POKEMON_FIELDS),
    moves: diffEntities(before.moves, after.moves, (m) => m.moveId, MOVE_FIELDS),
    shadowPokemon: {
      added: [...sb].filter((x) => !sa.has(x)),
      removed: [...sa].filter((x) => !sb.has(x)),
    },
  };
}

export function isEmptyDiff(diff: GamemasterDiff): boolean {
  return (
    !diff.pokemon.added.length &&
    !diff.pokemon.removed.length &&
    !diff.pokemon.changed.length &&
    !diff.moves.added.length &&
    !diff.moves.removed.length &&
    !diff.moves.changed.length &&
    !diff.shadowPokemon.added.length &&
    !diff.shadowPokemon.removed.length
  );
}

function describeChange(c: FieldChange): string {
  if (c.added || c.removed) {
    const parts = [...(c.added ?? []).map((x) => `+${String(x)}`), ...(c.removed ?? []).map((x) => `-${String(x)}`)];
    return `${c.field}: ${parts.join(', ')}`;
  }
  return `${c.field}: ${JSON.stringify(c.before)} → ${JSON.stringify(c.after)}`;
}

/** Markdown body for CHANGES.md and the console. */
export function formatDiff(diff: GamemasterDiff): string {
  const lines: string[] = [];
  const list = (label: string, ids: string[]) => {
    if (ids.length) lines.push(`- **${label} (${ids.length}):** ${ids.join(', ')}`);
  };
  const changed = (label: string, items: EntityChange[]) => {
    if (!items.length) return;
    lines.push(`- **${label} (${items.length}):**`);
    for (const item of items) lines.push(`  - \`${item.id}\`: ${item.changes.map(describeChange).join('; ')}`);
  };
  list('Pokémon added', diff.pokemon.added);
  list('Pokémon removed', diff.pokemon.removed);
  changed('Pokémon changed', diff.pokemon.changed);
  list('Moves added', diff.moves.added);
  list('Moves removed', diff.moves.removed);
  changed('Moves changed', diff.moves.changed);
  list('Newly shadow-eligible', diff.shadowPokemon.added);
  list('No longer shadow-eligible', diff.shadowPokemon.removed);
  return lines.length ? lines.join('\n') : '- No changes to Pokémon, moves or shadow eligibility.';
}
