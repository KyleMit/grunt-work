import type { GmPokemon } from '../data/gamemaster.ts';
import { exclusiveMoves, type Inventory } from '../data/inventory.ts';
import type { LevelProfile } from '../data/results.ts';
import { EXCLUDED_MOVES } from '../engine/moves.ts';
import type { Ivs } from '../engine/stats.ts';
import { buildAttacker, movePoolEntry, type AttackerSpec, type EngineContext } from '../engine/team.ts';
import type { Combatant } from '../engine/stats.ts';

/** A Pokémon the optimizer may use, with every moveset it may run. */
export interface Build {
  /** Unique id: `species:variant` for ideal builds, the inventory id for yours. */
  key: string;
  /** A team never holds two builds of one group: the species (ideal) or the physical Pokémon (yours). */
  group: string;
  speciesId: string;
  variant: 'normal' | 'shadow' | 'purified';
  level: number;
  ivs: Ivs;
  inventoryId?: string;
  fastMoves: readonly string[];
  chargedMoves: readonly string[];
  /** The owned exclusive charged moves that every candidate must include. */
  requiredChargedMoves?: readonly string[];
  /** Charged moves it runs: 2, or 1 for an owned Pokémon without its second move unlocked. */
  chargedCount: 1 | 2;
}

export interface Moveset {
  fast: string;
  charged: readonly string[];
}

export function movesetKey(m: Moveset): string {
  return `${m.fast}/${[...m.charged].sort().join('+')}`;
}

/** One build with one moveset: what the duel and team simulations take. */
export interface Candidate {
  key: string;
  build: Build;
  moveset: Moveset;
  spec: AttackerSpec;
  combatant: Combatant;
}

export function makeCandidate(ctx: EngineContext, build: Build, moveset: Moveset): Candidate {
  const spec: AttackerSpec = {
    speciesId: build.speciesId,
    variant: build.variant,
    level: build.level,
    ivs: build.ivs,
    fastMove: moveset.fast,
    chargedMoves: moveset.charged,
    ...(build.inventoryId ? { inventoryId: build.inventoryId } : {}),
  };
  return { key: `${build.key}|${movesetKey(moveset)}`, build, moveset, spec, combatant: buildAttacker(ctx, spec) };
}

// ---------------------------------------------------------------------------
// Ideal pool

/** Tags that rule a gamemaster entry out of ideal teams (docs/decisions.md: no megas). */
const EXCLUDED_TAGS = new Set(['mega', 'supermega', 'duplicate', 'duplicateeuic', 'teambuilderexclude']);
/** Pokémon at the budget profile's lower level (L40): legendary and mythical (docs/decisions.md). */
const BUDGET_L40_TAGS = new Set(['legendary', 'mythical']);
const HUNDO: Ivs = { atk: 15, def: 15, hp: 15 };

export function budgetLevel(p: GmPokemon, profile: LevelProfile): number {
  if (profile === 'max') return 50;
  return (p.tags ?? []).some((t) => BUDGET_L40_TAGS.has(t)) ? 40 : 50;
}

/**
 * Every released, non-mega species in its normal form, plus its shadow form where pvpoke lists
 * it as shadow-eligible, at the level profile with 15/15/15 IVs. Pokémon that change form in
 * battle (Aegislash, Morpeko…) are left out: the engine doesn't model form changes.
 * Elite and legacy moves are allowed (ideal teams show what's worth building).
 */
export function idealBuilds(ctx: EngineContext, levelProfile: LevelProfile): Build[] {
  const builds: Build[] = [];
  for (const p of ctx.pokemon.values()) {
    if (p.released === false || p.speciesId.endsWith('_shadow')) continue;
    if ((p.tags ?? []).some((t) => EXCLUDED_TAGS.has(t))) continue;
    if ((p as GmPokemon & { formChange?: unknown }).formChange) continue;
    const level = budgetLevel(p, levelProfile);
    const variants: Build['variant'][] = ctx.shadowEligible.has(p.speciesId) ? ['normal', 'shadow'] : ['normal'];
    for (const variant of variants) {
      const moves = movePoolEntry(ctx, p.speciesId, variant === 'shadow');
      const fastMoves = moves.fastMoves.filter((m) => !EXCLUDED_MOVES.has(m));
      const chargedMoves = moves.chargedMoves.filter((m) => !EXCLUDED_MOVES.has(m));
      if (!fastMoves.length || !chargedMoves.length) continue;
      builds.push({
        key: `${p.speciesId}:${variant}`,
        group: p.speciesId,
        speciesId: p.speciesId,
        variant,
        level,
        ivs: HUNDO,
        fastMoves,
        chargedMoves,
        chargedCount: 2,
      });
    }
  }
  return builds;
}

// ---------------------------------------------------------------------------
// Your Pokémon

/**
 * Each owned Pokémon at its real level and IVs, with every moveset a regular TM can give it: the
 * species' current pool (no elite or legacy moves) plus the moves it already knows. It keeps its
 * number of unlocked charged moves and all learned exclusive moves. `lockedMoveset` keeps the entire moveset.
 */
export function ownedBuilds(ctx: EngineContext, inventory: Inventory): Build[] {
  return inventory.pokemon.map((p) => {
    if (!ctx.pokemon.has(p.speciesId)) throw new Error(`Inventory ${p.id}: unknown species ${p.speciesId}`);
    const species = movePoolEntry(ctx, p.speciesId, p.variant === 'shadow');
    const special = exclusiveMoves(species);
    const requiredChargedMoves = p.chargedMoves.filter((move) => special.has(move));
    const tm = (pool: string[], known: readonly string[]) =>
      [...new Set([...known, ...pool.filter((m) => !special.has(m) && !EXCLUDED_MOVES.has(m))])];
    return {
      key: p.id,
      group: p.id,
      speciesId: p.speciesId,
      variant: p.variant,
      level: p.level,
      ivs: p.ivs,
      inventoryId: p.id,
      fastMoves: p.lockedMoveset || special.has(p.fastMove) ? [p.fastMove] : tm(species.fastMoves, [p.fastMove]),
      chargedMoves: p.lockedMoveset || requiredChargedMoves.length === p.chargedMoves.length
        ? [...p.chargedMoves]
        : tm(species.chargedMoves, p.chargedMoves),
      ...(requiredChargedMoves.length ? { requiredChargedMoves } : {}),
      chargedCount: p.chargedMoves.length as 1 | 2,
    };
  });
}

/** The build restricted to one moveset (a Pokémon whose moveset is settled for the season). */
export function lockBuild(build: Build, moveset: Moveset): Build {
  if (
    !build.fastMoves.includes(moveset.fast) ||
    moveset.charged.length !== build.chargedCount ||
    new Set(moveset.charged).size !== moveset.charged.length ||
    moveset.charged.some((move) => !build.chargedMoves.includes(move)) ||
    build.requiredChargedMoves?.some((move) => !moveset.charged.includes(move))
  ) {
    throw new Error(`Unavailable moveset for ${build.key}: ${movesetKey(moveset)}`);
  }
  return { ...build, fastMoves: [moveset.fast], chargedMoves: [...moveset.charged] };
}
