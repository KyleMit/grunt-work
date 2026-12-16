import { cpmForLevel } from '../data/cpm.ts';
import type { GmPokemon } from '../data/gamemaster.ts';
import type { MechanicsProfile } from '../data/mechanics.ts';
import type { RocketKind } from '../data/lineups.ts';
import type { BattleMove } from './moves.ts';

/** Unmodified battle stats. Shadow and stat-stage multipliers are applied per hit (pvpoke order). */
export interface Stats {
  atk: number;
  def: number;
  hp: number;
}

export interface Combatant extends Stats {
  /** Label for logs and results, e.g. "machamp (shadow)". */
  name: string;
  speciesId: string;
  types: readonly [string, string];
  shadow: boolean;
  fast: BattleMove;
  /** One or two for the player; exactly one for a Rocket Pokémon. */
  charged: readonly BattleMove[];
}

export interface Ivs {
  atk: number;
  def: number;
  hp: number;
}

/**
 * Player stats as pvpoke computes them (Pokemon.js L379-L381): CPM × (base + IV), HP floored with
 * a minimum of 10. Shadow doesn't change these; it's a damage multiplier.
 */
export function playerStats(base: GmPokemon['baseStats'], ivs: Ivs, level: number): Stats {
  const cpm = cpmForLevel(level);
  return {
    atk: cpm * (base.atk + ivs.atk),
    def: cpm * (base.def + ivs.def),
    hp: Math.max(Math.floor(cpm * (base.hp + ivs.hp)), 10),
  };
}

// The IV and HP formulas multiply small integers by thirds and fifths (2/3, 0.6). A product that
// is mathematically an integer can land a hair below it in binary floating point, so floor with
// a tolerance far smaller than the 1/3 and 1/5 steps the true values move in.
const floorExact = (x: number) => Math.floor(x + 1e-9);

export function rocketRank(profile: MechanicsProfile, kind: RocketKind): number {
  return profile.rocketStats.rankMultiplier[kind];
}

/**
 * Rocket Pokémon stats (Venonic 2023; see docs/mechanics-prior-art.md §2):
 * attack IV floor(2/3·base + 25), defence IV 15, HP floor(floor(0.6·(base + 15)) · rCPM · rank).
 * `rcpm` is passed in (normally `rocketCpm(profile, trainerLevel)`) so tests can use older tables.
 */
export function rocketStats(base: GmPokemon['baseStats'], rcpm: number, rank: number, profile: MechanicsProfile): Stats {
  const s = profile.rocketStats;
  const attackIv = floorExact(s.attackIvFromBase.factor * base.atk + s.attackIvFromBase.offset);
  return {
    atk: (base.atk + attackIv) * rcpm * rank,
    def: (base.def + s.defenseIv) * rcpm * rank,
    hp: Math.floor(floorExact(s.hpFactor * (base.hp + s.hpIv)) * rcpm * rank),
  };
}

export function typesOf(p: GmPokemon): readonly [string, string] {
  return [p.types[0], p.types[1] ?? 'none'];
}
