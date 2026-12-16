import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parse, type HTMLElement } from 'node-html-parser';
import type { Gamemaster } from './gamemaster.ts';
import { paths } from './paths.ts';

export type RocketKind = 'grunt' | 'leader' | 'boss';

export interface DefenderOption {
  /** Display name as leekduck shows it, e.g. "Galarian Weezing". */
  name: string;
  /** pvpoke speciesId of the non-shadow form. The engine applies the shadow modifiers. */
  speciesId: string;
  shinyAvailable: boolean;
  /**
   * Relative chance this option appears in its slot. Omitted = uniform, which is the default
   * assumption until better data exists.
   */
  weight?: number;
}

export interface LineupSlot {
  /** The defender in this slot is the shadow you can catch afterwards. */
  catchable: boolean;
  options: DefenderOption[];
}

export interface Rocket {
  /** Stable slug of the leekduck name, e.g. "normal-type-male-grunt". */
  id: string;
  name: string;
  kind: RocketKind;
  /** Grunt specialty type; null for leaders, Giovanni and the untyped grunts. */
  type: string | null;
  gender: 'male' | 'female' | null;
  /** Not unique on its own: both Water grunts share one, as do the untyped male and female grunts. */
  quote: string;
  slots: [LineupSlot, LineupSlot, LineupSlot];
}

export interface LineupSnapshot {
  /** The date leekduck says the lineups were updated; identifies the shadow season. */
  season: string;
  source: { url: string; fetchedAt: string };
  rockets: Rocket[];
}

// ---------------------------------------------------------------------------
// Parsing leekduck.com/rocket-lineups/

export interface RawDefender {
  name: string;
  types: string[];
  shinyAvailable: boolean;
}

export interface RawRocket {
  name: string;
  title: string;
  quote: string;
  slots: Array<{ catchable: boolean; defenders: RawDefender[] }>;
}

export interface RawLineupPage {
  updated: string;
  rockets: RawRocket[];
}

/** leekduck uses non-breaking spaces in some names ("Male&nbsp;Grunt"); collapse them. */
const clean = (s: string | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
const text = (el: HTMLElement | null) => clean(el?.text);

export function parseLeekduckLineups(html: string): RawLineupPage {
  const root = parse(html);
  const datetime = root.querySelector('.page-date time')?.getAttribute('datetime');
  const updated = datetime?.slice(0, 10);
  if (!updated || !/^\d{4}-\d{2}-\d{2}$/.test(updated)) {
    throw new Error('Could not find the "Updated on" date on the lineup page; the page layout may have changed.');
  }

  const rockets = root.querySelectorAll('.rocket-profile').map((profile): RawRocket => {
    const slots = profile.querySelectorAll('.lineup-info .slot').map((slot) => ({
      catchable: slot.classList.contains('encounter'),
      defenders: slot.querySelectorAll('.shadow-pokemon').map((p) => ({
        name: clean(p.getAttribute('data-pokemon')),
        types: [p.getAttribute('data-type1'), p.getAttribute('data-type2')]
          .filter((t): t is string => !!t && t.toLowerCase() !== 'none')
          .map((t) => t.toLowerCase()),
        shinyAvailable: !!p.querySelector('.shiny-icon'),
      })),
    }));
    return {
      name: text(profile.querySelector('.employee-info .name')),
      title: text(profile.querySelector('.employee-info .title')),
      quote: text(profile.querySelector('.quote-text')),
      slots,
    };
  });

  if (rockets.length === 0) throw new Error('No .rocket-profile entries found; the page layout may have changed.');
  return { updated, rockets };
}

// ---------------------------------------------------------------------------
// Normalizing to pvpoke species IDs

const REGIONAL_PREFIXES: Record<string, string> = {
  Alolan: 'alolan',
  Galarian: 'galarian',
  Hisuian: 'hisuian',
  Paldean: 'paldean',
};

export function guessSpeciesId(name: string): string {
  let base = name.trim();
  let suffix = '';
  for (const [prefix, form] of Object.entries(REGIONAL_PREFIXES)) {
    if (base.startsWith(`${prefix} `)) {
      base = base.slice(prefix.length + 1);
      suffix = `_${form}`;
    }
  }
  const slug = base
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/♀/g, ' female')
    .replace(/♂/g, ' male')
    .replace(/['’.:]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return slug + suffix;
}

export function resolveSpeciesId(
  name: string,
  knownIds: ReadonlySet<string>,
  overrides: Readonly<Record<string, string>>,
): string | undefined {
  const id = overrides[name] ?? guessSpeciesId(name);
  return knownIds.has(id) ? id : undefined;
}

export function loadSpeciesOverrides(): Record<string, string> {
  if (!existsSync(paths.speciesOverrides)) return {};
  const { overrides } = JSON.parse(readFileSync(paths.speciesOverrides, 'utf8')) as {
    overrides: Record<string, string>;
  };
  return overrides;
}

const slugify = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

function kindFromTitle(title: string): RocketKind {
  if (/boss/i.test(title)) return 'boss';
  if (/leader/i.test(title)) return 'leader';
  if (/grunt/i.test(title)) return 'grunt';
  throw new Error(`Unknown rocket title "${title}"`);
}

export interface NormalizeResult {
  rockets: Rocket[];
  /** Names that did not resolve to a pvpoke species. Add them to species-overrides.json. */
  unresolved: string[];
  /** Resolved, but leekduck's types disagree with pvpoke's: usually a wrong regional form. */
  typeMismatches: Array<{ name: string; speciesId: string; leekduck: string[]; pvpoke: string[] }>;
}

export function normalizeLineups(
  raw: RawLineupPage,
  gm: Gamemaster,
  overrides: Readonly<Record<string, string>>,
): NormalizeResult {
  const byId = new Map(gm.pokemon.map((p) => [p.speciesId, p]));
  const knownIds = new Set(byId.keys());
  const unresolved = new Set<string>();
  const typeMismatches: NormalizeResult['typeMismatches'] = [];
  const checked = new Set<string>();

  const rockets = raw.rockets.map((r): Rocket => {
    if (r.slots.length !== 3) throw new Error(`${r.name} has ${r.slots.length} slots, expected 3`);
    const kind = kindFromTitle(r.title);
    const typeMatch = /^(\w+)-type\b/i.exec(r.name);
    const genderMatch = /\b(male|female)\b/i.exec(r.name);

    const slots = r.slots.map((slot) => ({
      catchable: slot.catchable,
      options: slot.defenders.map((d): DefenderOption => {
        const speciesId = resolveSpeciesId(d.name, knownIds, overrides);
        if (!speciesId) {
          unresolved.add(d.name);
          return { name: d.name, speciesId: '', shinyAvailable: d.shinyAvailable };
        }
        if (!checked.has(d.name)) {
          checked.add(d.name);
          const pvpokeTypes = byId.get(speciesId)!.types.filter((t) => t !== 'none');
          if ([...pvpokeTypes].sort().join() !== [...d.types].sort().join()) {
            typeMismatches.push({ name: d.name, speciesId, leekduck: d.types, pvpoke: pvpokeTypes });
          }
        }
        return { name: d.name, speciesId, shinyAvailable: d.shinyAvailable };
      }),
    })) as Rocket['slots'];

    return {
      id: slugify(r.name),
      name: r.name,
      kind,
      type: typeMatch ? typeMatch[1]!.toLowerCase() : null,
      gender: genderMatch ? (genderMatch[1]!.toLowerCase() as 'male' | 'female') : null,
      quote: r.quote,
      slots,
    };
  });

  return { rockets, unresolved: [...unresolved].sort(), typeMismatches };
}

// ---------------------------------------------------------------------------
// Snapshots on disk: data/lineups/<season>.json

export function snapshotPath(season: string): string {
  return path.join(paths.lineupsDir, `${season}.json`);
}

export function listSeasons(): string[] {
  if (!existsSync(paths.lineupsDir)) return [];
  return readdirSync(paths.lineupsDir)
    .filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f))
    .map((f) => f.slice(0, 10))
    .sort();
}

export function loadLineups(season?: string): LineupSnapshot {
  const target = season ?? listSeasons().at(-1);
  if (!target) throw new Error('No lineup snapshots yet. Run `pnpm sync:lineups`.');
  return JSON.parse(readFileSync(snapshotPath(target), 'utf8')) as LineupSnapshot;
}

/** Human-readable summary of how two snapshots' lineups differ. */
export function diffLineups(before: Rocket[], after: Rocket[]): string[] {
  const out: string[] = [];
  const prev = new Map(before.map((r) => [r.id, r]));
  const next = new Map(after.map((r) => [r.id, r]));
  for (const id of next.keys()) if (!prev.has(id)) out.push(`+ ${next.get(id)!.name}`);
  for (const id of prev.keys()) if (!next.has(id)) out.push(`- ${prev.get(id)!.name}`);
  for (const [id, r] of next) {
    const p = prev.get(id);
    if (!p) continue;
    if (p.quote !== r.quote) out.push(`~ ${r.name}: quote "${p.quote}" → "${r.quote}"`);
    r.slots.forEach((slot, i) => {
      const a = p.slots[i]!.options.map((o) => o.name).join(', ');
      const b = slot.options.map((o) => o.name).join(', ');
      if (a !== b) out.push(`~ ${r.name} slot ${i + 1}: ${a} → ${b}`);
      if (p.slots[i]!.catchable !== slot.catchable) out.push(`~ ${r.name} slot ${i + 1}: catchable ${slot.catchable}`);
    });
  }
  return out;
}
