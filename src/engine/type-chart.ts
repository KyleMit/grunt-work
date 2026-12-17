import type { MechanicsProfile } from '../data/mechanics.ts';

/**
 * Pokémon GO type chart, ported from pvpoke's DamageCalculator.getTypeTraits (MIT), pinned to
 * the commit the vendored gamemaster comes from:
 * https://github.com/pvpoke/pvpoke/blob/e19c05632673bfa9b5f4ea6e4516fb76e1c5297e/src/js/battle/DamageCalculator.js#L160-L282
 *
 * The gamemaster has no type section, so the chart lives here. The multipliers themselves
 * (1.6 / 0.625 / 0.390625) come from the mechanics profile.
 */

export const TYPES = [
  'normal',
  'fighting',
  'flying',
  'poison',
  'ground',
  'rock',
  'bug',
  'ghost',
  'steel',
  'fire',
  'water',
  'grass',
  'electric',
  'psychic',
  'ice',
  'dragon',
  'dark',
  'fairy',
] as const;
export type PokemonType = (typeof TYPES)[number];

interface Traits {
  weaknesses: readonly string[];
  resistances: readonly string[];
  immunities: readonly string[];
}

/** Defensive traits per type: which attacking types hit it for 1.6, 0.625 and 0.390625. */
export const TYPE_TRAITS: Readonly<Record<PokemonType, Traits>> = {
  normal: { resistances: [], weaknesses: ['fighting'], immunities: ['ghost'] },
  fighting: { resistances: ['rock', 'bug', 'dark'], weaknesses: ['flying', 'psychic', 'fairy'], immunities: [] },
  flying: { resistances: ['fighting', 'bug', 'grass'], weaknesses: ['rock', 'electric', 'ice'], immunities: ['ground'] },
  poison: { resistances: ['fighting', 'poison', 'bug', 'fairy', 'grass'], weaknesses: ['ground', 'psychic'], immunities: [] },
  ground: { resistances: ['poison', 'rock'], weaknesses: ['water', 'grass', 'ice'], immunities: ['electric'] },
  rock: { resistances: ['normal', 'flying', 'poison', 'fire'], weaknesses: ['fighting', 'ground', 'steel', 'water', 'grass'], immunities: [] },
  bug: { resistances: ['fighting', 'ground', 'grass'], weaknesses: ['flying', 'rock', 'fire'], immunities: [] },
  ghost: { resistances: ['poison', 'bug'], weaknesses: ['ghost', 'dark'], immunities: ['normal', 'fighting'] },
  steel: {
    resistances: ['normal', 'flying', 'rock', 'bug', 'steel', 'grass', 'psychic', 'ice', 'dragon', 'fairy'],
    weaknesses: ['fighting', 'ground', 'fire'],
    immunities: ['poison'],
  },
  fire: { resistances: ['bug', 'steel', 'fire', 'grass', 'ice', 'fairy'], weaknesses: ['ground', 'rock', 'water'], immunities: [] },
  water: { resistances: ['steel', 'fire', 'water', 'ice'], weaknesses: ['grass', 'electric'], immunities: [] },
  grass: { resistances: ['ground', 'water', 'grass', 'electric'], weaknesses: ['flying', 'poison', 'bug', 'fire', 'ice'], immunities: [] },
  electric: { resistances: ['flying', 'steel', 'electric'], weaknesses: ['ground'], immunities: [] },
  psychic: { resistances: ['fighting', 'psychic'], weaknesses: ['bug', 'ghost', 'dark'], immunities: [] },
  ice: { resistances: ['ice'], weaknesses: ['fighting', 'fire', 'steel', 'rock'], immunities: [] },
  dragon: { resistances: ['fire', 'water', 'grass', 'electric'], weaknesses: ['dragon', 'ice', 'fairy'], immunities: [] },
  dark: { resistances: ['ghost', 'dark'], weaknesses: ['fighting', 'fairy', 'bug'], immunities: ['psychic'] },
  fairy: { resistances: ['fighting', 'bug', 'dark'], weaknesses: ['poison', 'steel'], immunities: ['dragon'] },
};

export function isType(t: string): t is PokemonType {
  return (TYPES as readonly string[]).includes(t);
}

/**
 * Type effectiveness of an attacking move type against a defender's types, multiplied once per
 * defending type in pvpoke's order (DamageCalculator.getEffectiveness). "none" contributes 1.
 */
export function effectiveness(moveType: string, defenderTypes: readonly string[], profile: MechanicsProfile): number {
  const { superEffective, resisted, doubleResisted } = profile.damage;
  let value = 1;
  for (const t of defenderTypes) {
    if (t === 'none') continue;
    if (!isType(t)) throw new Error(`Unknown type "${t}"`);
    const traits = TYPE_TRAITS[t];
    if (traits.weaknesses.includes(moveType)) value *= superEffective;
    else if (traits.resistances.includes(moveType)) value *= resisted;
    else if (traits.immunities.includes(moveType)) value *= doubleResisted;
  }
  return value;
}

/** Number of super-effective steps (−2 … +2) a move type has against a defender, for display logic. */
export function effectivenessSteps(moveType: string, defenderTypes: readonly string[]): number {
  let steps = 0;
  for (const t of defenderTypes) {
    if (t === 'none' || !isType(t)) continue;
    const traits = TYPE_TRAITS[t];
    if (traits.weaknesses.includes(moveType)) steps += 1;
    else if (traits.resistances.includes(moveType)) steps -= 1;
    else if (traits.immunities.includes(moveType)) steps -= 2;
  }
  return steps;
}
