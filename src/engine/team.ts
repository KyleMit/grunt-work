import { indexGamemaster, type Gamemaster, type GmPokemon } from '../data/gamemaster.ts';
import type { Rocket, RocketKind } from '../data/lineups.ts';
import { rocketCpm, type MechanicsProfile } from '../data/mechanics.ts';
import {
  Battle,
  battleRules,
  NEVER_CHARGED,
  stateKey,
  SWAP,
  type BattleRules,
  type PlayerPolicy,
  type TeamState,
} from './battle.ts';
import { DamageModel } from './damage.ts';
import { EXCLUDED_MOVES, MoveBook, type BattleMove, type MoveOverrides } from './moves.ts';
import { DEFAULT_POLICY, QuickPolicy, RiskPolicy, type PolicyParams } from './policy.ts';
import { playerStats, rocketRank, rocketStats, typesOf, type Combatant, type Ivs, type Stats } from './stats.ts';

/** How a battle that your team can't finish is scored. Model choices, not mechanics. */
export interface OutcomeParams {
  /** Grunts: seconds per defender (or share of one) your buddy has to beat after your team faints. */
  buddySecondsPerDefender: number;
  /** Leaders and Giovanni: a loss means starting again; seconds added to the time to win. */
  lossSeconds: number;
}

export const DEFAULT_OUTCOME: OutcomeParams = { buddySecondsPerDefender: 40, lossSeconds: 240 };

export interface EngineContext {
  profile: MechanicsProfile;
  rules: BattleRules;
  dmg: DamageModel;
  moves: MoveBook;
  pokemon: ReadonlyMap<string, GmPokemon>;
  shadowEligible: ReadonlySet<string>;
  trainerLevel: number;
  rcpm: number;
  policy: RiskPolicy;
  /** No playouts, a simple swap rule. Several times faster than `policy`; for pre-screening teams. */
  quickPolicy: QuickPolicy;
  outcome: OutcomeParams;
  defenders: Map<string, DefenderSpec>;
}

export function createContext(opts: {
  profile: MechanicsProfile;
  gamemaster: Gamemaster;
  trainerLevel: number;
  moveOverrides?: MoveOverrides;
  policy?: PolicyParams;
  outcome?: OutcomeParams;
  /** Overrides the profile's rCPM (tests reproducing battles from older rCPM tables). */
  rcpm?: number;
}): EngineContext {
  const idx = indexGamemaster(opts.gamemaster);
  const defenders = new Map<string, DefenderSpec>();
  const ctx: EngineContext = {
    profile: opts.profile,
    rules: battleRules(opts.profile),
    dmg: new DamageModel(opts.profile, opts.gamemaster.settings),
    moves: new MoveBook(idx.moves, opts.moveOverrides),
    pokemon: idx.pokemon,
    shadowEligible: idx.shadowEligible,
    trainerLevel: opts.trainerLevel,
    rcpm: opts.rcpm ?? rocketCpm(opts.profile, opts.trainerLevel),
    policy: undefined as unknown as RiskPolicy,
    quickPolicy: undefined as unknown as QuickPolicy,
    outcome: opts.outcome ?? DEFAULT_OUTCOME,
    defenders,
  };
  const params = opts.policy ?? DEFAULT_POLICY;
  const policy = new RiskPolicy(params, (speciesId) => {
    for (const d of defenders.values()) if (d.speciesId === speciesId) return d.charged;
    return [];
  });
  ctx.policy = policy;
  ctx.quickPolicy = new QuickPolicy(params, (b) => policy.assumedThreat(b));
  return ctx;
}

export function species(ctx: EngineContext, speciesId: string): GmPokemon {
  const p = ctx.pokemon.get(speciesId);
  if (!p) throw new Error(`Unknown species ${speciesId}`);
  return p;
}

/**
 * The gamemaster entry whose move pool applies: pvpoke's `_shadow` entry for a shadow when it has
 * one (a few shadows lack moves the normal form has, e.g. Shadow Mewtwo has no Counter), else the
 * species itself. Stats are the same either way.
 */
export function movePoolEntry(ctx: EngineContext, speciesId: string, shadow: boolean): GmPokemon {
  return (shadow ? ctx.pokemon.get(`${speciesId}_shadow`) : undefined) ?? species(ctx, speciesId);
}

// ---------------------------------------------------------------------------
// Attackers

export interface AttackerSpec {
  speciesId: string;
  variant: 'normal' | 'shadow' | 'purified';
  level: number;
  ivs: Ivs;
  fastMove: string;
  chargedMoves: readonly string[];
  inventoryId?: string;
}

export function attackerLabel(a: AttackerSpec): string {
  const v = a.variant === 'normal' ? '' : ` (${a.variant})`;
  return `${a.speciesId}${v} ${a.fastMove}/${a.chargedMoves.join('+')}${a.inventoryId ? ` #${a.inventoryId}` : ''}`;
}

export function buildAttacker(ctx: EngineContext, a: AttackerSpec): Combatant {
  const p = species(ctx, a.speciesId);
  return {
    ...playerStats(p.baseStats, a.ivs, a.level),
    name: attackerLabel(a),
    speciesId: a.speciesId,
    types: typesOf(p),
    shadow: a.variant === 'shadow',
    fast: ctx.moves.get(a.fastMove),
    charged: a.chargedMoves.map((m) => ctx.moves.get(m)),
  };
}

// ---------------------------------------------------------------------------
// Rocket defenders

export interface DefenderSpec {
  key: string;
  speciesId: string;
  kind: RocketKind;
  stats: Stats;
  types: readonly [string, string];
  fast: readonly BattleMove[];
  charged: readonly BattleMove[];
}

/** The Rocket's move pool for a species: the current pool (no elite or legacy moves) by default. */
export function rocketMovePool(ctx: EngineContext, p: GmPokemon): { fast: string[]; charged: string[] } {
  const excluded = new Set<string>(EXCLUDED_MOVES);
  if (ctx.profile.npc.movePool === 'current-pool') {
    for (const m of [...(p.eliteMoves ?? []), ...(p.legacyMoves ?? [])]) excluded.add(m);
  }
  const pick = (moves: string[]) => {
    const kept = moves.filter((m) => !excluded.has(m));
    return kept.length ? kept : moves.filter((m) => !EXCLUDED_MOVES.has(m));
  };
  return { fast: pick(p.fastMoves), charged: pick(p.chargedMoves) };
}

export function buildDefender(ctx: EngineContext, speciesId: string, kind: RocketKind): DefenderSpec {
  const key = `${speciesId}@${kind}`;
  let d = ctx.defenders.get(key);
  if (!d) {
    const p = species(ctx, speciesId);
    const pool = rocketMovePool(ctx, movePoolEntry(ctx, speciesId, ctx.profile.shadow.rocketDefendersAreShadow));
    d = {
      key,
      speciesId,
      kind,
      stats: rocketStats(p.baseStats, ctx.rcpm, rocketRank(ctx.profile, kind), ctx.profile),
      types: typesOf(p),
      fast: pool.fast.map((m) => ctx.moves.get(m)),
      charged: pool.charged.map((m) => ctx.moves.get(m)),
    };
    ctx.defenders.set(key, d);
  }
  return d;
}

export function defenderCombatant(ctx: EngineContext, d: DefenderSpec, fast: BattleMove, charged: BattleMove): Combatant {
  return {
    ...d.stats,
    name: `${d.speciesId} (rocket)`,
    speciesId: d.speciesId,
    types: d.types,
    shadow: ctx.profile.shadow.rocketDefendersAreShadow,
    fast,
    charged: [charged],
  };
}

export interface RocketSpec {
  id: string;
  kind: RocketKind;
  /** Per slot: defender options with weights that sum to 1. */
  slots: Array<Array<{ def: DefenderSpec; weight: number }>>;
}

export function buildRocket(ctx: EngineContext, rocket: Rocket): RocketSpec {
  return {
    id: rocket.id,
    kind: rocket.kind,
    slots: rocket.slots.map((slot) => {
      const total = slot.options.reduce((s, o) => s + (o.weight ?? 1), 0);
      return slot.options.map((o) => ({ def: buildDefender(ctx, o.speciesId, rocket.kind), weight: (o.weight ?? 1) / total }));
    }),
  };
}

// ---------------------------------------------------------------------------
// Segments and team evaluation

export interface SegmentResult {
  state: TeamState;
  seconds: number;
  faints: number;
  lost: boolean;
  /** Share of the defender's HP left (0 unless your team was wiped out). */
  npcHpLeft: number;
  maxNpcEnergy: number;
  playerCharged: number;
  npcCharged: number;
  attackOrder?: number[];
}

export interface Outcome {
  weight: number;
  result: SegmentResult;
}

/** Runs segments for one team, memoised by starting state. One per team (the memo is team-specific). */
export class TeamEvaluator {
  private readonly memo = new Map<string, SegmentResult>();
  private readonly outcomeMemo = new Map<string, Outcome[]>();
  segments = 0;
  readonly ctx: EngineContext;
  readonly team: readonly Combatant[];
  readonly policy: PlayerPolicy;
  readonly trackAttackOrder: boolean;

  /** `policy` defaults to the context's risk policy. */
  constructor(
    ctx: EngineContext,
    team: readonly Combatant[],
    policy: PlayerPolicy = ctx.policy,
    trackAttackOrder = false,
  ) {
    this.ctx = ctx;
    this.team = team;
    this.policy = policy;
    this.trackAttackOrder = trackAttackOrder;
  }

  initialState(lead: number, kind: RocketKind): TeamState {
    return {
      active: lead,
      hp: this.team.map((a) => a.hp),
      energy: this.team.map(() => 0),
      atkStage: 0,
      defStage: 0,
      shields: this.ctx.profile.player.shields,
      npcShields: this.ctx.profile.npc.shields[kind],
      swapWait: 0,
      inputLocked: false,
    };
  }

  segment(state: TeamState, d: DefenderSpec, fast: BattleMove, charged: BattleMove, slotsAfter: number, first: boolean): SegmentResult {
    const key = `${stateKey(state)}#${d.key}#${fast.id}#${charged.id}#${slotsAfter}#${first ? 1 : 0}`;
    let r = this.memo.get(key);
    if (r) return r;
    this.segments++;
    const ctx = this.ctx;
    const npc = defenderCombatant(ctx, d, fast, charged);
    if (state.hp.every((h) => h <= 0)) {
      // The last attacker went down with the previous defender (a double knockout): this one is
      // left to the buddy.
      r = { state, seconds: 0, faints: 0, lost: true, npcHpLeft: 1, maxNpcEnergy: 0, playerCharged: 0, npcCharged: 0 };
      this.memo.set(key, r);
      return r;
    }
    const b = Battle.start(ctx.rules, ctx.dmg, this.team, npc, charged, state, {
      slotsAfter,
      npcPausedTurns: first ? 0 : ctx.rules.pauseAfterReplacement,
    });
    const attackOrder: number[] | undefined = this.trackAttackOrder ? [] : undefined;
    const policy: PlayerPolicy = attackOrder
      ? {
          decide: (battle) => {
            const action = this.policy.decide(battle);
            if (action < SWAP && !attackOrder.includes(battle.active)) attackOrder.push(battle.active);
            return action;
          },
          replacement: (battle) => this.policy.replacement(battle),
          shield: (battle, damage) => this.policy.shield(battle, damage),
        }
      : this.policy;
    if (b.hp[b.active]! <= 0) b.bringIn(policy.replacement(b), false);
    b.run(policy);
    r = {
      state: b.teamState(),
      seconds: b.seconds,
      faints: b.playerFaints,
      lost: b.lost,
      npcHpLeft: b.nHp / npc.hp,
      maxNpcEnergy: b.maxNpcEnergyAtInput,
      playerCharged: b.playerCharged,
      npcCharged: b.npcChargedCount,
      ...(attackOrder ? { attackOrder } : {}),
    };
    this.memo.set(key, r);
    return r;
  }

  /**
   * Every (fast, charged) moveset of the defender, equally likely. A charged move the NPC never
   * had the energy for can't change the battle, so those share one simulation run with a charged
   * move it never reaches. That holds only for policies that don't look at the NPC's charged move
   * before it is used (`Battle.npcRevealed`); this project's policies plan against the pool's most
   * damaging move until then. A policy that peeks would make this shortcut wrong.
   */
  outcomes(state: TeamState, d: DefenderSpec, slotsAfter: number, first: boolean): Outcome[] {
    const key = `${stateKey(state)}#${d.key}#${slotsAfter}#${first ? 1 : 0}`;
    let out = this.outcomeMemo.get(key);
    if (out) return out;
    out = [];
    const w = 1 / (d.fast.length * d.charged.length);
    for (const f of d.fast) {
      const blind = this.segment(state, d, f, NEVER_CHARGED, slotsAfter, first);
      for (const c of d.charged) {
        const result = c.energy > blind.maxNpcEnergy ? blind : this.segment(state, d, f, c, slotsAfter, first);
        out.push({ weight: w, result });
      }
    }
    this.outcomeMemo.set(key, out);
    return out;
  }
}

export interface LineupResult {
  speciesIds: [string, string, string];
  weight: number;
  meanSeconds: number;
  faintChance: number;
  expectedFaints: number;
  buddyChance: number;
}

export interface TeamOutcome {
  typicalSeconds: number;
  worstSeconds: number;
  faintChance: number;
  expectedFaints: number;
  buddyChance: number;
  lineups: LineupResult[];
  attackOrder?: number[];
}

interface Entry {
  state: TeamState;
  /** Probability. */
  p: number;
  /** Probability-weighted seconds. */
  s: number;
  /** First-use order so far, encoded as single-digit party indices. */
  attackOrder?: string;
}

interface Terminal {
  p: number;
  s: number;
  faint: number;
  faints: number;
  lost: number;
}

const countFainted = (state: TeamState) => state.hp.reduce((count, hp) => count + Number(hp <= 0), 0);

/** Your team against every lineup and defender moveset of a rocket, fixed lead. */
export function evaluateTeam(ev: TeamEvaluator, rocket: RocketSpec, lead: number): TeamOutcome {
  const { outcome } = ev.ctx;
  const lineups: LineupResult[] = [];
  const orderWeights = ev.trackAttackOrder ? new Map<string, number>() : undefined;
  const recordOrder = (order: string | undefined, weight: number) => {
    if (!orderWeights || !order) return;
    for (let length = 1; length <= order.length; length++) {
      const prefix = order.slice(0, length);
      orderWeights.set(prefix, (orderWeights.get(prefix) ?? 0) + weight);
    }
  };
  const walk = (slot: number, entries: Entry[], term: Terminal, weight: number, ids: string[]) => {
    if (slot === rocket.slots.length) {
      let p = term.p;
      let s = term.s;
      let faint = term.faint;
      let faints = term.faints;
      for (const e of entries) {
        p += e.p;
        s += e.s;
        const count = countFainted(e.state);
        if (count) faint += e.p;
        faints += e.p * count;
        recordOrder(e.attackOrder, e.p * weight);
      }
      lineups.push({
        speciesIds: ids as [string, string, string],
        weight,
        meanSeconds: s / p,
        faintChance: faint / p,
        expectedFaints: faints / p,
        buddyChance: term.lost / p,
      });
      return;
    }
    const slotsAfter = rocket.slots.length - 1 - slot;
    for (const opt of rocket.slots[slot]!) {
      const next = new Map<string, Entry>();
      const t = { ...term };
      for (const e of entries) {
        for (const { weight: w, result: r } of ev.outcomes(e.state, opt.def, slotsAfter, slot === 0)) {
          const p = e.p * w;
          const s = e.s * w + p * r.seconds;
          let attackOrder = e.attackOrder;
          if (r.attackOrder) {
            attackOrder ??= '';
            for (const index of r.attackOrder) if (!attackOrder.includes(String(index))) attackOrder += index;
          }
          if (r.lost) {
            const extra =
              rocket.kind === 'grunt' ? outcome.buddySecondsPerDefender * (r.npcHpLeft + slotsAfter) : outcome.lossSeconds;
            t.p += p;
            t.s += s + p * extra;
            const count = countFainted(r.state);
            if (count) t.faint += p;
            t.faints += p * count;
            t.lost += p;
            recordOrder(attackOrder, p * weight * opt.weight);
            continue;
          }
          const key = `${stateKey(r.state)}${attackOrder === undefined ? '' : `:${attackOrder}`}`;
          const prev = next.get(key);
          if (prev) {
            prev.p += p;
            prev.s += s;
          } else next.set(key, { state: r.state, p, s, ...(attackOrder === undefined ? {} : { attackOrder }) });
        }
      }
      walk(slot + 1, [...next.values()], t, weight * opt.weight, [...ids, opt.def.speciesId]);
    }
  };
  walk(0, [{ state: ev.initialState(lead, rocket.kind), p: 1, s: 0 }], { p: 0, s: 0, faint: 0, faints: 0, lost: 0 }, 1, []);

  let typical = 0;
  let faint = 0;
  let faints = 0;
  let buddy = 0;
  let worst = 0;
  for (const l of lineups) {
    typical += l.weight * l.meanSeconds;
    faint += l.weight * l.faintChance;
    faints += l.weight * l.expectedFaints;
    buddy += l.weight * l.buddyChance;
    worst = Math.max(worst, l.meanSeconds);
  }
  let attackOrder: number[] | undefined;
  if (orderWeights) {
    // Choose the most common next attacker given the prefix already chosen.
    attackOrder = [];
    const remaining = ev.team.map((_, index) => index);
    while (remaining.length) {
      const prefix = attackOrder.join('');
      remaining.sort((a, b) => (orderWeights.get(prefix + b) ?? 0) - (orderWeights.get(prefix + a) ?? 0) || a - b);
      attackOrder.push(remaining.shift()!);
    }
  }
  return {
    typicalSeconds: typical,
    worstSeconds: worst,
    faintChance: faint,
    expectedFaints: faints,
    buddyChance: buddy,
    lineups,
    ...(attackOrder ? { attackOrder } : {}),
  };
}

export interface DuelOutcome {
  /** Mean seconds to knock the defender out (a lost duel adds the unfinished share, see below). */
  seconds: number;
  faintChance: number;
  /** Mean share of the attacker's HP left. */
  hpLeft: number;
}

/**
 * One attacker against one defender from full HP and no energy, averaged over the defender's
 * movesets. A duel the attacker loses is charged `buddySecondsPerDefender` for the HP left.
 */
export function evaluateDuel(ev: TeamEvaluator, d: DefenderSpec, npcShields: number): DuelOutcome {
  const start: TeamState = { ...ev.initialState(0, d.kind), npcShields };
  let seconds = 0;
  let faint = 0;
  let hpLeft = 0;
  for (const { weight, result } of ev.outcomes(start, d, 0, true)) {
    seconds += weight * (result.seconds + (result.lost ? ev.ctx.outcome.buddySecondsPerDefender * result.npcHpLeft : 0));
    if (result.faints > 0) faint += weight;
    hpLeft += weight * (result.state.hp[0]! / ev.team[0]!.hp);
  }
  return { seconds, faintChance: faint, hpLeft };
}
