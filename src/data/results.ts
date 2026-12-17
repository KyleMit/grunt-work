import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { LineupSnapshot } from './lineups.ts';
import { paths } from './paths.ts';

/**
 * The engine → site contract. The engine (`pnpm analyze`) writes one file per lineup season and
 * level profile at data/results/<season>/<levelProfile>.json; the static site reads it at build
 * time. Until real results exist the site falls back to data/results/sample.json.
 *
 * Change this schema only additively (new optional fields) unless both sides are updated together,
 * and bump `version` for breaking changes.
 */

export const LEVEL_PROFILES = ['budget', 'max'] as const;
export type LevelProfile = (typeof LEVEL_PROFILES)[number];

const probability = z.number().min(0).max(1);
const seconds = z.number().min(0);
const iv = z.int().min(0).max(15);
const attackerIndex = z.int().min(0).max(2);

export const AttackerSchema = z
  .object({
    speciesId: z.string().describe('pvpoke speciesId of the non-shadow form.'),
    variant: z.enum(['normal', 'shadow', 'purified']),
    level: z.number().min(1).max(51).multipleOf(0.5),
    ivs: z.object({ atk: iv, def: iv, hp: iv }),
    fastMove: z.string(),
    chargedMoves: z.array(z.string()).min(1).max(2),
    inventoryId: z
      .string()
      .optional()
      .describe(
        "Set when this is one of the owner's Pokémon (data/inventory/mine.json). Its current moves may differ from fastMove/chargedMoves; the difference is the TMs to use.",
      ),
  })
  .strict();

export const MatchupSchema = z
  .object({
    speciesId: z.string().describe('Defender, matching the lineup snapshot option at the same position.'),
    attacker: z
      .int()
      .min(0)
      .nullable()
      .describe('Index into the team of the attacker that should face this defender; null if none has a good answer.'),
    attackType: z.string().nullable().describe('The move type that answers it, for highlighting in the weakness grid.'),
    via: z.enum(['fast', 'charged']).nullable().describe('Whether that type comes from the fast move or a charged move.'),
    threat: z.boolean().describe('The defender can use a move that is super effective against that attacker.'),
    trap: z.boolean().describe("Shares the lineup's main type but isn't weak to the team's main attack types (e.g. Sableye)."),
    soloRisk: z
      .object({ attacker: attackerIndex, faintChance: probability })
      .strict()
      .optional()
      .describe('Best fallback and its faint risk when every team member has a risky solo matchup.'),
  })
  .strict();

export const TeamResultSchema = z
  .object({
    attackers: z.array(AttackerSchema).min(1).max(3).describe('Party slots, with the simulated lead first.'),
    attackOrder: z
      .array(attackerIndex)
      .min(1)
      .max(3)
      .optional()
      .describe('Party indices in typical order of first attack, when different from party slot order.'),
    shieldBaitMove: z.string().optional().describe('Charged move the lead uses while enemy shields remain.'),
    typicalSeconds: seconds.describe('Mean wall-clock time to win over every lineup and defender moveset.'),
    worstSeconds: seconds.describe('Slowest lineup, averaged over defender movesets.'),
    faintChance: probability.describe('Share of simulated battles where at least one attacker faints.'),
    buddyChance: probability.describe(
      'Share where every attacker faints (grunts: the buddy has to fight; leaders/Giovanni: a loss).',
    ),
    matchups: z
      .array(z.array(MatchupSchema))
      .length(3)
      .describe('Per lineup slot, per defender option, in the same order as the lineup snapshot.'),
  })
  .strict();

export const RocketResultSchema = z
  .object({
    rocketId: z.string().describe('Rocket id from the lineup snapshot, e.g. "normal-type-male-grunt".'),
    yours: TeamResultSchema.nullable().describe("Best team from the owner's inventory; null if it can't field one."),
    ideal: z
      .array(TeamResultSchema.extend({ tier: z.enum(['S', 'AA', 'A']) }))
      .max(3)
      .describe('Best teams from every released species at the level profile, each tier a different set of Pokémon.'),
  })
  .strict();

export const InventoryAssignmentSchema = z
  .object({
    inventoryId: z.string(),
    fastMove: z.string(),
    chargedMoves: z.array(z.string()).min(1).max(2),
    rocketIds: z.array(z.string()).describe('Rockets whose "yours" team uses this Pokémon with this moveset.'),
  })
  .strict();

const AlternateBuildSchema = InventoryAssignmentSchema.extend({
  rocketIds: z.array(z.string()).min(1).describe('Rockets that benefit from having this alternate moveset available.'),
  estimatedGainSeconds: seconds.describe('Total improvement in the risk-adjusted battle score across those Rockets.'),
});

export const ResultsFileSchema = z
  .object({
    $schema: z.string().optional(),
    version: z.literal(1),
    sample: z.boolean().optional().describe('True for hand-made placeholder data.'),
    season: z.iso.date().describe('Lineup snapshot date (data/lineups/<season>.json).'),
    levelProfile: z
      .enum(LEVEL_PROFILES)
      .describe('budget: legendary/mythical L40, others L50. max: everything L50. Applies to ideal teams.'),
    generatedAt: z.iso.datetime(),
    inputs: z
      .object({
        gamemasterRelevantHash: z.string().describe('data/upstream/pvpoke/meta.json relevantHash'),
        lineupSeason: z.iso.date(),
        inventorySha256: z.string().describe('sha256 of data/inventory/mine.json bytes'),
        mechanicsProfile: z.string().describe('data/mechanics/<id>.json'),
        trainerLevel: z.int().min(8).max(80),
      })
      .strict()
      .describe('What the results were computed from; the site flags results as stale when these change.'),
    rockets: z.array(RocketResultSchema),
    inventory: z
      .array(InventoryAssignmentSchema)
      .describe('The one moveset each owned Pokémon uses this season, across all teams.'),
    alternateBuilds: z.array(AlternateBuildSchema).optional()
      .describe('Additional copies of owned Pokémon whose separate movesets would improve the season teams.'),
  })
  .strict();

export type Attacker = z.infer<typeof AttackerSchema>;
export type Matchup = z.infer<typeof MatchupSchema>;
export type TeamResult = z.infer<typeof TeamResultSchema>;
export type RocketResult = z.infer<typeof RocketResultSchema>;
export type AlternateBuild = z.infer<typeof AlternateBuildSchema>;
export type ResultsFile = z.infer<typeof ResultsFileSchema>;

/**
 * Checks the parts of the contract a schema can't: rocket ids exist, team sizes match the rocket
 * kind (2 for grunts, 3 for leaders/Giovanni), and matchups line up with the lineup snapshot.
 */
export function crossCheckResults(results: ResultsFile, lineups: LineupSnapshot): string[] {
  const issues: string[] = [];
  if (results.season !== lineups.season) issues.push(`season ${results.season} ≠ lineup season ${lineups.season}`);
  const rockets = new Map(lineups.rockets.map((r) => [r.id, r]));
  for (const result of results.rockets) {
    const rocket = rockets.get(result.rocketId);
    if (!rocket) {
      issues.push(`unknown rocket "${result.rocketId}"`);
      continue;
    }
    const size = rocket.kind === 'grunt' ? 2 : 3;
    const teams = [...(result.yours ? [['yours', result.yours] as const] : []), ...result.ideal.map((t) => [t.tier, t] as const)];
    for (const [label, team] of teams) {
      const where = `${result.rocketId} ${label}`;
      if (team.attackers.length !== size) issues.push(`${where}: ${team.attackers.length} attackers, expected ${size}`);
      if (team.shieldBaitMove && (rocket.kind === 'grunt' || !team.attackers[0]?.chargedMoves.includes(team.shieldBaitMove))) {
        issues.push(`${where}: shield bait must be a charged move of the lead against a shielded Rocket`);
      }
      if (
        team.attackOrder &&
        (new Set(team.attackOrder).size !== team.attackers.length ||
          team.attackOrder.length !== team.attackers.length ||
          team.attackOrder.some((index) => index >= team.attackers.length))
      ) {
        issues.push(`${where}: attack order must list each attacker once`);
      }
      team.matchups.forEach((slot, i) => {
        const expected = rocket.slots[i]!.options.map((o) => o.speciesId).join(',');
        const actual = slot.map((m) => m.speciesId).join(',');
        if (expected !== actual) issues.push(`${where} slot ${i + 1}: matchups [${actual}] ≠ lineup [${expected}]`);
        for (const m of slot) {
          if (m.attacker !== null && m.attacker >= team.attackers.length) {
            issues.push(`${where} slot ${i + 1}: ${m.speciesId} points at attacker ${m.attacker}`);
          }
          if (m.soloRisk && m.soloRisk.attacker >= team.attackers.length) {
            issues.push(`${where} slot ${i + 1}: ${m.speciesId} points at solo fallback ${m.soloRisk.attacker}`);
          }
        }
      });
    }
  }
  return issues;
}

export function resultsPath(season: string, levelProfile: LevelProfile): string {
  return path.join(paths.resultsDir, season, `${levelProfile}.json`);
}

export function sha256File(file: string): string {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

/** Real results for the season and profile if they exist, otherwise the sample file. */
export function loadResults(season: string, levelProfile: LevelProfile = 'budget'): ResultsFile {
  const file = resultsPath(season, levelProfile);
  const chosen = existsSync(file) ? file : paths.sampleResults;
  return ResultsFileSchema.parse(JSON.parse(readFileSync(chosen, 'utf8')));
}
