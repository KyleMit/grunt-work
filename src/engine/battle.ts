import type { MechanicsProfile } from '../data/mechanics.ts';
import type { DamageModel } from './damage.ts';
import type { BattleMove } from './moves.ts';
import type { Combatant } from './stats.ts';

/**
 * Rocket battle turn loop.
 *
 * The turn core follows pvpoke's Battle.js as ported line by line in hestonhamilton's
 * battle.py (HH, f10076f): simultaneous decisions, fast-move damage on the move's last turn,
 * charged moves resolving on the turn they're chosen, raw-attack charged-move priority, a
 * no-input turn after any charged move, floating fast moves landing right after one, and
 * replacements clearing the queue. The Rocket layer follows HH's rocket.py: NPC pauses after any
 * charged move (on top of the no-input turn), after any replacement (overriding a running pause)
 * and after your manual swap; NPC fires its charged move as soon as it can afford it; leaders
 * shield your first charged moves. Every constant comes from the mechanics profile.
 *
 * The engine runs one *segment* at a time: one Rocket defender from its arrival until it faints
 * (or your whole team does). Nothing crosses a faint except HP, energy, shields, your active
 * Pokémon's stat stages and the swap timer, so segments compose into a full 3-defender battle.
 */

/** Player action codes returned by a policy. Charged moves are 0 or 1 (index into `charged`). */
export const FAST = -1;
export const SWAP = 100;

export interface BattleRules {
  turnSeconds: number;
  pauseAfterCharged: number;
  pauseAfterReplacement: number;
  pauseAfterSwap: number;
  pauseAddsToLock: boolean;
  replacementOverrides: boolean;
  /** No new inputs from either side the turn after a charged move (pvpoke). */
  noInputAfterCharged: boolean;
  /** An NPC fast move already in flight when a pause starts still lands. */
  fastInFlightLands: boolean;
  cmpLoserStillFires: boolean;
  energyCap: number;
  swapTurns: number;
  playerChargedSeconds: number;
  npcChargedSeconds: number;
  faintSeconds: number;
  swapSeconds: number;
  /**
   * Runaway guard per segment, at the battle timer's base length in turns. The in-game timer
   * itself (per battle, extended per charged move) isn't modelled: the slowest team in the
   * results takes about a fifth of it.
   */
  maxTurns: number;
}

export function battleRules(profile: MechanicsProfile): BattleRules {
  const t = profile.turnSeconds;
  return {
    turnSeconds: t,
    pauseAfterCharged: profile.npc.pauseTurns.afterChargedMove,
    pauseAfterReplacement: profile.npc.pauseTurns.afterReplacement,
    pauseAfterSwap: profile.npc.pauseTurns.afterPlayerSwap,
    pauseAddsToLock: profile.npc.pauseAddsToPostChargeLock,
    replacementOverrides: profile.npc.replacementPauseOverridesRunning,
    noInputAfterCharged: profile.turnRules.noInputTurnAfterChargedMove,
    fastInFlightLands: profile.npc.fastMoveInFlightStillLands,
    cmpLoserStillFires: profile.turnRules.cmpLoserStillFires,
    energyCap: profile.turnRules.energyCap,
    swapTurns: Math.round(profile.player.swapCooldownSeconds / t),
    playerChargedSeconds: profile.wallClock.playerChargedMoveSeconds,
    npcChargedSeconds: profile.wallClock.npcChargedMoveSeconds,
    faintSeconds: profile.wallClock.faintSwitchSeconds,
    swapSeconds: profile.wallClock.playerSwapSeconds ?? 0,
    maxTurns: Math.round(profile.timer.baseSeconds / t),
  };
}

/** What carries from one Rocket defender to the next. */
export interface TeamState {
  active: number;
  hp: readonly number[];
  energy: readonly number[];
  /** Stat stages of the active Pokémon (they persist until it leaves the field). */
  atkStage: number;
  defStage: number;
  shields: number;
  npcShields: number;
  /** Turns until a manual swap is allowed. */
  swapWait: number;
  /** The previous defender went down to a charged move, so the next turn takes no inputs. */
  inputLocked: boolean;
}

export function stateKey(s: TeamState): string {
  return `${s.active}|${s.hp.join(',')}|${s.energy.join(',')}|${s.atkStage},${s.defStage}|${s.shields},${s.npcShields}|${s.swapWait}|${s.inputLocked ? 1 : 0}`;
}

export interface PlayerPolicy {
  /** Called whenever the player may act. Returns FAST, a charged index, or SWAP + team index. */
  decide(b: Battle): number;
  /** Picks who comes in after a faint (free swap). */
  replacement(b: Battle): number;
  /** Whether to shield an incoming NPC charged move that would deal `damage`. */
  shield(b: Battle, damage: number): boolean;
}

/** Stands in for a Rocket charged move the NPC never reaches (see runSegment's `placeholder`). */
export const NEVER_CHARGED: BattleMove = {
  id: '(never)',
  type: 'normal',
  power: 0,
  energy: Number.POSITIVE_INFINITY,
  gain: 0,
  turns: 1,
  charged: true,
  selfBuffs: null,
  opponentBuffs: null,
};

/** Per-segment damage terms, so each hit is a few multiplications in pvpoke's order. */
interface MoveTerms {
  /** power × STAB, pvpoke's first product. */
  ps: number;
  eff: number;
}

export class Battle {
  // --- static for the segment
  rules!: BattleRules;
  dmg!: DamageModel;
  team!: readonly Combatant[];
  npc!: Combatant;
  npcCharged!: BattleMove;
  /** Rocket defenders still to come after this one. */
  slotsAfter = 0;
  /** [attacker][0 = fast, 1.. = charged] vs the NPC. */
  pTerms!: MoveTerms[][];
  /** [attacker][0 = NPC fast, 1 = NPC charged] vs that attacker. */
  nTerms!: MoveTerms[][];
  playerWinsCmp!: boolean[];

  // --- player
  hp!: number[];
  energy!: number[];
  active = 0;
  pAtk = 0;
  pDef = 0;
  pAtkEff = 0;
  pDefEff = 0;
  pCd = 0;
  pFastStart = -1;
  shields = 0;
  swapReady = 0;

  // --- NPC
  nHp = 0;
  nEnergy = 0;
  nAtk = 0;
  nDef = 0;
  nAtkEff = 0;
  nDefEff = 0;
  nCd = 0;
  nFastStart = -1;
  npcShields = 0;
  pauseThrough = 0;
  npcRevealed = false;

  // --- turn state and accounting
  turn = 0;
  prevCharged = false;
  seconds = 0;
  playerCharged = 0;
  npcChargedCount = 0;
  playerFaints = 0;
  /** Highest NPC energy at any turn it was free to act; decides which charged moves can matter. */
  maxNpcEnergyAtInput = 0;
  /** Bumped on anything a policy should re-plan after (charged move, faint, swap, new defender). */
  events = 0;
  done = false;
  lost = false;
  timedOut = false;
  /** Free for the policy (e.g. "hold fast moves until events changes"). */
  policyMemo = -1;

  static start(
    rules: BattleRules,
    dmg: DamageModel,
    team: readonly Combatant[],
    npc: Combatant,
    npcCharged: BattleMove,
    state: TeamState,
    opts: { slotsAfter: number; npcPausedTurns: number },
  ): Battle {
    const b = new Battle();
    b.rules = rules;
    b.dmg = dmg;
    b.team = team;
    b.npc = npc;
    b.npcCharged = npcCharged;
    b.slotsAfter = opts.slotsAfter;
    b.hp = [...state.hp];
    b.energy = [...state.energy];
    b.active = state.active;
    b.pAtk = state.atkStage;
    b.pDef = state.defStage;
    b.shields = state.shields;
    b.npcShields = state.npcShields;
    b.swapReady = state.swapWait;
    b.prevCharged = state.inputLocked;
    b.nHp = npc.hp;
    b.pauseThrough = opts.npcPausedTurns;

    const terms = (move: BattleMove, attacker: Combatant, defender: Combatant): MoveTerms => ({
      ps: move.power * (move.type === attacker.types[0] || move.type === attacker.types[1] ? dmg.stab : 1),
      eff: dmg.effectiveness(move.type, defender.types),
    });
    b.pTerms = team.map((a) => [a.fast, ...a.charged].map((m) => terms(m, a, npc)));
    b.nTerms = team.map((a) => [terms(npc.fast, npc, a), terms(npcCharged, npc, a)]);
    // pvpoke Battle.js L780-L785: priority to the higher *unmodified* attack; ties go to the Rocket.
    b.playerWinsCmp = team.map((a) => a.atk > npc.atk);
    b.refreshPlayerStats();
    b.refreshNpcStats();
    return b;
  }

  clone(): Battle {
    const c = Object.assign(new Battle(), this) as Battle;
    c.hp = [...this.hp];
    c.energy = [...this.energy];
    return c;
  }

  // --- stats and damage

  private effStat(stat: number, stage: number, shadow: boolean, shadowMult: number): number {
    let m = this.dmg.stageMultiplier(stage);
    if (shadow) m *= shadowMult;
    return stat * m;
  }

  refreshPlayerStats(): void {
    const a = this.team[this.active]!;
    this.pAtkEff = this.effStat(a.atk, this.pAtk, a.shadow, this.dmg.shadowAtk);
    this.pDefEff = this.effStat(a.def, this.pDef, a.shadow, this.dmg.shadowDef);
  }

  refreshNpcStats(): void {
    this.nAtkEff = this.effStat(this.npc.atk, this.nAtk, this.npc.shadow, this.dmg.shadowAtk);
    this.nDefEff = this.effStat(this.npc.def, this.nDef, this.npc.shadow, this.dmg.shadowDef);
  }

  private hit(t: MoveTerms, atk: number, def: number): number {
    return Math.floor(t.ps * (atk / def) * t.eff * 0.5 * this.dmg.bonus) + 1;
  }

  /** Damage attacker `i` deals to the NPC with move slot `slot` (0 fast, 1+ charged), at current stages. */
  playerDamage(slot: number, i = this.active): number {
    const a = this.team[i]!;
    const atk = i === this.active ? this.pAtkEff : this.effStat(a.atk, 0, a.shadow, this.dmg.shadowAtk);
    return this.hit(this.pTerms[i]![slot]!, atk, this.nDefEff);
  }

  /** Damage the NPC deals to attacker `i` with its fast (0) or charged (1) move, at current stages. */
  npcDamage(slot: 0 | 1, i = this.active): number {
    const a = this.team[i]!;
    const def = i === this.active ? this.pDefEff : this.effStat(a.def, 0, a.shadow, this.dmg.shadowDef);
    return this.hit(this.nTerms[i]![slot]!, this.nAtkEff, def);
  }

  /** Swaps in a different Rocket charged move (planning against a move the NPC hasn't shown yet). */
  setNpcCharged(move: BattleMove): void {
    this.npcCharged = move;
    const npc = this.npc;
    const ps = move.power * (move.type === npc.types[0] || move.type === npc.types[1] ? this.dmg.stab : 1);
    this.nTerms = this.team.map((a, i) => [this.nTerms[i]![0]!, { ps, eff: this.dmg.effectiveness(move.type, a.types) }]);
  }

  /** Damage `move` (any NPC move) would deal to attacker `i`, used for planning against unseen moves. */
  npcMoveDamage(move: BattleMove, i = this.active): number {
    const a = this.team[i]!;
    const ps = move.power * (move.type === this.npc.types[0] || move.type === this.npc.types[1] ? this.dmg.stab : 1);
    const def = i === this.active ? this.pDefEff : this.effStat(a.def, 0, a.shadow, this.dmg.shadowDef);
    return this.hit({ ps, eff: this.dmg.effectiveness(move.type, a.types) }, this.nAtkEff, def);
  }

  aliveCount(): number {
    let n = 0;
    for (const h of this.hp) if (h > 0) n++;
    return n;
  }

  canSwap(): boolean {
    return this.turn >= this.swapReady && this.aliveCount() > 1;
  }

  // --- the turn

  /** Plays one turn. Returns false once the segment is over. */
  step(policy: PlayerPolicy): boolean {
    if (this.done || this.lost) return false;
    this.beginTurn();
    return this.finishTurn(policy);
  }

  /** Starts the next turn: the turn counter and cooldowns move on, nothing is decided yet. */
  beginTurn(): void {
    this.turn++;
    if (this.pCd > 0) this.pCd--;
    if (this.nCd > 0) this.nCd--;
  }

  /**
   * Decides and resolves the current turn. A policy that plans by simulation calls this on a
   * clone of the battle it is deciding for, so its trial action happens on the same turn.
   */
  finishTurn(policy: PlayerPolicy): boolean {
    const r = this.rules;
    const turn = this.turn;
    const prev = this.prevCharged;
    const locked = prev && r.noInputAfterCharged;

    // Decisions (simultaneous, before anything resolves). No new inputs the turn after a charged move.
    let pCharged = -1;
    let nCharged = false;
    if (!locked && this.pCd === 0) {
      const action = policy.decide(this);
      if (action >= SWAP) {
        this.swapTo(action - SWAP);
      } else if (action === FAST) {
        this.pFastStart = turn;
        this.pCd += this.team[this.active]!.fast.turns;
      } else {
        const move = this.team[this.active]!.charged[action];
        if (!move || this.energy[this.active]! < move.energy) throw new Error(`Policy chose an unusable charged move ${action}`);
        pCharged = action;
        this.pCd += 1;
      }
    }
    if (!locked && this.nCd === 0 && turn > this.pauseThrough) {
      if (this.nEnergy > this.maxNpcEnergyAtInput) this.maxNpcEnergyAtInput = this.nEnergy;
      if (this.nEnergy >= this.npcCharged.energy) {
        nCharged = true;
        this.nCd += 1;
      } else {
        this.nFastStart = turn;
        this.nCd += this.npc.fast.turns;
      }
    }

    // Charged moves first, higher raw attack first; the loser still fires if the profile says so.
    let chargedFired = false;
    if (pCharged >= 0 || nCharged) {
      const playerFirst = pCharged >= 0 && (!nCharged || this.playerWinsCmp[this.active]!);
      if (playerFirst) {
        if (this.playerChargedResolve(pCharged, turn)) chargedFired = true;
        if (nCharged && this.npcChargedResolve(turn, policy)) chargedFired = true;
      } else {
        if (nCharged && this.npcChargedResolve(turn, policy)) chargedFired = true;
        if (pCharged >= 0 && this.playerChargedResolve(pCharged, turn)) chargedFired = true;
      }
    }

    // Fast moves land on their last turn, or right after a charged move ("floating").
    if (this.pFastStart >= 0) {
      const age = turn - this.pFastStart;
      const a = this.team[this.active]!;
      if (age >= a.fast.turns - 1 || (prev && age > 0)) {
        this.pFastStart = -1;
        if (this.nHp > 0 && !(this.hp[this.active]! < 1 && this.pFaintByCharged)) {
          this.energy[this.active] = Math.min(r.energyCap, this.energy[this.active]! + a.fast.gain);
          this.nHp = Math.max(0, this.nHp - this.hit(this.pTerms[this.active]![0]!, this.pAtkEff, this.nDefEff));
          if (this.nHp === 0) this.nFaintByCharged = false;
          if (a.fast.selfBuffs || a.fast.opponentBuffs) this.applyPlayerBuffs(a.fast);
        }
      }
    }
    if (this.nFastStart >= 0) {
      const age = turn - this.nFastStart;
      if (age >= this.npc.fast.turns - 1 || (prev && age > 0)) {
        this.nFastStart = -1;
        if (this.hp[this.active]! > 0 && !(this.nHp < 1 && this.nFaintByCharged)) {
          this.nEnergy = Math.min(r.energyCap, this.nEnergy + this.npc.fast.gain);
          const h = Math.max(0, this.hp[this.active]! - this.hit(this.nTerms[this.active]![0]!, this.nAtkEff, this.pDefEff));
          this.hp[this.active] = h;
          if (h === 0) this.pFaintByCharged = false;
        }
      }
    }

    if (chargedFired) {
      this.pCd = 1;
      this.nCd = 1;
    } else {
      this.seconds += r.turnSeconds;
    }
    this.prevCharged = pCharged >= 0 || nCharged;

    // Faints. Replacements arrive after the turn; nothing in flight crosses a faint. The faint
    // switch time counts once per turn, and only when a replacement follows.
    const npcDown = this.nHp <= 0;
    const playerDown = this.hp[this.active]! <= 0;
    if (npcDown || playerDown) {
      if (npcDown ? this.slotsAfter > 0 : this.aliveCount() > 0) this.seconds += r.faintSeconds;
      this.events++;
      if (playerDown) this.playerFaints++;
      if (npcDown) {
        this.done = true;
        return false;
      }
      if (this.aliveCount() === 0) {
        this.lost = true;
        return false;
      }
      this.pFastStart = -1;
      this.nFastStart = -1;
      this.pCd = 0;
      this.nCd = 0;
      const until = turn + r.pauseAfterReplacement;
      this.pauseThrough = r.replacementOverrides ? until : Math.max(this.pauseThrough, until);
      this.bringIn(policy.replacement(this), false);
    }
    if (turn >= r.maxTurns) {
      this.timedOut = true;
      this.lost = true;
      return false;
    }
    return true;
  }

  private pFaintByCharged = false;
  private nFaintByCharged = false;

  private playerChargedResolve(index: number, turn: number): boolean {
    const a = this.team[this.active]!;
    const move = a.charged[index]!;
    if (this.energy[this.active]! < move.energy) return false;
    if (this.hp[this.active]! <= 0 && this.pFaintByCharged && !this.rules.cmpLoserStillFires) return false;
    let damage: number;
    if (this.npcShields > 0) {
      this.npcShields--;
      damage = this.dmg.shieldedDamage;
    } else {
      damage = this.hit(this.pTerms[this.active]![index + 1]!, this.pAtkEff, this.nDefEff);
    }
    this.energy[this.active] = this.energy[this.active]! - move.energy;
    this.nHp = Math.max(0, this.nHp - damage);
    if (this.nHp === 0) this.nFaintByCharged = true;
    if (move.selfBuffs || move.opponentBuffs) this.applyPlayerBuffs(move);
    this.playerCharged++;
    this.seconds += this.rules.playerChargedSeconds;
    this.chargedPause(turn);
    return true;
  }

  private npcChargedResolve(turn: number, policy: PlayerPolicy): boolean {
    const move = this.npcCharged;
    if (this.nEnergy < move.energy) return false;
    if (this.nHp <= 0 && this.nFaintByCharged && !this.rules.cmpLoserStillFires) return false;
    let damage = this.hit(this.nTerms[this.active]![1]!, this.nAtkEff, this.pDefEff);
    if (this.shields > 0 && this.hp[this.active]! > 0 && policy.shield(this, damage)) {
      this.shields--;
      damage = this.dmg.shieldedDamage;
    }
    this.nEnergy -= move.energy;
    const h = Math.max(0, this.hp[this.active]! - damage);
    this.hp[this.active] = h;
    if (h === 0) this.pFaintByCharged = true;
    if (move.selfBuffs || move.opponentBuffs) this.applyNpcBuffs(move);
    this.npcChargedCount++;
    this.npcRevealed = true;
    this.seconds += this.rules.npcChargedSeconds;
    this.chargedPause(turn);
    return true;
  }

  private chargedPause(turn: number): void {
    const r = this.rules;
    const until = turn + (r.pauseAddsToLock ? 1 : 0) + r.pauseAfterCharged;
    if (until > this.pauseThrough) this.pauseThrough = until;
    if (!r.fastInFlightLands) this.nFastStart = -1;
    this.events++;
  }

  private applyPlayerBuffs(move: BattleMove): void {
    const d = this.dmg;
    if (move.selfBuffs) {
      this.pAtk = d.clampStage(this.pAtk + move.selfBuffs[0]);
      this.pDef = d.clampStage(this.pDef + move.selfBuffs[1]);
      this.refreshPlayerStats();
    }
    if (move.opponentBuffs) {
      this.nAtk = d.clampStage(this.nAtk + move.opponentBuffs[0]);
      this.nDef = d.clampStage(this.nDef + move.opponentBuffs[1]);
      this.refreshNpcStats();
    }
  }

  private applyNpcBuffs(move: BattleMove): void {
    const d = this.dmg;
    if (move.selfBuffs) {
      this.nAtk = d.clampStage(this.nAtk + move.selfBuffs[0]);
      this.nDef = d.clampStage(this.nDef + move.selfBuffs[1]);
      this.refreshNpcStats();
    }
    if (move.opponentBuffs) {
      this.pAtk = d.clampStage(this.pAtk + move.opponentBuffs[0]);
      this.pDef = d.clampStage(this.pDef + move.opponentBuffs[1]);
      this.refreshPlayerStats();
    }
  }

  /** Puts team member `i` in; stat stages reset. */
  bringIn(i: number, manual: boolean): void {
    if (this.hp[i]! <= 0) throw new Error(`Can't bring in fainted attacker ${i}`);
    this.active = i;
    this.pAtk = 0;
    this.pDef = 0;
    this.pFaintByCharged = false;
    this.refreshPlayerStats();
    if (!manual) this.events++;
  }

  private swapTo(i: number): void {
    if (!this.canSwap() || i === this.active) throw new Error(`Swap to ${i} not allowed on turn ${this.turn}`);
    const r = this.rules;
    this.bringIn(i, true);
    this.swapReady = this.turn + r.swapTurns;
    this.pauseThrough = Math.max(this.pauseThrough, this.turn + r.pauseAfterSwap);
    if (!r.fastInFlightLands) this.nFastStart = -1;
    this.seconds += r.swapSeconds;
    // The swap takes this turn; the new Pokémon acts next turn.
    this.pCd = 1;
    this.events++;
  }

  /** Runs to the end of the segment (or `maxTurns` more turns). */
  run(policy: PlayerPolicy, maxTurns = Number.POSITIVE_INFINITY): void {
    const stop = this.turn + maxTurns;
    while (this.turn < stop && this.step(policy));
  }

  teamState(): TeamState {
    return {
      active: this.active,
      hp: [...this.hp],
      energy: [...this.energy],
      atkStage: this.pAtk,
      defStage: this.pDef,
      shields: this.shields,
      npcShields: this.npcShields,
      swapWait: Math.max(0, this.swapReady - this.turn),
      inputLocked: this.prevCharged && this.rules.noInputAfterCharged,
    };
  }
}
