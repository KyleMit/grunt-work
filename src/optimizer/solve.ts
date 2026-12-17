import { loadGamemaster } from '../data/gamemaster.ts';
import { loadInventory } from '../data/inventory.ts';
import { loadLineups, type Rocket } from '../data/lineups.ts';
import { loadMechanics } from '../data/mechanics.ts';
import type { LevelProfile, TeamResult } from '../data/results.ts';
import { buildRocket, createContext, type EngineContext, type RocketSpec } from '../engine/team.ts';
import { idealBuilds, lockBuild, ownedBuilds, type Build, type Candidate, type Moveset } from './candidates.ts';
import { DEFAULT_RISK, scaleRisk } from './objective.ts';
import { teamResult } from './report.ts';
import { Optimizer, tiers, type SearchLimits, type TeamPick } from './search.ts';

/** Everything a solver needs to load its own copy of the inputs (workers can't share memory). */
export interface SolveSetup {
  season: string;
  levelProfile: LevelProfile;
  trainerLevel: number;
  mechanicsProfile: string;
  /** 1 = the default risk weights, 0 = typical time only, 2 = twice as risk-averse. */
  riskTolerance: number;
  inventoryFile?: string;
  limits?: SearchLimits;
}

export interface SolveJob {
  rocketId: string;
  pool: 'ideal' | 'yours';
  /** Yours: inventory id → the moveset it is settled on for the season. */
  locks?: Readonly<Record<string, Moveset>>;
  /** Yours: inventory ids left out (to measure what losing them costs a team). */
  excluded?: readonly string[];
  /**
   * Ideal: teams to try for sure, as ideal build keys (`speciesId:variant`) and movesets, e.g. your
   * best team. Members the ideal pool can't field that way are dropped with their team.
   */
  seeds?: readonly (readonly TeamMember[])[];
}

export interface TeamMember {
  buildKey: string;
  inventoryId?: string;
  moveset: Moveset;
}

export interface SolvedTeam {
  result: TeamResult;
  members: TeamMember[];
  /** Risk-adjusted seconds (objective.ts); lower is better. */
  score: number;
}

export interface SolveResult {
  job: SolveJob;
  /** Ideal: up to three tiers, best first. Yours: the best team, or none if it can't field one. */
  teams: SolvedTeam[];
  millis: number;
  stats: { duels: number; quick: number; full: number };
}

/** Runs stages 0–2 for one rocket at a time, keeping caches across jobs. */
export class RocketSolver {
  readonly ctx: EngineContext;
  readonly opt: Optimizer;
  private readonly rockets = new Map<string, { rocket: Rocket; spec: RocketSpec }>();
  private readonly ideal: Build[];
  private readonly idealByKey: Map<string, Build>;
  private readonly owned: Build[];

  constructor(setup: SolveSetup) {
    this.ctx = createContext({
      profile: loadMechanics(setup.mechanicsProfile),
      gamemaster: loadGamemaster(),
      trainerLevel: setup.trainerLevel,
    });
    this.opt = new Optimizer(this.ctx, scaleRisk(DEFAULT_RISK, setup.riskTolerance), setup.limits);
    for (const rocket of loadLineups(setup.season).rockets) {
      this.rockets.set(rocket.id, { rocket, spec: buildRocket(this.ctx, rocket) });
    }
    this.ideal = idealBuilds(this.ctx, setup.levelProfile);
    this.idealByKey = new Map(this.ideal.map((b) => [b.key, b]));
    this.owned = ownedBuilds(this.ctx, loadInventory(setup.inventoryFile));
  }

  solve(job: SolveJob): SolveResult {
    const start = performance.now();
    const before = { duels: this.opt.duelRuns, quick: this.opt.quickEvaluations, full: this.opt.teamEvaluations };
    const entry = this.rockets.get(job.rocketId);
    if (!entry) throw new Error(`Unknown rocket ${job.rocketId}`);
    const { rocket, spec } = entry;
    const size = rocket.kind === 'grunt' ? 2 : 3;

    let builds: Build[];
    if (job.pool === 'ideal') builds = this.ideal;
    else {
      const excluded = new Set(job.excluded ?? []);
      builds = this.owned
        .filter((b) => !excluded.has(b.key))
        .map((b) => (job.locks?.[b.key] ? lockBuild(b, job.locks[b.key]!) : b));
    }

    const seeds = (job.seeds ?? []).flatMap((team) => {
      const members = team.map((m) => {
        const b = this.idealByKey.get(m.buildKey);
        const ok =
          b &&
          b.fastMoves.includes(m.moveset.fast) &&
          m.moveset.charged.length <= b.chargedCount &&
          m.moveset.charged.every((c) => b.chargedMoves.includes(c));
        return ok ? this.opt.candidate(b, m.moveset) : null;
      });
      return members.every((m) => m !== null) ? [members as Candidate[]] : [];
    });

    let picks: TeamPick[] = [];
    if (builds.length >= size) {
      const all = this.opt.best(spec, builds, seeds).picks;
      picks = job.pool === 'ideal' ? tiers(all, 3) : all.slice(0, 1);
    }
    const teams = picks.map((p) => ({
      result: teamResult(this.opt, rocket, spec, p.members, p.outcome, p.shieldBait),
      members: p.members.map((m) => ({
        buildKey: m.build.key,
        ...(m.build.inventoryId ? { inventoryId: m.build.inventoryId } : {}),
        moveset: { fast: m.moveset.fast, charged: [...m.moveset.charged] },
      })),
      score: p.score,
    }));
    return {
      job,
      teams,
      millis: performance.now() - start,
      stats: {
        duels: this.opt.duelRuns - before.duels,
        quick: this.opt.quickEvaluations - before.quick,
        full: this.opt.teamEvaluations - before.full,
      },
    };
  }
}
