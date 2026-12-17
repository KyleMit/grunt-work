/**
 * View logic with no DOM or React: which teams a rocket offers, how its weakness grid is laid out,
 * and which moves need a TM. Unit-tested from test/site.test.ts.
 */
import type {
  SiteAttacker,
  SiteData,
  SiteOwned,
  SiteResults,
  SiteRocket,
  SiteRocketResult,
  SiteTeam,
  Tier,
} from '../../src/site/types.ts';

// ---------------------------------------------------------------------------
// Team picker

export type OptionKind = Tier | 'yours';

export interface TeamOption {
  kind: OptionKind;
  label: string;
  team: SiteTeam;
}

const TIER_LABEL: Record<Tier, string> = { S: 'S-Tier', AA: 'AA-Tier', A: 'A-Tier' };

/**
 * S-Tier, AA-Tier, then Yours when the owner has a team; S, AA and A-Tier otherwise (e.g. no
 * Pokémon uploaded). Missing entries are skipped.
 */
export function teamOptions(result: SiteRocketResult | undefined): TeamOption[] {
  if (!result) return [];
  const tier = (t: Tier): TeamOption[] => {
    const team = result.ideal.find((x) => x.tier === t);
    return team ? [{ kind: t, label: TIER_LABEL[t], team }] : [];
  };
  const third: TeamOption[] = result.yours ? [{ kind: 'yours', label: 'Yours', team: result.yours }] : tier('A');
  return [...tier('S'), ...tier('AA'), ...third];
}

/** Yours by default, else the first (best) tier. */
export function defaultOption(options: TeamOption[]): OptionKind | null {
  return options.find((o) => o.kind === 'yours')?.kind ?? options[0]?.kind ?? null;
}

export function orderedAttackers(team: SiteTeam): SiteAttacker[] {
  return team.attackOrder?.map((index) => team.attackers[index]!) ?? team.attackers;
}

// ---------------------------------------------------------------------------
// Weakness grid

export interface WeaknessIcon {
  type: string;
  double: boolean;
}

export interface GridCell {
  speciesId: string;
  name: string;
  /** Weaknesses the team's moves hit. */
  lit: WeaknessIcon[];
  /** Every other weakness. */
  dim: WeaknessIcon[];
  trap: boolean;
  risky: boolean;
  soloRisk?: { attacker: SiteAttacker; faintChance: number };
  attackType: string | null;
}

/** Every move type the team brings (fast and charged). */
export function teamAttackTypes(team: SiteTeam, data: Pick<SiteData, 'moves'>): Set<string> {
  const out = new Set<string>();
  for (const a of team.attackers) {
    for (const m of [a.fastMove, ...a.chargedMoves]) {
      const move = data.moves[m];
      if (move) out.add(move.type);
    }
  }
  return out;
}

type GridRow = (GridCell | null)[];
const MAX_GRID_LAYOUTS = 1_000;

/** Lists placements in lexicographic order of their column indices, starting with the packed row. */
function* rowPlacements(cells: GridCell[], width: number): Generator<GridRow> {
  yield cells;
  const slack = width - cells.length;
  if (slack === 0) return;

  const columns = cells.map((_, i) => i);
  while (true) {
    // Advance the rightmost index that can move and pack the indices after it.
    let i = columns.length - 1;
    while (i >= 0 && columns[i] === slack + i) i--;
    if (i < 0) return;
    columns[i] = columns[i]! + 1;
    for (let j = i + 1; j < columns.length; j++) columns[j] = columns[j - 1]! + 1;

    const row = Array<GridCell | null>(columns.at(-1)! + 1).fill(null);
    for (const [j, column] of columns.entries()) row[column] = cells[j]!;
    yield row;
  }
}

function answerType(cell: GridCell | null | undefined): string | null {
  return cell && !cell.trap && !cell.risky ? cell.attackType : null;
}

function alignmentScore(rows: GridRow[]): number {
  let score = 0;
  for (const [i, row] of rows.entries()) {
    for (const [column, cell] of row.entries()) {
      const type = answerType(cell);
      if (!type) continue;
      for (let previous = 0; previous < i; previous++) {
        if (answerType(rows[previous]![column]) === type) score++;
      }
    }
  }
  return score;
}

function alignAnswerColumns(rows: GridCell[][]): GridRow[] {
  const width = Math.max(3, ...rows.map((row) => row.length));
  const options: GridRow[][] = [];
  let layoutCount = 1;
  for (const row of rows) {
    const placements: GridRow[] = [];
    for (const placement of rowPlacements(row, width)) {
      placements.push(placement);
      if (layoutCount * placements.length > MAX_GRID_LAYOUTS) return rows;
    }
    layoutCount *= placements.length;
    options.push(placements);
  }
  if (layoutCount === 1) return rows;

  let best: GridRow[] = rows;
  let bestScore = 0;
  const candidate: GridRow[] = [];
  function search(round: number) {
    if (round === options.length) {
      const score = alignmentScore(candidate);
      // Moving left to right through the rounds visits the most packed layout in a tie first.
      if (score > bestScore) {
        best = [...candidate];
        bestScore = score;
      }
      return;
    }
    for (const placement of options[round]!) {
      candidate[round] = placement;
      search(round + 1);
    }
  }
  search(0);
  return best;
}

/**
 * One row per lineup slot. With a team, defenders line up by the type that answers them: the type
 * answering the most defenders in the whole lineup comes first, odd ones out next to last and
 * defenders with no answer last. Add blanks only when they align more answers across rounds.
 * Without a team the lineup order is kept and nothing is lit.
 */
export function weaknessGrid(
  rocket: SiteRocket,
  team: SiteTeam | null,
  data: Pick<SiteData, 'species' | 'moves'>,
): (GridCell | null)[][] {
  const attackTypes = team ? teamAttackTypes(team, data) : new Set<string>();
  const typeCount = new Map<string, number>();
  if (team) {
    for (const slot of team.matchups) {
      for (const m of slot) {
        if (!m.attackType) continue;
        typeCount.set(m.attackType, (typeCount.get(m.attackType) ?? 0) + 1);
      }
    }
  }
  const typeRank = [...typeCount.entries()].sort((a, b) => b[1] - a[1]).map(([t]) => t);

  const rows = rocket.slots.map((slot, i) => {
    const cells = slot.options.map((o, j): GridCell & { order: number[] } => {
      const sp = data.species[o.speciesId];
      const m = team?.matchups[i]?.[j];
      const weak = (sp?.weaknesses ?? []).map((w) => ({ type: w.type, double: w.multiplier > 2 }));
      const risky = !!m && m.attacker === null;
      const fallback = m?.soloRisk && team?.attackers[m.soloRisk.attacker];
      const trap = !!m?.trap;
      const rank = m?.attackType ? typeRank.indexOf(m.attackType) : typeRank.length;
      return {
        speciesId: o.speciesId,
        // Leek Duck's name ("Galarian Weezing") is shorter than PvPoke's ("Weezing (Galarian)").
        name: o.name || sp?.name || o.speciesId,
        lit: weak.filter((w) => attackTypes.has(w.type)),
        dim: weak.filter((w) => !attackTypes.has(w.type)),
        trap,
        risky,
        ...(fallback && m?.soloRisk ? { soloRisk: { attacker: fallback, faintChance: m.soloRisk.faintChance } } : {}),
        attackType: m?.attackType ?? null,
        order: team ? [risky ? 2 : trap ? 1 : 0, rank, m?.attacker ?? 99, j] : [j],
      };
    });
    cells.sort((a, b) => {
      for (let k = 0; k < a.order.length; k++) if (a.order[k] !== b.order[k]) return a.order[k]! - b.order[k]!;
      return 0;
    });
    return cells.map(({ order: _, ...cell }) => cell);
  });
  return team ? alignAnswerColumns(rows) : rows;
}

// ---------------------------------------------------------------------------
// Moves and TMs

export interface MoveChange {
  /** A fast or charged TM (Elite TM when `elite`). */
  tm: boolean;
  /** The second charged move must be unlocked first. */
  unlock: boolean;
  elite: boolean;
  /** Name of the current move this one replaces. */
  replaces: string | null;
}

export interface MemberMove {
  moveId: string;
  name: string;
  type: string;
  kind: 'fast' | 'charged';
  change: MoveChange | null;
}

/**
 * The attacker's moves, marking where they differ from what the owned Pokémon knows now: a TM
 * (replacing a current move) or unlocking the second charged move.
 */
export function memberMoves(
  attacker: Pick<SiteAttacker, 'speciesId' | 'fastMove' | 'chargedMoves'>,
  owned: Pick<SiteOwned, 'fastMove' | 'chargedMoves'> | undefined,
  data: Pick<SiteData, 'species' | 'moves'>,
): MemberMove[] {
  const elite = new Set(data.species[attacker.speciesId]?.eliteMoves ?? []);
  const name = (id: string) => data.moves[id]?.name ?? id;
  const make = (id: string, kind: 'fast' | 'charged', change: MoveChange | null): MemberMove => ({
    moveId: id,
    name: name(id),
    type: data.moves[id]?.type ?? 'normal',
    kind,
    change,
  });

  const out: MemberMove[] = [];
  const fastChange =
    owned && owned.fastMove !== attacker.fastMove
      ? { tm: true, unlock: false, elite: elite.has(attacker.fastMove), replaces: name(owned.fastMove) }
      : null;
  out.push(make(attacker.fastMove, 'fast', fastChange));

  const current = owned?.chargedMoves ?? attacker.chargedMoves;
  const spare = current.filter((m) => !attacker.chargedMoves.includes(m));
  for (const id of attacker.chargedMoves) {
    if (!owned || current.includes(id)) {
      out.push(make(id, 'charged', null));
      continue;
    }
    const replaced = spare.shift();
    out.push(
      make(id, 'charged', {
        tm: replaced !== undefined,
        unlock: replaced === undefined,
        elite: elite.has(id),
        replaces: replaced ? name(replaced) : null,
      }),
    );
  }
  return out;
}

export function changeLabel(c: MoveChange): string {
  if (c.unlock) return c.elite ? '2nd move · Elite TM' : '2nd move';
  return c.elite ? 'Elite TM' : 'TM';
}

// ---------------------------------------------------------------------------
// My Pokémon

export type TagTone = 'team' | 'warn' | 'info';

export interface OwnedRow {
  owned: SiteOwned;
  name: string;
  teams: number;
  rocketIds: string[];
  /** The season's moveset when it differs from the current one. */
  seasonMoves: MemberMove[] | null;
  tags: Array<{ tone: TagTone; text: string }>;
}

export function ownedRows(data: Pick<SiteData, 'inventory' | 'species' | 'moves'>, results: SiteResults | undefined): OwnedRow[] {
  const assigned = new Map((results?.inventory ?? []).map((a) => [a.inventoryId, a]));
  const rows = data.inventory.map((owned): OwnedRow => {
    const sp = data.species[owned.speciesId];
    const a = assigned.get(owned.id);
    const season = a ? memberMoves({ speciesId: owned.speciesId, ...a }, owned, data) : null;
    const needsChange = !!season?.some((m) => m.change);
    const teams = a?.rocketIds.length ?? 0;
    const tags: OwnedRow['tags'] = [];
    tags.push(teams ? { tone: 'team', text: `${teams} ${teams === 1 ? 'team' : 'teams'}` } : { tone: 'info', text: 'Unused' });
    if (needsChange) tags.push({ tone: 'warn', text: season!.some((m) => m.change?.tm) ? 'Needs TM' : 'Unlock 2nd move' });
    else if (owned.chargedMoves.length === 1) tags.push({ tone: 'warn', text: 'No 2nd move' });
    if (owned.protectedMoves?.length) tags.push({ tone: 'info', text: 'Protected move' });
    return {
      owned,
      name: sp?.name ?? owned.speciesId,
      teams,
      rocketIds: a?.rocketIds ?? [],
      seasonMoves: needsChange ? season : null,
      tags,
    };
  });
  return rows.sort((a, b) => b.teams - a.teams || (b.owned.cp ?? 0) - (a.owned.cp ?? 0));
}

export interface MissingPokemon {
  speciesId: string;
  variant: 'normal' | 'shadow';
  name: string;
  rockets: number;
  topTierRockets: number;
}

/** Counts each Rocket once across ideal tiers, breaking ties by S-Tier coverage and name. */
export function missingPokemon(data: Pick<SiteData, 'inventory' | 'species'>, results: SiteResults | undefined): MissingPokemon[] {
  if (!results || results.sample) return [];
  const keyOf = (p: Pick<SiteAttacker, 'speciesId' | 'variant'>) =>
    `${p.speciesId}:${p.variant === 'shadow' ? 'shadow' : 'normal'}`;
  const owned = new Set(data.inventory.map(keyOf));
  const missing = new Map<string, MissingPokemon>();
  for (const rocket of Object.values(results.rockets)) {
    const counted = new Set<string>();
    const countedS = new Set<string>();
    for (const team of rocket.ideal) {
      for (const attacker of team.attackers) {
        const key = keyOf(attacker);
        if (owned.has(key)) continue;
        const { speciesId } = attacker;
        const variant = attacker.variant === 'shadow' ? 'shadow' : 'normal';
        const name = data.species[speciesId]?.name ?? speciesId;
        const row = missing.get(key) ?? { speciesId, variant, name, rockets: 0, topTierRockets: 0 };
        if (!counted.has(key)) {
          row.rockets++;
          counted.add(key);
        }
        if (team.tier === 'S' && !countedS.has(key)) {
          row.topTierRockets++;
          countedS.add(key);
        }
        missing.set(key, row);
      }
    }
  }
  return [...missing.values()]
    .sort((a, b) => b.rockets - a.rockets || b.topTierRockets - a.topTierRockets || a.name.localeCompare(b.name) || a.variant.localeCompare(b.variant))
    .slice(0, 15);
}

// ---------------------------------------------------------------------------
// Search

/** Lowercased text a rocket matches on: name, quote, defenders and the profile's team members. */
export function searchText(rocket: SiteRocket, data: Pick<SiteData, 'species'>, result?: SiteRocketResult): string {
  const names = rocket.slots.flatMap((s) => s.options.flatMap((o) => [o.name, data.species[o.speciesId]?.name]));
  const teams = result ? [...(result.yours ? [result.yours] : []), ...result.ideal] : [];
  const members = teams.flatMap((t) => t.attackers.map((a) => data.species[a.speciesId]?.name ?? a.speciesId));
  return [rocket.name, rocket.quote, rocket.kind, ...names, ...members].join(' ').toLowerCase();
}

// ---------------------------------------------------------------------------
// Formatting

export const formatSeconds = (s: number) => {
  const total = Math.round(s);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
};

export const timeRange = (team: SiteTeam) => `${formatSeconds(team.typicalSeconds)}–${formatSeconds(team.worstSeconds)}`;

export const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
