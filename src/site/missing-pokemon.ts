import type { SiteAttacker, SiteData, SiteResults } from './types.ts';

export const pokemonFormKey = (p: Pick<SiteAttacker, 'speciesId' | 'variant'>) =>
  `${p.speciesId}:${p.variant === 'shadow' ? 'shadow' : 'normal'}`;

export interface MissingPokemon {
  speciesId: string;
  variant: 'normal' | 'shadow';
  name: string;
  rockets: number;
  topTierRockets: number;
  eliteMoves: string[];
}

/** Counts each Rocket once across ideal tiers, breaking ties by S-Tier coverage and name. */
export function missingPokemon(data: Pick<SiteData, 'inventory' | 'species'>, results: SiteResults | undefined): MissingPokemon[] {
  if (!results || results.sample) return [];
  const owned = new Set(data.inventory.map(pokemonFormKey));
  const missing = new Map<string, MissingPokemon>();
  for (const rocket of Object.values(results.rockets)) {
    const counted = new Set<string>();
    const countedS = new Set<string>();
    for (const team of rocket.ideal) {
      for (const attacker of team.attackers) {
        const key = pokemonFormKey(attacker);
        if (owned.has(key)) continue;
        const { speciesId } = attacker;
        const variant = attacker.variant === 'shadow' ? 'shadow' : 'normal';
        const name = data.species[speciesId]?.name ?? speciesId;
        const row = missing.get(key) ?? {
          speciesId,
          variant,
          name,
          rockets: 0,
          topTierRockets: 0,
          eliteMoves: results.eliteBuildMoves?.[key] ?? [],
        };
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
