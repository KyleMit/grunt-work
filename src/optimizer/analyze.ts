import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { GamemasterMeta } from '../data/gamemaster.ts';
import { loadInventory } from '../data/inventory.ts';
import { loadLineups } from '../data/lineups.ts';
import { paths } from '../data/paths.ts';
import {
  crossCheckResults,
  ResultsFileSchema,
  sha256File,
  type AlternateBuild,
  type InventoryAssignmentSchema,
  type ResultsFile,
  type RocketResult,
} from '../data/results.ts';
import type { z } from 'zod';
import { movesetKey, type Moveset } from './candidates.ts';
import { InProcessSolver, WorkerPool, type Solver } from './pool.ts';
import type { SolvedTeam, SolveJob, SolveResult, SolveSetup, TeamMember } from './solve.ts';

/**
 * If locking a contested Pokémon costs another moveset this many risk-adjusted seconds
 * across its Rockets, suggest building a copy with that moveset (docs/decisions.md).
 */
export const SECOND_COPY_SECONDS = 10;
/** Cost of a rocket that can't field a team at all without a Pokémon. */
const NO_TEAM_SECONDS = 1000;
const TIERS = ['S', 'AA', 'A'] as const;

export interface AnalyzeOptions extends SolveSetup {
  /** Worker threads; 0 runs everything on this thread. */
  workers: number;
  /** Only these rockets (default: all in the lineup snapshot). */
  rocketIds?: readonly string[];
  log?: (line: string) => void;
  /** Use this solver instead of creating one (tests); the caller closes it. */
  solver?: Solver;
}

export interface Assignment {
  inventoryId: string;
  moveset: Moveset;
  /** Seconds the rockets that keep it would lose without it, and the runner-up group's loss. */
  loss: number;
  runnerUpLoss: number;
  keptFor: string[];
  movedOff: string[];
}

export interface AnalyzeOutput {
  results: ResultsFile;
  /** Contested Pokémon settled by marginal loss, in the order they were settled. */
  assignments: Assignment[];
  /** Human-readable notes: settlements and second-copy suggestions. */
  notes: string[];
  /** Per job, for timing reports. */
  timings: Array<{ rocketId: string; pool: string; millis: number }>;
}

type InventoryAssignment = z.infer<typeof InventoryAssignmentSchema>;

/** An owned team as ideal builds: same species, variant (purified counts as normal) and moves. */
function idealSeed(team: SolvedTeam): TeamMember[] {
  return team.result.attackers.map((a, i) => ({
    buildKey: `${a.speciesId}:${a.variant === 'shadow' ? 'shadow' : 'normal'}`,
    moveset: team.members[i]!.moveset,
  }));
}

/**
 * The whole pipeline: ideal tiers and your best team for every rocket, then one moveset per owned
 * Pokémon for the season. When teams want the same Pokémon with different movesets, it goes to
 * the moveset whose rockets would lose the most without it; the others re-solve with it locked.
 */
export async function analyze(opts: AnalyzeOptions): Promise<AnalyzeOutput> {
  const log = opts.log ?? (() => {});
  const lineups = loadLineups(opts.season);
  const inventoryFile = opts.inventoryFile ?? path.join(paths.inventoryDir, 'mine.json');
  const inventory = loadInventory(inventoryFile);
  // Only plain data crosses into the workers.
  const setup: SolveSetup = {
    season: opts.season,
    levelProfile: opts.levelProfile,
    trainerLevel: opts.trainerLevel,
    mechanicsProfile: opts.mechanicsProfile,
    riskTolerance: opts.riskTolerance,
    inventoryFile,
    ...(opts.limits ? { limits: opts.limits } : {}),
  };
  const solver: Solver =
    opts.solver ?? (opts.workers > 0 ? new WorkerPool(setup, opts.workers) : new InProcessSolver(setup));
  const timings: AnalyzeOutput['timings'] = [];
  const notes: string[] = [];
  const assignments: Assignment[] = [];
  const alternateBuilds: AlternateBuild[] = [];

  const wanted = opts.rocketIds ? new Set(opts.rocketIds) : null;
  // Leaders and Giovanni first: they take longest, so they shouldn't be the tail.
  const rockets = lineups.rockets
    .filter((r) => !wanted || wanted.has(r.id))
    .sort((a, b) => Number(a.kind === 'grunt') - Number(b.kind === 'grunt'));
  if (wanted) for (const id of wanted) if (!rockets.some((r) => r.id === id)) throw new Error(`Unknown rocket ${id}`);

  const run = async (job: SolveJob): Promise<SolveResult> => {
    const r = await solver.solve(job, job.pool === 'yours' ? `${job.rocketId}:yours` : undefined);
    timings.push({ rocketId: job.rocketId, pool: job.pool, millis: r.millis });
    const best = r.teams[0];
    const tag = job.excluded?.length ? ` without ${job.excluded.join(',')}` : '';
    log(
      `${job.rocketId} ${job.pool}${tag}: ${best ? `${best.score.toFixed(1)} (${best.result.typicalSeconds} s)` : 'no team'} in ${(r.millis / 1000).toFixed(1)} s`,
    );
    return r;
  };

  try {
    const yours = new Map<string, SolvedTeam | undefined>();
    const locks: Record<string, Moveset> = {};
    const firstYours = rockets.map(async (r) => {
      const team = (await run({ rocketId: r.id, pool: 'yours', locks })).teams[0];
      yours.set(r.id, team);
      return team;
    });
    // Each rocket's ideal search starts once its first owned team is known and always tries that
    // team as ideal builds, so an ideal tier can't come out behind the Pokémon you already have.
    // Awaited at the end; the catch keeps an early failure from being unhandled meanwhile (the
    // await below still throws it).
    const idealJobs = Promise.all(
      rockets.map(async (r, i) => {
        const team = await firstYours[i]!;
        return run({ rocketId: r.id, pool: 'ideal', ...(team ? { seeds: [idealSeed(team)] } : {}) });
      }),
    );
    idealJobs.catch(() => {});
    await Promise.all(firstYours);

    // Settle contested Pokémon one at a time; locks only accumulate, so this ends.
    for (;;) {
      const uses = new Map<string, Map<string, { moveset: Moveset; rockets: string[] }>>();
      for (const [rocketId, team] of yours) {
        for (const m of team?.members ?? []) {
          const byMoveset = uses.get(m.inventoryId!) ?? new Map();
          const key = movesetKey(m.moveset);
          const group = byMoveset.get(key) ?? { moveset: m.moveset, rockets: [] };
          group.rockets.push(rocketId);
          byMoveset.set(key, group);
          uses.set(m.inventoryId!, byMoveset);
        }
      }
      const contested = [...uses.entries()]
        .filter(([, groups]) => groups.size > 1)
        .sort(
          (a, b) =>
            [...b[1].values()].reduce((n, g) => n + g.rockets.length, 0) -
              [...a[1].values()].reduce((n, g) => n + g.rockets.length, 0) || (a[0] < b[0] ? -1 : 1),
        );
      if (!contested.length) break;
      const [id, groups] = contested[0]!;

      // What each rocket using it would lose without it. The search is heuristic, so a search
      // without it can find a better team than the first one; that rocket then takes the better
      // team and doesn't need this Pokémon at all (loss 0).
      const users = [...groups.values()].flatMap((g) => g.rockets);
      const without = new Map(
        await Promise.all(
          users.map(async (rocketId) => {
            const r = await run({ rocketId, pool: 'yours', locks: { ...locks }, excluded: [id] });
            const team = r.teams[0];
            if (team && team.score < yours.get(rocketId)!.score) yours.set(rocketId, team);
            return [rocketId, team?.score ?? NO_TEAM_SECONDS] as const;
          }),
        ),
      );
      // Sum over the rockets that share a moveset: every grunt counts equally (docs/decisions.md),
      // so the moveset goes where the season loses the most seconds without it.
      const losses = [...groups.values()]
        .map((g) => ({
          ...g,
          loss: g.rockets.reduce((s, rocketId) => s + Math.max(0, without.get(rocketId)! - yours.get(rocketId)!.score), 0),
        }))
        .sort((a, b) => b.loss - a.loss);
      const [winner, runnerUp] = [losses[0]!, losses[1]!];
      locks[id] = winner.moveset;
      const movedOff = losses.slice(1).flatMap((g) => g.rockets);
      assignments.push({
        inventoryId: id,
        moveset: winner.moveset,
        loss: winner.loss,
        runnerUpLoss: runnerUp.loss,
        keptFor: winner.rockets,
        movedOff,
      });
      notes.push(
        `${id}: ${movesetKey(winner.moveset)} for ${winner.rockets.join(', ')} (they'd lose ${winner.loss.toFixed(1)} s without it); ` +
          `${movedOff.join(', ')} re-solved (runner-up loss ${runnerUp.loss.toFixed(1)} s).`,
      );
      const beforeLock = new Map(movedOff.map((rocketId) => [rocketId, yours.get(rocketId)!]));
      await Promise.all(
        movedOff.map(async (rocketId) => {
          yours.set(rocketId, (await run({ rocketId, pool: 'yours', locks: { ...locks } })).teams[0]);
        }),
      );
      for (const { moveset, rockets } of losses.slice(1)) {
        const combinedCharges = new Set([...winner.moveset.charged, ...moveset.charged]);
        if (moveset.fast === winner.moveset.fast && combinedCharges.size <= 2) continue;
        const rocketIds: string[] = [];
        let estimatedGainSeconds = 0;
        for (const rocketId of rockets) {
          const before = beforeLock.get(rocketId)!;
          if (!before.members.some((member) => member.inventoryId === id)) continue;
          const gain = (yours.get(rocketId)?.score ?? NO_TEAM_SECONDS) - before.score;
          if (gain <= 0) continue;
          rocketIds.push(rocketId);
          estimatedGainSeconds += gain;
        }
        if (estimatedGainSeconds < SECOND_COPY_SECONDS) continue;
        alternateBuilds.push({
          inventoryId: id,
          fastMove: moveset.fast,
          chargedMoves: [...moveset.charged],
          rocketIds,
          estimatedGainSeconds,
        });
        notes.push(
          `Consider a second ${id.replace(/-\d+$/, '')} with ${movesetKey(moveset)} for ${rocketIds.join(', ')} (worth ${estimatedGainSeconds.toFixed(1)} s).`,
        );
      }
    }

    const ideal = new Map((await idealJobs).map((r) => [r.job.rocketId, r.teams]));
    const rocketResults: RocketResult[] = lineups.rockets
      .filter((r) => !wanted || wanted.has(r.id))
      .map((r) => ({
        rocketId: r.id,
        yours: yours.get(r.id)?.result ?? null,
        ideal: (ideal.get(r.id) ?? []).map((t, i) => ({ ...t.result, tier: TIERS[i]! })),
      }));

    const used = new Map<string, { moveset: Moveset; rocketIds: string[] }>();
    for (const r of rocketResults) {
      for (const m of yours.get(r.rocketId)?.members ?? []) {
        const u = used.get(m.inventoryId!) ?? { moveset: m.moveset, rocketIds: [] };
        u.rocketIds.push(r.rocketId);
        used.set(m.inventoryId!, u);
      }
    }
    const inventoryResults: InventoryAssignment[] = inventory.pokemon.map((p) => {
      const u = used.get(p.id);
      return {
        inventoryId: p.id,
        fastMove: u ? u.moveset.fast : p.fastMove,
        chargedMoves: u ? [...u.moveset.charged] : [...p.chargedMoves],
        rocketIds: u?.rocketIds ?? [],
      };
    });

    const meta = JSON.parse(readFileSync(paths.gamemasterMeta, 'utf8')) as GamemasterMeta;
    const results = ResultsFileSchema.parse({
      $schema: '../results.schema.json',
      version: 1,
      season: lineups.season,
      levelProfile: opts.levelProfile,
      generatedAt: new Date().toISOString(),
      inputs: {
        gamemasterRelevantHash: meta.relevantHash,
        lineupSeason: lineups.season,
        inventorySha256: sha256File(inventoryFile),
        mechanicsProfile: opts.mechanicsProfile,
        trainerLevel: opts.trainerLevel,
      },
      rockets: rocketResults,
      inventory: inventoryResults,
      alternateBuilds: alternateBuilds.sort((a, b) => b.estimatedGainSeconds - a.estimatedGainSeconds),
    } satisfies ResultsFile);
    const issues = crossCheckResults(results, lineups);
    if (issues.length) throw new Error(`Results fail the cross-check:\n${issues.join('\n')}`);
    return { results, assignments, notes, timings };
  } finally {
    if (!opts.solver) await solver.close();
  }
}
