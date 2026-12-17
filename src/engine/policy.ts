import { FAST, SWAP, type Battle, type PlayerPolicy } from './battle.ts';
import type { BattleMove } from './moves.ts';

/**
 * The player's battle policy: risk-adjusted, not fastest-possible.
 *
 * Whenever a charged move is affordable (or a swap looks promising) it plays each candidate out
 * against the current defender with a simple base policy and picks the cheapest, where cost is
 * wall-clock seconds plus penalties for fainting, HP lost and shields spent, minus the value of
 * energy banked for the next defender. The Rocket's charged move is unknown until it's used, so
 * those playouts assume the most damaging one in the defender's pool (risk-averse, and it keeps
 * results independent of the real move until the NPC fires it).
 *
 * The weights are model choices, not game mechanics, so they live here rather than in the
 * mechanics profile.
 */
export interface PolicyParams {
  /** An attacker fainting while others remain: healing afterwards plus the risk it stands for. */
  faintSeconds: number;
  /** The last attacker fainting: the buddy has to fight (grunts) or the battle is lost (leaders). */
  lastFaintSeconds: number;
  /** A full HP bar lost while more defenders are still to come. */
  hpSeconds: number;
  /** 100 energy banked for the next defender. */
  energySeconds: number;
  /** Keeping a shield for later. */
  shieldSeconds: number;
  /** Keeping the swap (45 s cooldown) available while more defenders are to come. */
  swapSeconds: number;
  /** Leaving a full-HP defender for a teammate (scaled by the HP it has left). */
  unfinishedSeconds: number;
  /** Shield a Rocket charged move that would faint you or take at least this share of max HP. */
  shieldDamageFraction: number;
  /** Playout length cap, in turns. */
  horizonTurns: number;
  /** Consider a manual swap when a benched attacker's kill-time to die-time ratio is this much better… */
  swapRatio: number;
  /** …or when it would knock the defender out with fast moves in this share of the time. */
  swapSpeedRatio: number;
  /** QuickPolicy (pre-screening only): swap when a benched attacker's ratio is this share of the active one's. */
  quickSwapRatio: number;
}

export const DEFAULT_POLICY: PolicyParams = {
  faintSeconds: 20,
  lastFaintSeconds: 60,
  hpSeconds: 12,
  energySeconds: 6,
  shieldSeconds: 3,
  swapSeconds: 4,
  unfinishedSeconds: 25,
  shieldDamageFraction: 0.4,
  horizonTurns: 160,
  swapRatio: 0.8,
  swapSpeedRatio: 0.75,
  quickSwapRatio: 0.5,
};

/** The Rocket's charged-move pool per defender species, for planning before it's revealed. */
export type NpcPool = (speciesId: string) => readonly BattleMove[];

function affordable(b: Battle): number[] {
  const a = b.team[b.active]!;
  const e = b.energy[b.active]!;
  const out: number[] = [];
  a.charged.forEach((m, k) => {
    if (e >= m.energy) out.push(k);
  });
  return out;
}

function cheapest(b: Battle, ks: number[]): number {
  const moves = b.team[b.active]!.charged;
  return ks.reduce((best, k) => (moves[k]!.energy < moves[best]!.energy ? k : best), ks[0]!);
}

function shouldShield(b: Battle, damage: number, p: PolicyParams): boolean {
  const hp = b.hp[b.active]!;
  return damage >= hp || damage >= p.shieldDamageFraction * b.team[b.active]!.hp;
}

/** Turns for attacker `i` to knock the defender out with fast moves alone. */
function turnsToKill(b: Battle, i: number): number {
  return Math.ceil(b.nHp / b.playerDamage(0, i)) * b.team[i]!.fast.turns;
}

/** Prefer cheap shield baits. Guaranteed buffs still apply through a shield. */
export function shieldBaitIndex(moves: readonly BattleMove[]): number {
  const cost = (move: BattleMove) => {
    const [attack, defense] = move.selfBuffs ?? [0, 0];
    const [enemyAttack, enemyDefense] = move.opponentBuffs ?? [0, 0];
    return move.energy - 6 * (attack + defense - enemyAttack - enemyDefense);
  };
  return moves.reduce((best, move, i) => (cost(move) < cost(moves[best]!) ? i : best), 0);
}

/** Model using a finishing charge when the fast-move race has little room for a late input. */
function gruntFinisher(b: Battle): number | undefined {
  const active = b.team[b.active]!;
  const hp = b.hp[b.active]!;
  if (b.npcShields > 0 || hp > active.hp * 0.25) return;
  const turnsToFaint = Math.ceil(hp / b.npcDamage(0)) * b.npc.fast.turns;
  if (turnsToKill(b, b.active) + b.npc.fast.turns < turnsToFaint) return;
  const finishers = affordable(b).filter((i) => b.playerDamage(i + 1) >= b.nHp);
  if (finishers.length) return cheapest(b, finishers);
}

/** A policy override for the actual battle. The underlying policy's playouts stay lightweight. */
export function battlePolicy(base: PlayerPolicy, grunt: boolean, shieldLead?: { index: number; bait: number }): PlayerPolicy {
  if (!grunt && !shieldLead) return base;
  return {
    decide(b) {
      if (shieldLead && b.active === shieldLead.index && b.npcShields > 0) {
        const move = b.team[b.active]!.charged[shieldLead.bait]!;
        return b.energy[b.active]! >= move.energy ? shieldLead.bait : FAST;
      }
      return (grunt ? gruntFinisher(b) : undefined) ?? base.decide(b);
    },
    replacement: (b) => base.replacement(b),
    shield: (b, damage) => base.shield(b, damage),
  };
}

/** Turns to knock the defender out over turns until attacker `i` falls to its fast moves alone. */
function matchupRatio(b: Battle, i: number): number {
  const toDie = Math.ceil(b.hp[i]! / b.npcDamage(0, i)) * b.npc.fast.turns;
  return turnsToKill(b, i) / Math.max(1, toDie);
}

/**
 * Fires charged moves as they become affordable unless fast moves will finish the defender before
 * the Rocket can act again; with Rocket shields up it fires the cheapest move to bait them.
 */
export class BasePolicy implements PlayerPolicy {
  protected readonly params: PolicyParams;
  /** The Rocket charged move the player plans around while the real one is unknown. */
  protected readonly threat: (b: Battle) => BattleMove;
  constructor(params: PolicyParams, threat: (b: Battle) => BattleMove) {
    this.params = params;
    this.threat = threat;
  }

  decide(b: Battle): number {
    const ks = affordable(b);
    if (!ks.length) return FAST;
    if (b.npcShields > 0) return cheapest(b, ks);
    if (this.fastFinishesFirst(b)) return FAST;
    return this.bestCharged(b, ks);
  }

  /** The cheapest move that knocks the defender out, else the hardest-hitting affordable one. */
  protected bestCharged(b: Battle, ks: number[]): number {
    const moves = b.team[b.active]!.charged;
    let ko = -1;
    let best = ks[0]!;
    let bestDamage = -1;
    for (const k of ks) {
      const d = b.playerDamage(k + 1);
      if (d >= b.nHp && (ko < 0 || moves[k]!.energy < moves[ko]!.energy)) ko = k;
      if (d > bestDamage) {
        bestDamage = d;
        best = k;
      }
    }
    return ko >= 0 ? ko : best;
  }

  /** True if fast moves knock the defender out before the Rocket's next move can land. */
  protected fastFinishesFirst(b: Battle): boolean {
    const a = b.team[b.active]!;
    const hits = Math.ceil(b.nHp / b.playerDamage(0));
    const koTurn = b.turn + hits * a.fast.turns; // the last hit lands on its final turn
    const npcInput = Math.max(b.pauseThrough + 1, b.turn + 1 + b.nCd);
    const charged = b.npcRevealed ? b.npcCharged : this.threat(b);
    const npcCanCharge = b.nEnergy >= charged.energy;
    const npcLands = npcCanCharge ? npcInput : npcInput + b.npc.fast.turns - 1;
    return koTurn < npcLands;
  }

  replacement(b: Battle): number {
    let best = -1;
    let bestRatio = Infinity;
    b.hp.forEach((h, i) => {
      if (h <= 0) return;
      const r = matchupRatio(b, i);
      if (r < bestRatio) {
        bestRatio = r;
        best = i;
      }
    });
    return best;
  }

  shield(b: Battle, damage: number): boolean {
    return shouldShield(b, damage, this.params);
  }
}

/**
 * The base policy plus a simple swap rule: swap when a benched attacker's kill-time to die-time
 * ratio is at most `quickSwapRatio` of the active one's. No playouts, so several times faster than
 * the risk policy; the optimizer uses it to pre-screen teams.
 */
export class QuickPolicy extends BasePolicy {
  override decide(b: Battle): number {
    if (b.canSwap()) {
      const current = matchupRatio(b, b.active);
      let best = -1;
      let bestRatio = this.params.quickSwapRatio * current;
      b.hp.forEach((h, i) => {
        if (i === b.active || h < 0.3 * b.team[i]!.hp) return;
        const r = matchupRatio(b, i);
        if (r < bestRatio) {
          bestRatio = r;
          best = i;
        }
      });
      if (best >= 0) return SWAP + best;
    }
    return super.decide(b);
  }
}

/** Never fires a charged move (bank everything for later). */
class FastOnly extends BasePolicy {
  override decide(): number {
    return FAST;
  }
}

/** Plays `first` on its first decision, then defers to `then`. */
class FirstThen implements PlayerPolicy {
  private used = false;
  private readonly first: number;
  private readonly then: PlayerPolicy;
  constructor(first: number, then: PlayerPolicy) {
    this.first = first;
    this.then = then;
  }
  decide(b: Battle): number {
    if (!this.used) {
      this.used = true;
      return this.first;
    }
    return this.then.decide(b);
  }
  replacement(b: Battle): number {
    return this.then.replacement(b);
  }
  shield(b: Battle, damage: number): boolean {
    return this.then.shield(b, damage);
  }
}

export class RiskPolicy extends BasePolicy implements PlayerPolicy {
  private readonly threatCache = new Map<string, BattleMove>();
  private readonly fastOnly: FastOnly;
  private readonly base: BasePolicy;
  /** Playouts run, for profiling. */
  playouts = 0;
  private readonly npcPool: NpcPool;

  constructor(params: PolicyParams, npcPool: NpcPool) {
    const threat = (b: Battle) => this.assumedThreat(b);
    super(params, threat);
    this.npcPool = npcPool;
    this.base = new BasePolicy(params, threat);
    this.fastOnly = new FastOnly(params, threat);
  }

  /** The most damaging charged move in the defender's pool against the active attacker. */
  assumedThreat(b: Battle): BattleMove {
    const key = `${b.npc.speciesId}|${b.team[b.active]!.name}`;
    let move = this.threatCache.get(key);
    if (!move) {
      let best = -1;
      for (const m of this.npcPool(b.npc.speciesId)) {
        const d = b.npcMoveDamage(m);
        if (d > best) {
          best = d;
          move = m;
        }
      }
      move ??= b.npcCharged;
      this.threatCache.set(key, move);
    }
    return move;
  }

  override decide(b: Battle): number {
    const ks = affordable(b);
    const memo = b.events * 4 + ks.length;
    if (b.policyMemo === memo) return FAST; // holding fast moves until something changes
    const swaps = this.swapCandidates(b);
    if (!ks.length && !swaps.length) return FAST;

    const fires = b.npcShields > 0 && ks.length ? [cheapest(b, ks)] : ks;
    let bestAction = FAST;
    let bestCost = this.playout(b, new FirstThen(FAST, this.base), true);
    let hold = false;
    if (ks.length) {
      const holdCost = this.playout(b, this.fastOnly, true);
      if (holdCost < bestCost) {
        bestCost = holdCost;
        hold = true;
      }
    }
    for (const k of fires) {
      const c = this.playout(b, new FirstThen(k, this.base), true);
      if (c < bestCost) {
        bestCost = c;
        bestAction = k;
        hold = false;
      }
    }
    for (const j of swaps) {
      const c = this.playout(b, new FirstThen(SWAP + j, this.base), true);
      if (c < bestCost) {
        bestCost = c;
        bestAction = SWAP + j;
        hold = false;
      }
    }
    b.policyMemo = hold ? memo : -1;
    return bestAction;
  }

  override replacement(b: Battle): number {
    let best = -1;
    let bestCost = Infinity;
    b.hp.forEach((h, i) => {
      if (h <= 0) return;
      const trial = b.clone();
      trial.bringIn(i, false);
      const c = this.playout(trial, this.base, false, b);
      if (c < bestCost) {
        bestCost = c;
        best = i;
      }
    });
    return best;
  }

  private swapCandidates(b: Battle): number[] {
    if (!b.canSwap()) return [];
    const current = matchupRatio(b, b.active);
    const kill = turnsToKill(b, b.active);
    const out: number[] = [];
    b.hp.forEach((h, i) => {
      if (i === b.active || h <= 0 || h < 0.3 * b.team[i]!.hp) return;
      const p = this.params;
      if (matchupRatio(b, i) < p.swapRatio * current || turnsToKill(b, i) < p.swapSpeedRatio * kill) out.push(i);
    });
    return out;
  }

  /**
   * Plays the current defender out from `b` with `policy` and returns its risk-adjusted cost,
   * measured from `origin` (defaults to `b`). Stops at the first faint on either side.
   * `midTurn`: `b` is waiting for this turn's decision, so the playout finishes this turn first.
   */
  private playout(b: Battle, policy: PlayerPolicy, midTurn: boolean, origin: Battle = b): number {
    this.playouts++;
    const p = this.params;
    const sim = b.clone();
    sim.policyMemo = -1;
    if (!sim.npcRevealed) sim.setNpcCharged(this.assumedThreat(sim));
    const faintsBefore = origin.playerFaints;
    const stop = sim.turn + p.horizonTurns;
    let going = midTurn ? sim.finishTurn(policy) : true;
    while (going && sim.turn < stop && sim.playerFaints === faintsBefore) going = sim.step(policy);

    let cost = sim.seconds - origin.seconds;
    if (!sim.done) cost += (sim.nHp / sim.npc.hp) * p.unfinishedSeconds;
    if (sim.playerFaints > faintsBefore) cost += sim.aliveCount() > 0 ? p.faintSeconds : p.lastFaintSeconds;
    if (origin.slotsAfter > 0) {
      for (let i = 0; i < sim.hp.length; i++) {
        const lost = origin.hp[i]! - sim.hp[i]!;
        if (lost > 0) cost += (lost / sim.team[i]!.hp) * p.hpSeconds;
        cost -= ((sim.energy[i]! - origin.energy[i]!) / 100) * p.energySeconds;
      }
    }
    cost += (origin.shields - sim.shields) * p.shieldSeconds;
    if (origin.slotsAfter > 0 && sim.swapReady > origin.swapReady) cost += p.swapSeconds;
    return cost;
  }
}
