import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { paths } from './paths.ts';

/**
 * Battle constants for Rocket battles. Niantic has changed the NPC pause lengths several times,
 * so constants live in dated profiles (data/mechanics/<id>.json), each value backed by `sources`.
 * Engine code reads these; it must not hard-code mechanics.
 */

const turns = z.int().min(0);
const seconds = z.number().min(0);
const multiplier = z.number().positive();

export const MechanicsProfileSchema = z
  .object({
    $schema: z.string().optional(),
    id: z.string(),
    description: z.string(),
    effectiveFrom: z.iso.date(),
    turnSeconds: seconds,

    damage: z.object({
      formula: z.string().describe('Documentation only; the engine implements it.'),
      trainerBattleBonus: multiplier,
      stab: multiplier,
      superEffective: multiplier,
      resisted: multiplier,
      doubleResisted: multiplier,
      shieldedDamage: z.int().min(0),
    }),

    shadow: z.object({
      attack: multiplier,
      defense: multiplier,
      rocketDefendersAreShadow: z.boolean(),
    }),

    rocketStats: z.object({
      formula: z.string().describe('Documentation only; the engine implements it.'),
      attackIvFromBase: z.object({ factor: z.number(), offset: z.number() }).describe('attackIV = floor(factor * baseAtk + offset)'),
      defenseIv: z.number(),
      hpFactor: z.number(),
      hpIv: z.number(),
      rankMultiplier: z.object({ grunt: multiplier, leader: multiplier, boss: multiplier }),
      rcpmPrecision: z.enum(['float32', 'float64']),
      rcpmByTrainerLevel: z.record(z.string().regex(/^\d+$/), multiplier),
    }),

    npc: z.object({
      pauseTurns: z.object({
        afterChargedMove: turns.describe('Either side. Added on top of the post-charge no-input turn.'),
        afterReplacement: turns.describe('A Pokémon entering after a faint, either side.'),
        afterPlayerSwap: turns.describe('Your manual swap.'),
      }),
      pauseAddsToPostChargeLock: z.boolean(),
      replacementPauseOverridesRunning: z.boolean(),
      fastMoveInFlightStillLands: z.boolean(),
      chargedMovePolicy: z.enum(['when-affordable']),
      movePool: z.enum(['current-pool', 'all-including-elite-legacy']),
      shields: z.object({ grunt: z.int().min(0), leader: z.int().min(0), boss: z.int().min(0) }),
      shieldPolicy: z.enum(['first-player-charged-moves']),
    }),

    turnRules: z.object({
      energyCap: z.int().positive(),
      noInputTurnAfterChargedMove: z.boolean(),
      chargedMovePriority: z.enum(['higher-raw-attack']),
      cmpLoserStillFires: z.boolean(),
    }),

    player: z.object({
      shields: z.int().min(0),
      swapCooldownSeconds: seconds,
      freeSwapAfterFaint: z.boolean(),
    }),

    timer: z.object({ baseSeconds: seconds, perChargedMoveSeconds: seconds }),

    wallClock: z.object({
      playerChargedMoveSeconds: seconds,
      npcChargedMoveSeconds: seconds,
      faintSwitchSeconds: seconds,
      playerSwapSeconds: seconds
        .optional()
        .describe('Your manual swap: opening the swap menu and picking a Pokémon. Battle turns are counted separately.'),
      perBattleOverheadSeconds: seconds.describe('Intro/outro; nobody models it, so 0 by default.'),
    }),

    sensitivity: z
      .object({
        pauseTurnsDelta: z.array(z.int()),
        alternateAfterPlayerSwap: turns.optional(),
        alternatePlayerChargedMoveSeconds: z.array(seconds).optional(),
      })
      .describe('Variations to re-run so a recommendation can be labeled robust or fragile.'),

    sources: z.record(
      z.string(),
      z.object({
        confidence: z.enum(['high', 'medium', 'low']),
        refs: z.array(z.string()).min(1),
        note: z.string().optional(),
      }),
    ),
  })
  .strict();

export type MechanicsProfile = z.infer<typeof MechanicsProfileSchema>;

export function listMechanicsProfiles(): string[] {
  return readdirSync(paths.mechanicsDir)
    .filter((f) => f.endsWith('.json') && !f.endsWith('.schema.json'))
    .map((f) => f.replace(/\.json$/, ''))
    .sort();
}

export function loadMechanics(id?: string): MechanicsProfile {
  const target = id ?? listMechanicsProfiles().at(-1);
  if (!target) throw new Error('No mechanics profiles in data/mechanics/.');
  const raw = JSON.parse(readFileSync(path.join(paths.mechanicsDir, `${target}.json`), 'utf8'));
  return MechanicsProfileSchema.parse(raw);
}

/** Rocket CP multiplier for a trainer level, at the precision the game reads it. */
export function rocketCpm(profile: MechanicsProfile, trainerLevel: number): number {
  const value = profile.rocketStats.rcpmByTrainerLevel[String(trainerLevel)];
  if (value === undefined) throw new Error(`No Rocket CPM for trainer level ${trainerLevel} (Rocket battles start at 8).`);
  return profile.rocketStats.rcpmPrecision === 'float32' ? Math.fround(value) : value;
}
