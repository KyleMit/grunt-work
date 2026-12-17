import {
  evaluateDuel,
  evaluateTeam,
  TeamEvaluator,
  type DefenderSpec,
  type DuelOutcome,
  type EngineContext,
  type RocketSpec,
  type TeamOutcome,
} from '../engine/team.ts';
import { battlePolicy, shieldBaitIndex } from '../engine/policy.ts';
import type { PlayerPolicy } from '../engine/battle.ts';
import { makeCandidate, type Build, type Candidate } from './candidates.ts';
import { duelCost, teamScore, type RiskParams } from './objective.ts';
import { lineups, segmentTable, teamProxy } from './proxy.ts';
import { rocketDefenders, screenBuild, screenShieldLeads, type RocketDefender } from './screen.ts';

/** How many builds and teams each stage keeps. Search-effort settings, not model weights. */
export interface SearchLimits {
  /** Stage 0 → 1: builds kept by overall screen score… */
  screenKeep: number;
  /** …plus the best few against each defender, for coverage. */
  screenPerDefender: number;
  /** Movesets per build that go to the 1v1 simulations. */
  movesetsPerBuild: number;
  /** Stage 1 → 2: teams are drawn from every ranked moveset of this many builds by overall 1v1 score… */
  poolTop: { grunt: number; other: number };
  /** …plus the best few answers to each defender. */
  poolPerDefender: number;
  /** Stage 2 seeds: the best teams by the 1v1 proxy (proxy.ts)… */
  proxySeeds: { grunt: number; other: number };
  /** …plus every team from this many of the best-ranked builds. */
  seedTop: { grunt: number; other: number };
  /** Local search: the best teams by quick simulation get each member swapped for each pool build… */
  improveTeams: { grunt: number; other: number };
  /** …repeated while the best teams change, at most this many times. */
  improveRounds: number;
  /** Teams given the full risk-policy simulation, best by quick simulation. */
  finalists: { grunt: number; other: number };
  /** Final local search: the best teams by full simulation… */
  refineTeams: number;
  /** …get each member swapped for this many replacements (best by quick simulation)… */
  refineReplacements: number;
  /** …repeated while the best teams change, at most this many times. */
  refineRounds: number;
}

export const DEFAULT_LIMITS: SearchLimits = {
  screenKeep: 80,
  screenPerDefender: 20,
  movesetsPerBuild: 3,
  poolTop: { grunt: 40, other: 30 },
  poolPerDefender: 6,
  proxySeeds: { grunt: 200, other: 300 },
  seedTop: { grunt: 14, other: 9 },
  improveTeams: { grunt: 5, other: 4 },
  improveRounds: 3,
  finalists: { grunt: 100, other: 50 },
  refineTeams: 3,
  refineReplacements: 10,
  refineRounds: 3,
};

export interface Ranked {
  cand: Candidate;
  /** Weighted 1v1 cost over the rocket's defenders. */
  score: number;
  /** 1v1 cost per defender, in `rocketDefenders` order. */
  perDefender: number[];
  /** The 1v1 results behind it. */
  duels: DuelOutcome[];
  openingScore?: number;
}

export interface TeamPick {
  /** Lead first. */
  members: Candidate[];
  outcome: TeamOutcome;
  score: number;
  shieldBait?: number;
}

/** Holds the caches that make re-running a rocket's search (with moveset locks) cheap. */
export class Optimizer {
  readonly ctx: EngineContext;
  readonly risk: RiskParams;
  readonly limits: SearchLimits;
  private readonly duels = new Map<string, DuelOutcome>();
  private readonly teams = new Map<string, { outcome: TeamOutcome; lead: number; shieldBait?: number }>();
  private readonly openingScores = new Map<string, number>();
  private readonly candidates = new Map<string, Candidate>();
  private readonly quickScores = new Map<string, number>();
  teamEvaluations = 0;
  quickEvaluations = 0;
  duelRuns = 0;

  constructor(ctx: EngineContext, risk: RiskParams, limits: SearchLimits = DEFAULT_LIMITS) {
    this.ctx = ctx;
    this.risk = risk;
    this.limits = limits;
  }

  candidate(build: Build, moveset: Candidate['moveset']): Candidate {
    const c = makeCandidate(this.ctx, build, moveset);
    const prev = this.candidates.get(c.key);
    if (prev) return prev;
    this.candidates.set(c.key, c);
    return c;
  }

  duel(c: Candidate, d: DefenderSpec): DuelOutcome {
    const key = `${c.key}#${d.key}`;
    let r = this.duels.get(key);
    if (!r) {
      this.duelRuns++;
      r = evaluateDuel(new TeamEvaluator(this.ctx, [c.combatant]), d, 0);
      this.duels.set(key, r);
    }
    return r;
  }

  private openingScore(rocket: RocketSpec, candidate: Candidate): number {
    const key = `${rocket.id}#${candidate.key}`;
    const cached = this.openingScores.get(key);
    if (cached !== undefined) return cached;
    const attacker = candidate.combatant;
    const policy = battlePolicy(this.ctx.quickPolicy, false, { index: 0, bait: shieldBaitIndex(attacker.charged) });
    const simulation = new TeamEvaluator(this.ctx, [attacker], policy);
    const state = simulation.initialState(0, rocket.kind);
    let score = 0;
    for (const { def, weight } of rocket.slots[0]!) {
      for (const { result, weight: movesetWeight } of simulation.outcomes(state, def, rocket.slots.length - 1, true)) {
        const hp = result.state.hp[0]! / attacker.hp;
        score += weight * movesetWeight * (result.seconds + 20 * result.state.npcShields + 25 * (1 - hp) + 30 * result.faints);
      }
    }
    this.openingScores.set(key, score);
    return score;
  }

  /**
   * Stages 0 and 1: the screen's best movesets of each promising build, ranked by 1v1
   * simulations. A build can appear more than once (one entry per moveset).
   */
  rank(rocket: RocketSpec, builds: readonly Build[]): Ranked[] {
    const defs = rocketDefenders(rocket);
    const { limits } = this;
    const screened = builds.map((b) => screenBuild(this.ctx, b, defs)).filter((s) => s.length > 0);
    const keep = new Set([...screened].sort((a, b) => a[0]!.score - b[0]!.score).slice(0, limits.screenKeep));
    defs.forEach((_, di) => {
      [...screened]
        .sort((a, b) => a[0]!.perDefender[di]! - b[0]!.perDefender[di]!)
        .slice(0, limits.screenPerDefender)
        .forEach((s) => keep.add(s));
    });
    const ranked: Ranked[] = [];
    for (const s of keep) {
      for (const { build, moveset } of s.slice(0, limits.movesetsPerBuild)) {
        ranked.push(this.rankCandidate(this.candidate(build, moveset), defs));
      }
    }
    if (this.ctx.profile.npc.shields[rocket.kind] > 0) {
      const existing = new Map(ranked.map((r) => [r.cand.key, r]));
      const leads = screenShieldLeads(this.ctx, rocket, screened)
        .slice(0, limits.screenKeep)
        .map(({ build, moveset }) => this.candidate(build, moveset))
        .map((cand) => ({ cand, openingScore: this.openingScore(rocket, cand) }))
        .sort((a, b) => a.openingScore - b.openingScore);
      const kept = new Map<string, number>();
      for (const { cand, openingScore } of leads) {
        const movesets = kept.get(cand.build.key) ?? 0;
        if (movesets >= 2) continue;
        kept.set(cand.build.key, movesets + 1);
        const r = existing.get(cand.key) ?? this.rankCandidate(cand, defs);
        r.openingScore = openingScore;
        existing.set(cand.key, r);
      }
      return [...existing.values()].sort((a, b) => a.score - b.score);
    }
    return ranked.sort((a, b) => a.score - b.score);
  }

  rankCandidate(cand: Candidate, defs: readonly RocketDefender[]): Ranked {
    const duels = defs.map(({ def }) => this.duel(cand, def));
    const perDefender = duels.map(duelCost);
    const score = defs.reduce((s, { weight }, i) => s + weight * perDefender[i]!, 0);
    return { cand, score, perDefender, duels };
  }

  /**
   * Stage 1 → 2: every ranked moveset of the overall best builds, plus the best answers to each
   * defender.
   */
  pool(rocket: RocketSpec, ranked: readonly Ranked[]): Ranked[] {
    const kind = rocket.kind === 'grunt' ? 'grunt' : 'other';
    const topBuilds = new Set<string>();
    for (const r of ranked) {
      if (topBuilds.size >= this.limits.poolTop[kind]) break;
      topBuilds.add(r.cand.build.key);
    }
    const pool = new Set(ranked.filter((r) => topBuilds.has(r.cand.build.key)));
    rocketDefenders(rocket).forEach((_, i) => {
      [...ranked]
        .sort((a, b) => a.perDefender[i]! - b.perDefender[i]!)
        .slice(0, this.limits.poolPerDefender)
        .forEach((r) => pool.add(r));
    });
    this.shieldLeads(ranked).forEach((r) => pool.add(r));
    return [...pool];
  }

  private shieldLeads(ranked: readonly Ranked[]): Ranked[] {
    return ranked.filter((r) => r.openingScore !== undefined)
      .sort((a, b) => a.openingScore! - b.openingScore!)
      .slice(0, this.limits.seedTop.other);
  }

  /**
   * Teams worth simulating: every team of distinct groups from the pool, ranked by the sequential
   * 1v1 proxy (see proxy.ts), best first.
   */
  proxyTeams(rocket: RocketSpec, pool: readonly Ranked[]): Array<{ members: Ranked[]; proxy: number }> {
    const size = rocket.kind === 'grunt' ? 2 : 3;
    const ls = lineups(rocket, rocketDefenders(rocket));
    const tables = new Map(pool.map((r) => [r, segmentTable(r.duels, ls)]));
    const out: Array<{ members: Ranked[]; proxy: number }> = [];
    const rec = (start: number, acc: Ranked[]) => {
      if (acc.length === size) {
        const proxy = teamProxy(
          acc.map((m) => tables.get(m)!),
          ls,
          this.ctx.rules.swapSeconds,
          this.risk.worstWeight,
        );
        out.push({ members: acc, proxy });
        return;
      }
      for (let i = start; i < pool.length; i++) {
        const r = pool[i]!;
        if (acc.some((m) => m.cand.build.group === r.cand.build.group)) continue;
        rec(i + 1, [...acc, r]);
      }
    };
    rec(0, []);
    return out.sort((a, b) => a.proxy - b.proxy);
  }

  private teamKey(rocket: RocketSpec, members: readonly Candidate[]): { key: string; sorted: Candidate[] } {
    const sorted = [...members].sort((a, b) => (a.key < b.key ? -1 : 1));
    return { key: `${rocket.id}#${sorted.map((m) => m.key).join('&')}`, sorted };
  }

  private bestBattle(rocket: RocketSpec, members: Candidate[], base: PlayerPolicy, quick: boolean) {
    const party = members.map((m) => m.combatant);
    const grunt = rocket.kind === 'grunt';
    const evaluator = new TeamEvaluator(this.ctx, party, battlePolicy(base, grunt));
    let best: { outcome: TeamOutcome; lead: number; score: number; shieldBait?: number } | undefined;
    const consider = (ev: TeamEvaluator, lead: number, shieldBait?: number) => {
      if (quick) this.quickEvaluations++;
      else this.teamEvaluations++;
      const outcome = evaluateTeam(ev, rocket, lead);
      const score = teamScore(outcome, this.risk, rocket.kind);
      if (!best || score < best.score) best = { outcome, lead, score, ...(shieldBait === undefined ? {} : { shieldBait }) };
    };
    const leads = party.map((_, i) => i);
    for (const lead of leads) consider(evaluator, lead);

    if (this.ctx.profile.npc.shields[rocket.kind] > 0) {
      const shieldLeads = quick
        ? leads.sort((a, b) => this.openingScore(rocket, members[a]!) - this.openingScore(rocket, members[b]!)).slice(0, 1)
        : leads;
      for (const lead of shieldLeads) {
        const bait = shieldBaitIndex(party[lead]!.charged);
        const policy = battlePolicy(base, false, { index: lead, bait });
        consider(new TeamEvaluator(this.ctx, party, policy), lead, bait);
      }
    }
    return best!;
  }

  /** The team's outcome with its best lead under the risk policy (cached per rocket and team). */
  evaluate(rocket: RocketSpec, members: readonly Candidate[]): TeamPick {
    const { key, sorted } = this.teamKey(rocket, members);
    let hit = this.teams.get(key);
    if (!hit) {
      hit = this.bestBattle(rocket, sorted, this.ctx.policy, false);
      this.teams.set(key, hit);
    }
    const ordered = [sorted[hit.lead]!, ...sorted.filter((_, i) => i !== hit.lead)];
    return {
      members: ordered,
      outcome: hit.outcome,
      score: teamScore(hit.outcome, this.risk, rocket.kind),
      ...(hit.shieldBait === undefined ? {} : { shieldBait: hit.shieldBait }),
    };
  }

  /** Best-lead score under the quick policy, for pre-screening without turn-by-turn playouts. */
  quick(rocket: RocketSpec, members: readonly Candidate[]): number {
    const { key, sorted } = this.teamKey(rocket, members);
    let score = this.quickScores.get(key);
    if (score === undefined) {
      score = this.bestBattle(rocket, sorted, this.ctx.quickPolicy, true).score;
      this.quickScores.set(key, score);
    }
    return score;
  }

  /**
   * Stage 2. Seeds from the 1v1 proxy and the best-ranked builds, improves the best of them by
   * swapping one member at a time (quick simulations), then runs the full risk-policy simulation on
   * the finalists. Best first; ties go to the better quick score. `seeds` are teams known to be
   * good (e.g. the owned team, as ideal builds): simulated in full and refined on their own track
   * after the search, so they can only add teams to it.
   */
  searchTeams(rocket: RocketSpec, ranked: readonly Ranked[], seeds: readonly Candidate[][] = []): TeamPick[] {
    const kind = rocket.kind === 'grunt' ? 'grunt' : 'other';
    const size = rocket.kind === 'grunt' ? 2 : 3;
    const { limits } = this;
    const pool = this.pool(rocket, ranked);
    const tried = new Map<string, { members: Candidate[]; quick: number }>();
    const consider = (members: Candidate[]) => {
      if (new Set(members.map((m) => m.build.group)).size < members.length) return;
      const { key } = this.teamKey(rocket, members);
      if (!tried.has(key)) tried.set(key, { members, quick: this.quick(rocket, members) });
    };

    for (const t of this.proxyTeams(rocket, pool).slice(0, limits.proxySeeds[kind])) consider(t.members.map((m) => m.cand));
    const shieldLeads = this.shieldLeads(ranked);
    if (shieldLeads.length) {
      const defs = rocketDefenders(rocket);
      const indices = new Map(defs.map(({ def }, i) => [def.key, i]));
      const later = rocket.slots.slice(1).flat().map(({ def, weight }) => ({ index: indices.get(def.key)!, weight }));
      const supports = [...new Map(pool.slice().reverse().map((r) => [r.cand.build.group, r])).values()];
      const pairs = supports.flatMap((a, i) => supports.slice(i + 1).map((b) => ({
        members: [a.cand, b.cand],
        score: later.reduce((sum, { index, weight }) => sum + weight * Math.min(a.perDefender[index]!, b.perDefender[index]!), 0),
      }))).sort((a, b) => a.score - b.score);
      for (const { cand } of shieldLeads) {
        const usable = pairs.filter(({ members }) => members.every((m) => m.build.group !== cand.build.group));
        for (const { members } of usable.slice(0, limits.seedTop.other)) consider([cand, ...members]);
      }
    }
    const leaders: Candidate[] = [];
    const seenBuilds = new Set<string>();
    for (const r of ranked) {
      if (leaders.length >= limits.seedTop[kind]) break;
      if (seenBuilds.has(r.cand.build.key)) continue;
      seenBuilds.add(r.cand.build.key);
      leaders.push(r.cand);
    }
    const combos = (start: number, acc: Candidate[]): void => {
      if (acc.length === size) return consider(acc);
      for (let i = start; i < leaders.length; i++) combos(i + 1, [...acc, leaders[i]!]);
    };
    combos(0, []);
    const validSeeds = seeds.filter((s) => s.length === size && new Set(s.map((m) => m.build.group)).size === size);

    // Swap-one-member local search. Replacements: the best pool entry of every build, plus the
    // member's own other movesets.
    const bestPerBuild = new Map<string, Candidate>();
    for (const r of pool) if (!bestPerBuild.has(r.cand.build.key)) bestPerBuild.set(r.cand.build.key, r.cand);
    const neighbours = (members: readonly Candidate[], i: number): Candidate[][] => {
      const m = members[i]!;
      const options = [...bestPerBuild.values(), ...pool.filter((r) => r.cand.build.key === m.build.key).map((r) => r.cand)];
      return [...new Set(options)].filter((c) => c !== m).map((c) => members.map((x, j) => (j === i ? c : x)));
    };
    const improved = new Set<string>();
    const best = () => [...tried.entries()].sort((a, b) => a[1].quick - b[1].quick).slice(0, limits.improveTeams[kind]);
    for (let round = 0; round < limits.improveRounds; round++) {
      const todo = best().filter(([key]) => !improved.has(key));
      if (!todo.length) break;
      for (const [key, { members }] of todo) {
        improved.add(key);
        members.forEach((_, i) => neighbours(members, i).forEach(consider));
      }
    }

    // Full simulations of the finalists, then the same local search on the best of them, with
    // the full simulation deciding and the quick one choosing which replacements to try. Seeds
    // get their own refine track after the search's, so they add teams without changing which
    // teams the search itself goes on to try.
    type Track = 'search' | 'seed';
    const full = new Map<string, { pick: TeamPick; quick: number; tracks: Set<Track> }>();
    const simulate = (members: Candidate[], track: Track) => {
      const { key } = this.teamKey(rocket, members);
      let entry = full.get(key);
      if (!entry) {
        entry = { pick: this.evaluate(rocket, members), quick: this.quick(rocket, members), tracks: new Set() };
        full.set(key, entry);
      }
      entry.tracks.add(track);
    };
    const ranking = (track?: Track) =>
      [...full.entries()]
        .filter(([, t]) => !track || t.tracks.has(track))
        .sort((a, b) => a[1].pick.score - b[1].pick.score || a[1].quick - b[1].quick);
    const refine = (track: Track) => {
      const refined = new Set<string>();
      for (let round = 0; round < limits.refineRounds; round++) {
        const todo = ranking(track)
          .slice(0, limits.refineTeams)
          .filter(([key]) => !refined.has(key));
        if (!todo.length) break;
        for (const [key, { pick }] of todo) {
          refined.add(key);
          pick.members.forEach((_, i) => {
            neighbours(pick.members, i)
              .filter((ms) => new Set(ms.map((m) => m.build.group)).size === ms.length)
              .map((ms) => ({ ms, quick: this.quick(rocket, ms) }))
              .sort((a, b) => a.quick - b.quick)
              .slice(0, limits.refineReplacements)
              .forEach(({ ms }) => simulate(ms, track));
          });
        }
      }
    };
    [...tried.values()]
      .sort((a, b) => a.quick - b.quick)
      .slice(0, limits.finalists[kind])
      .forEach((t) => simulate(t.members, 'search'));
    refine('search');
    if (validSeeds.length) {
      validSeeds.forEach((s) => simulate(s, 'seed'));
      refine('seed');
    }
    return ranking().map(([, t]) => t.pick);
  }

  /** Stages 0–2 for one rocket and pool of builds. */
  best(rocket: RocketSpec, builds: readonly Build[], seeds: readonly Candidate[][] = []): { picks: TeamPick[]; ranked: Ranked[] } {
    const ranked = this.rank(rocket, builds);
    return { picks: this.searchTeams(rocket, ranked, seeds), ranked };
  }
}

/** Ideal tiers: the best teams whose sets of Pokémon (species and variant) differ. */
export function tiers(picks: readonly TeamPick[], count = 3): TeamPick[] {
  const out: TeamPick[] = [];
  const seen = new Set<string>();
  for (const p of picks) {
    const set = p.members
      .map((m) => m.build.key)
      .sort()
      .join('&');
    if (seen.has(set)) continue;
    seen.add(set);
    out.push(p);
    if (out.length === count) break;
  }
  return out;
}
