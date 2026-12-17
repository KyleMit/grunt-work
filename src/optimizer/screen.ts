import type { EngineContext, DefenderSpec, RocketSpec } from '../engine/team.ts';
import { playerStats, typesOf, type Combatant } from '../engine/stats.ts';
import type { BattleMove } from '../engine/moves.ts';
import { shieldBaitIndex } from '../engine/policy.ts';
import type { Build, Moveset } from './candidates.ts';

/**
 * Stage 0: a quick type-and-DPS screen in the spirit of Ginden's no-mega Rocket rankings. It
 * estimates each build's wall-clock time to knock out each defender on its own (fast moves plus
 * its best charged move, counting the NPC's pause after each charged move) and the share of its HP
 * it would lose, and keeps the best charged moves for each fast move. Only the stage 1 simulations
 * rank anything; this just decides what is worth simulating.
 */

export interface RocketDefender {
  def: DefenderSpec;
  /** Summed over the slots it appears in; each slot's options sum to 1. */
  weight: number;
}

export function rocketDefenders(rocket: RocketSpec): RocketDefender[] {
  const byKey = new Map<string, RocketDefender>();
  for (const slot of rocket.slots) {
    for (const { def, weight } of slot) {
      const prev = byKey.get(def.key);
      if (prev) prev.weight += weight;
      else byKey.set(def.key, { def, weight });
    }
  }
  return [...byKey.values()];
}

export interface Screened {
  build: Build;
  moveset: Moveset;
  /** Weighted estimate of seconds plus risk, as if this build faced every defender alone. */
  score: number;
  /** The same estimate per defender, in `rocketDefenders` order. */
  perDefender: number[];
}

/** Weights of the screen's HP-loss terms, in seconds. Model choices, like the policy weights. */
const HP_LOST_SECONDS = 12;
const OVERKILL_SECONDS = 40;

function statsCombatant(ctx: EngineContext, b: Build): Combatant {
  const p = ctx.pokemon.get(b.speciesId)!;
  const fast = ctx.moves.get(b.fastMoves[0]!);
  return {
    ...playerStats(p.baseStats, b.ivs, b.level),
    name: b.key,
    speciesId: b.speciesId,
    types: typesOf(p),
    shadow: b.variant === 'shadow',
    fast,
    charged: [],
  };
}

function npcCombatant(ctx: EngineContext, d: DefenderSpec): Combatant {
  return {
    ...d.stats,
    name: d.key,
    speciesId: d.speciesId,
    types: d.types,
    shadow: ctx.profile.shadow.rocketDefendersAreShadow,
    fast: d.fast[0]!,
    charged: d.charged,
  };
}

function* choose<T>(items: readonly T[], k: number, start = 0, acc: T[] = []): Generator<T[]> {
  if (acc.length === k) {
    yield acc;
    return;
  }
  for (let i = start; i < items.length; i++) yield* choose(items, k, i + 1, [...acc, items[i]!]);
}

/** Screens one build against a rocket's defenders: the best charged moves per fast move, best first. */
export function screenBuild(ctx: EngineContext, build: Build, defenders: readonly RocketDefender[]): Screened[] {
  const { rules, dmg } = ctx;
  const a = statsCombatant(ctx, build);
  const fasts = build.fastMoves.map((m) => ctx.moves.get(m));
  const chargeds = build.chargedMoves.map((m) => ctx.moves.get(m));
  const freeTurns = rules.pauseAfterCharged + 1;

  // cost[f][c + 1][d]: c = -1 is fast moves only.
  const cost = fasts.map(() => chargeds.map(() => [] as number[]).concat([[]]));
  defenders.forEach(({ def }, di) => {
    const n = npcCombatant(ctx, def);
    // The NPC's damage per turn while it isn't paused: fast moves plus the energy they build,
    // spent on its most damaging charged move per energy (risk-averse, like the policy).
    let bestPerEnergy = 0;
    for (const c of def.charged) bestPerEnergy = Math.max(bestPerEnergy, dmg.damage(c, n, a) / c.energy);
    let npcRate = 0;
    for (const f of def.fast) npcRate += (dmg.damage(f, n, a) + f.gain * bestPerEnergy) / f.turns;
    npcRate /= def.fast.length;

    fasts.forEach((f, fi) => {
      const dF = dmg.damage(f, a, n);
      const estimate = (c: BattleMove | null) => {
        let turns: number;
        let wall: number;
        let charges: number;
        if (!c) {
          turns = Math.ceil(n.hp / dF) * f.turns;
          wall = turns * rules.turnSeconds;
          charges = 0;
        } else {
          const hits = Math.ceil(c.energy / f.gain);
          const cycles = n.hp / (hits * dF + dmg.damage(c, a, n));
          turns = cycles * (hits * f.turns + 1);
          wall = cycles * (hits * f.turns * rules.turnSeconds + rules.playerChargedSeconds);
          charges = cycles;
        }
        const exposed = Math.max(0, turns - charges * freeTurns);
        const lost = (npcRate * exposed) / a.hp;
        return wall + HP_LOST_SECONDS * Math.min(lost, 1) + OVERKILL_SECONDS * Math.max(0, lost - 1);
      };
      cost[fi]![chargeds.length]![di] = estimate(null);
      chargeds.forEach((c, ci) => {
        cost[fi]![ci]![di] = estimate(c);
      });
    });
  });

  const k = Math.min(build.chargedCount, chargeds.length);
  const indices = chargeds.map((_, i) => i);
  const required = (build.requiredChargedMoves ?? []).map((move) => build.chargedMoves.indexOf(move));
  const sets = [...choose(indices, k)].filter((set) => required.every((index) => set.includes(index)));
  const out: Screened[] = [];
  fasts.forEach((f, fi) => {
    let best: Screened | undefined;
    for (const set of sets) {
      let score = 0;
      const perDefender = defenders.map(({ weight }, di) => {
        let c = cost[fi]![chargeds.length]![di]!;
        for (const ci of set) c = Math.min(c, cost[fi]![ci]![di]!);
        score += weight * c;
        return c;
      });
      if (!best || score < best.score) {
        best = { build, moveset: { fast: f.id, charged: set.map((i) => chargeds[i]!.id) }, score, perDefender };
      }
    }
    if (best) out.push(best);
  });
  return out.sort((x, y) => x.score - y.score);
}

/** A second route into the shortlist for leads that can soak hits while building two charges. */
export function screenShieldLeads(ctx: EngineContext, rocket: RocketSpec, screened: Screened[][]): Screened[] {
  const openers = rocket.slots[0]!.map(({ def, weight }) => ({ npc: npcCombatant(ctx, def), def, weight }));
  return screened.flatMap((options) => {
    const build = options[0]!.build;
    const attacker = statsCombatant(ctx, build);
    const charges = build.chargedMoves.map((m) => ctx.moves.get(m));
    const bait = charges[shieldBaitIndex(charges)]!;
    return options.map((option) => {
      const fast = ctx.moves.get(option.moveset.fast);
      const turns = Math.ceil((2 * bait.energy) / fast.gain) * fast.turns;
      const exposed = Math.max(0, turns - ctx.rules.pauseAfterCharged);
      const hpLoss = openers.reduce((sum, { npc, def, weight }) => {
        const rate = def.fast.reduce((total, move) => total + ctx.dmg.damage(move, npc, attacker) / move.turns, 0);
        return sum + weight * exposed * rate / (def.fast.length * attacker.hp);
      }, 0);
      const charged = option.moveset.charged.includes(bait.id)
        ? option.moveset.charged
        : [...new Set([bait.id, ...(build.requiredChargedMoves ?? []), ...option.moveset.charged])].slice(0, build.chargedCount);
      return { ...option, moveset: { fast: fast.id, charged }, score: turns * ctx.rules.turnSeconds + 25 * hpLoss };
    });
  }).sort((a, b) => a.score - b.score);
}
