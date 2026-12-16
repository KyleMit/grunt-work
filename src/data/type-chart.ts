/**
 * The 18-type effectiveness chart. Which type is strong against which is game data; the
 * multipliers (×1.6, ×0.625, ×0.390625) come from the mechanics profile's `damage` section.
 */

export const TYPES = [
  'normal',
  'fire',
  'water',
  'electric',
  'grass',
  'ice',
  'fighting',
  'poison',
  'ground',
  'flying',
  'psychic',
  'bug',
  'rock',
  'ghost',
  'dragon',
  'dark',
  'steel',
  'fairy',
] as const;
export type PokemonType = (typeof TYPES)[number];

interface Relations {
  /** Super effective against. */
  strong: PokemonType[];
  /** Not very effective against. */
  weak: PokemonType[];
  /** No effect in the main games; double-resisted in GO. */
  immune: PokemonType[];
}

export const TYPE_CHART: Record<PokemonType, Relations> = {
  normal: { strong: [], weak: ['rock', 'steel'], immune: ['ghost'] },
  fire: { strong: ['grass', 'ice', 'bug', 'steel'], weak: ['fire', 'water', 'rock', 'dragon'], immune: [] },
  water: { strong: ['fire', 'ground', 'rock'], weak: ['water', 'grass', 'dragon'], immune: [] },
  electric: { strong: ['water', 'flying'], weak: ['electric', 'grass', 'dragon'], immune: ['ground'] },
  grass: {
    strong: ['water', 'ground', 'rock'],
    weak: ['fire', 'grass', 'poison', 'flying', 'bug', 'dragon', 'steel'],
    immune: [],
  },
  ice: { strong: ['grass', 'ground', 'flying', 'dragon'], weak: ['fire', 'water', 'ice', 'steel'], immune: [] },
  fighting: {
    strong: ['normal', 'ice', 'rock', 'dark', 'steel'],
    weak: ['poison', 'flying', 'psychic', 'bug', 'fairy'],
    immune: ['ghost'],
  },
  poison: { strong: ['grass', 'fairy'], weak: ['poison', 'ground', 'rock', 'ghost'], immune: ['steel'] },
  ground: { strong: ['fire', 'electric', 'poison', 'rock', 'steel'], weak: ['grass', 'bug'], immune: ['flying'] },
  flying: { strong: ['grass', 'fighting', 'bug'], weak: ['electric', 'rock', 'steel'], immune: [] },
  psychic: { strong: ['fighting', 'poison'], weak: ['psychic', 'steel'], immune: ['dark'] },
  bug: {
    strong: ['grass', 'psychic', 'dark'],
    weak: ['fire', 'fighting', 'poison', 'flying', 'ghost', 'steel', 'fairy'],
    immune: [],
  },
  rock: { strong: ['fire', 'ice', 'flying', 'bug'], weak: ['fighting', 'ground', 'steel'], immune: [] },
  ghost: { strong: ['psychic', 'ghost'], weak: ['dark'], immune: ['normal'] },
  dragon: { strong: ['dragon'], weak: ['steel'], immune: ['fairy'] },
  dark: { strong: ['psychic', 'ghost'], weak: ['fighting', 'dark', 'fairy'], immune: [] },
  steel: { strong: ['ice', 'rock', 'fairy'], weak: ['fire', 'water', 'electric', 'steel'], immune: [] },
  fairy: { strong: ['fighting', 'dragon', 'dark'], weak: ['fire', 'poison', 'steel'], immune: [] },
};

export interface EffectivenessMultipliers {
  superEffective: number;
  resisted: number;
  doubleResisted: number;
}

export const isPokemonType = (t: string): t is PokemonType => (TYPES as readonly string[]).includes(t);

/** Multiplier of an attack of `attack` type against a defender with `defenderTypes` ("none" is ignored). */
export function effectiveness(attack: string, defenderTypes: readonly string[], m: EffectivenessMultipliers): number {
  if (!isPokemonType(attack)) return 1;
  const rel = TYPE_CHART[attack];
  let mult = 1;
  for (const t of defenderTypes) {
    if (!isPokemonType(t)) continue;
    if (rel.strong.includes(t)) mult *= m.superEffective;
    else if (rel.weak.includes(t)) mult *= m.resisted;
    else if (rel.immune.includes(t)) mult *= m.doubleResisted;
  }
  return mult;
}

export interface Weakness {
  type: PokemonType;
  /** e.g. 1.6, or 2.56 for a double weakness. */
  multiplier: number;
}

/** Attack types that are super effective against the defender, strongest first, then in chart order. */
export function weaknesses(defenderTypes: readonly string[], m: EffectivenessMultipliers): Weakness[] {
  return TYPES.map((type) => ({ type, multiplier: effectiveness(type, defenderTypes, m) }))
    .filter((w) => w.multiplier > 1.0001)
    .sort((a, b) => b.multiplier - a.multiplier || TYPES.indexOf(a.type) - TYPES.indexOf(b.type));
}
