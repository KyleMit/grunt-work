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
  noAnswer: boolean;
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

function alignAnswerColumns(
  cells: GridCell[],
  answerColumns: ReadonlyMap<string, number>,
  width: number,
): (GridCell | null)[] {
  const aligned: (GridCell | null)[] = [];
  for (const [i, cell] of cells.entries()) {
    const type = cell.trap || cell.noAnswer ? null : cell.attackType;
    // Anchor the first defender of each type. Further defenders of that type go beside it.
    const preferred = type && type !== cells[i - 1]?.attackType ? answerColumns.get(type) : undefined;
    const column = preferred ?? aligned.length;
    if (column < aligned.length || column >= width) return cells;
    while (aligned.length < column) aligned.push(null);
    aligned.push(cell);
  }
  return aligned;
}

/**
 * One row per lineup slot. With a team, defenders line up by the type that answers them: the type
 * answering the most defenders in the whole lineup comes first, odd ones out next to last and
 * defenders with no answer last. If the preferred columns cannot fit in order, pack the row.
 * Without a team the lineup order is kept and nothing is lit.
 */
export function weaknessGrid(
  rocket: SiteRocket,
  team: SiteTeam | null,
  data: Pick<SiteData, 'species' | 'moves'>,
): (GridCell | null)[][] {
  const attackTypes = team ? teamAttackTypes(team, data) : new Set<string>();
  const typeCount = new Map<string, number>();
  const answeredTypes = new Set<string>();
  if (team) {
    for (const slot of team.matchups) {
      for (const m of slot) {
        if (!m.attackType) continue;
        typeCount.set(m.attackType, (typeCount.get(m.attackType) ?? 0) + 1);
        if (!m.trap && m.attacker !== null) answeredTypes.add(m.attackType);
      }
    }
  }
  const typeRank = [...typeCount.entries()].sort((a, b) => b[1] - a[1]).map(([t]) => t);
  const answerColumns = new Map(typeRank.filter((type) => answeredTypes.has(type)).map((type, column) => [type, column]));
  const width = Math.max(0, ...rocket.slots.map((slot) => slot.options.length));

  return rocket.slots.map((slot, i) => {
    const cells = slot.options.map((o, j): GridCell & { order: number[] } => {
      const sp = data.species[o.speciesId];
      const m = team?.matchups[i]?.[j];
      const weak = (sp?.weaknesses ?? []).map((w) => ({ type: w.type, double: w.multiplier > 2 }));
      const noAnswer = !!m && m.attacker === null;
      const trap = !!m?.trap;
      const rank = m?.attackType ? typeRank.indexOf(m.attackType) : typeRank.length;
      return {
        speciesId: o.speciesId,
        // Leek Duck's name ("Galarian Weezing") is shorter than PvPoke's ("Weezing (Galarian)").
        name: o.name || sp?.name || o.speciesId,
        lit: weak.filter((w) => attackTypes.has(w.type)),
        dim: weak.filter((w) => !attackTypes.has(w.type)),
        trap,
        noAnswer,
        attackType: m?.attackType ?? null,
        order: team ? [noAnswer ? 2 : trap ? 1 : 0, rank, m?.attacker ?? 99, j] : [j],
      };
    });
    cells.sort((a, b) => {
      for (let k = 0; k < a.order.length; k++) if (a.order[k] !== b.order[k]) return a.order[k]! - b.order[k]!;
      return 0;
    });
    const row = cells.map(({ order: _, ...cell }) => cell);
    return team ? alignAnswerColumns(row, answerColumns, width) : row;
  });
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
    const elite = new Set(sp?.eliteMoves ?? []);
    const season = a ? memberMoves({ speciesId: owned.speciesId, ...a }, owned, data) : null;
    const needsChange = !!season?.some((m) => m.change);
    const teams = a?.rocketIds.length ?? 0;
    const tags: OwnedRow['tags'] = [];
    tags.push(teams ? { tone: 'team', text: `${teams} ${teams === 1 ? 'team' : 'teams'}` } : { tone: 'info', text: 'Unused' });
    if (needsChange) tags.push({ tone: 'warn', text: season!.some((m) => m.change?.tm) ? 'Needs TM' : 'Unlock 2nd move' });
    else if (owned.chargedMoves.length === 1) tags.push({ tone: 'warn', text: 'No 2nd move' });
    if ([owned.fastMove, ...owned.chargedMoves].some((m) => elite.has(m))) tags.push({ tone: 'info', text: 'Elite TM' });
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
