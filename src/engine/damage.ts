import type { Gamemaster } from '../data/gamemaster.ts';
import type { MechanicsProfile } from '../data/mechanics.ts';
import type { BattleMove } from './moves.ts';
import type { Combatant } from './stats.ts';
import { effectiveness } from './type-chart.ts';

/**
 * Damage per hit, ported from pvpoke DamageCalculator.damage (MIT), keeping its left-to-right
 * operation order and its float32-valued constants (taken from the mechanics profile):
 * https://github.com/pvpoke/pvpoke/blob/e19c05632673bfa9b5f4ea6e4516fb76e1c5297e/src/js/battle/DamageCalculator.js#L68
 *
 *   floor(power · STAB · (atk / def) · effectiveness · 0.5 · bonus) + 1
 *
 * where atk and def are pvpoke's getEffectiveStat: stat · (stageMultiplier · shadowMultiplier)
 * (Pokemon.js L2091-L2110). The charge and mega multipliers are 1 here, so they're omitted.
 */
export class DamageModel {
  readonly bonus: number;
  readonly stab: number;
  readonly shadowAtk: number;
  readonly shadowDef: number;
  readonly shieldedDamage: number;
  readonly buffDivisor: number;
  readonly maxStages: number;
  private readonly effCache = new Map<string, number>();
  readonly profile: MechanicsProfile;

  constructor(profile: MechanicsProfile, gmSettings: Gamemaster['settings'] | undefined) {
    this.profile = profile;
    this.bonus = profile.damage.trainerBattleBonus;
    this.stab = profile.damage.stab;
    this.shadowAtk = profile.shadow.attack;
    this.shadowDef = profile.shadow.defense;
    this.shieldedDamage = profile.damage.shieldedDamage;
    const settings = (gmSettings ?? {}) as { buffDivisor?: number; maxBuffStages?: number };
    this.buffDivisor = settings.buffDivisor ?? 4;
    this.maxStages = settings.maxBuffStages ?? 4;
  }

  effectiveness(moveType: string, types: readonly string[]): number {
    const key = `${moveType}|${types[0]}|${types[1] ?? 'none'}`;
    let value = this.effCache.get(key);
    if (value === undefined) {
      value = effectiveness(moveType, types, this.profile);
      this.effCache.set(key, value);
    }
    return value;
  }

  stageMultiplier(stage: number): number {
    const d = this.buffDivisor;
    return stage > 0 ? (d + stage) / d : d / (d - stage);
  }

  clampStage(stage: number): number {
    return Math.max(-this.maxStages, Math.min(this.maxStages, stage));
  }

  /** Raw damage before floor/+1, for breakpoint diagnostics. */
  raw(move: BattleMove, attacker: Combatant, defender: Combatant, atkStage = 0, defStage = 0): number {
    let am = this.stageMultiplier(atkStage);
    if (attacker.shadow) am *= this.shadowAtk;
    let dm = this.stageMultiplier(defStage);
    if (defender.shadow) dm *= this.shadowDef;
    const attack = attacker.atk * am;
    const defense = defender.def * dm;
    const stab = move.type === attacker.types[0] || move.type === attacker.types[1] ? this.stab : 1;
    const eff = this.effectiveness(move.type, defender.types);
    return move.power * stab * (attack / defense) * eff * 0.5 * this.bonus;
  }

  damage(move: BattleMove, attacker: Combatant, defender: Combatant, atkStage = 0, defStage = 0): number {
    return Math.floor(this.raw(move, attacker, defender, atkStage, defStage)) + 1;
  }
}
