import { readFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { cpmForLevel } from './cpm.ts';
import { indexGamemaster, type Gamemaster, type GmPokemon } from './gamemaster.ts';
import { paths } from './paths.ts';

/**
 * Owned-Pokémon file format (data/inventory/*.json). Season-independent: the same Pokémon carry
 * over between shadow seasons. Intended to become the public import format in V2, so changes
 * should bump `version`.
 */

const iv = z.int().min(0).max(15);

export const OwnedPokemonSchema = z
  .object({
    id: z
      .string()
      .regex(/^[a-z0-9][a-z0-9-]*$/)
      .describe('Stable id, unique within the file, e.g. "terrakion-1". Saved teams refer to it.'),
    speciesId: z
      .string()
      .describe('pvpoke speciesId of the non-shadow form, e.g. "terrakion", "weezing_galarian".'),
    variant: z.enum(['normal', 'shadow', 'purified']).default('normal'),
    level: z.number().min(1).max(51).multipleOf(0.5),
    ivs: z.object({ atk: iv, def: iv, hp: iv }),
    cp: z.int().positive().optional().describe('CP shown in game, used to sanity-check level and IVs.'),
    fastMove: z.string().describe('pvpoke moveId, e.g. "DOUBLE_KICK".'),
    chargedMoves: z
      .union([z.tuple([z.string()]), z.tuple([z.string(), z.string()])])
      .describe('Current charged moves. Two entries means the second move is unlocked.'),
    lockedMoveset: z
      .boolean()
      .optional()
      .describe("Don't suggest TMs for this Pokémon (e.g. it is kept for another mode)."),
    nickname: z.string().optional(),
    notes: z.string().optional(),
  })
  .strict();

export const InventorySchema = z
  .object({
    $schema: z.string().optional(),
    version: z.literal(1),
    pokemon: z.array(OwnedPokemonSchema),
  })
  .strict()
  .superRefine((inv, ctx) => {
    const seen = new Set<string>();
    inv.pokemon.forEach((p, i) => {
      if (seen.has(p.id)) ctx.addIssue({ code: 'custom', message: `Duplicate id "${p.id}"`, path: ['pokemon', i, 'id'] });
      seen.add(p.id);
    });
  });

export type OwnedPokemon = z.infer<typeof OwnedPokemonSchema>;
export type Inventory = z.infer<typeof InventorySchema>;

export function loadInventory(file = path.join(paths.inventoryDir, 'mine.json')): Inventory {
  return InventorySchema.parse(JSON.parse(readFileSync(file, 'utf8')));
}

/** The pvpoke entry the engine should use: the "_shadow" entry for shadows when pvpoke has one. */
export function gamemasterIdFor(p: Pick<OwnedPokemon, 'speciesId' | 'variant'>, knownIds: ReadonlySet<string>) {
  const shadowId = `${p.speciesId}_shadow`;
  return p.variant === 'shadow' && knownIds.has(shadowId) ? shadowId : p.speciesId;
}

export function exclusiveMoves(entry: Pick<GmPokemon, 'eliteMoves' | 'legacyMoves'> | undefined): Set<string> {
  return new Set([...(entry?.eliteMoves ?? []), ...(entry?.legacyMoves ?? [])]);
}

type CurrentMoves = { fastMove: string; chargedMoves: readonly string[] };

export function retainsExclusiveMoves(current: CurrentMoves, suggested: CurrentMoves, exclusive: ReadonlySet<string>): boolean {
  return (
    (!exclusive.has(current.fastMove) || suggested.fastMove === current.fastMove) &&
    current.chargedMoves.every((move) => !exclusive.has(move) || suggested.chargedMoves.includes(move))
  );
}

export function computeCp(baseStats: { atk: number; def: number; hp: number }, ivs: OwnedPokemon['ivs'], level: number) {
  const cpm = cpmForLevel(level);
  const cp = Math.floor(
    ((baseStats.atk + ivs.atk) * Math.sqrt(baseStats.def + ivs.def) * Math.sqrt(baseStats.hp + ivs.hp) * cpm * cpm) / 10,
  );
  return Math.max(10, cp);
}

export interface InventoryIssue {
  id: string;
  severity: 'error' | 'warning';
  message: string;
}

/** Checks species, variant, move legality and CP against the gamemaster. */
export function validateInventory(inv: Inventory, gm: Gamemaster): InventoryIssue[] {
  const idx = indexGamemaster(gm);
  const knownIds = new Set(idx.pokemon.keys());
  const issues: InventoryIssue[] = [];
  const add = (id: string, severity: InventoryIssue['severity'], message: string) =>
    issues.push({ id, severity, message });

  for (const p of inv.pokemon) {
    if (p.speciesId.endsWith('_shadow')) {
      add(p.id, 'error', `Use the base speciesId with variant "shadow", not "${p.speciesId}".`);
      continue;
    }
    const base = idx.pokemon.get(p.speciesId);
    if (!base) {
      add(p.id, 'error', `Unknown speciesId "${p.speciesId}".`);
      continue;
    }
    if (p.variant !== 'normal' && !idx.shadowEligible.has(p.speciesId)) {
      add(p.id, 'warning', `pvpoke doesn't list ${p.speciesId} as shadow-eligible.`);
    }
    const entry = idx.pokemon.get(gamemasterIdFor(p, knownIds)) ?? base;

    if (!entry.fastMoves.includes(p.fastMove)) {
      add(p.id, 'error', `${p.fastMove} is not in ${entry.speciesId}'s fast move pool.`);
    }
    for (const move of p.chargedMoves) {
      if (move === 'RETURN' && p.variant === 'purified') continue;
      if (move === 'FRUSTRATION') {
        add(p.id, 'warning', 'Still knows Frustration; assumed removed for built Pokémon.');
        continue;
      }
      if (!entry.chargedMoves.includes(move)) {
        add(p.id, 'error', `${move} is not in ${entry.speciesId}'s charged move pool.`);
      }
    }
    if (p.chargedMoves.length === 2 && p.chargedMoves[0] === p.chargedMoves[1]) {
      add(p.id, 'error', 'Both charged moves are the same.');
    }

    if (p.cp !== undefined) {
      const expected = computeCp(base.baseStats, p.ivs, p.level);
      if (expected !== p.cp) {
        add(p.id, 'error', `CP ${p.cp} doesn't match level ${p.level} with ${p.ivs.atk}/${p.ivs.def}/${p.ivs.hp} (expected ${expected}).`);
      }
    }
  }
  return issues;
}
