import type { TeamOutcome } from '../engine/team.ts';

/**
 * The risk-adjusted objective that ranks teams (docs/decisions.md, "Objective"): expected time to
 * win, pulled toward the worst lineup, plus penalties for the chance an attacker faints and the
 * chance the buddy has to fight (grunts) or the battle is lost (leaders, Giovanni).
 * These are preferences, not game mechanics; `pnpm analyze --risk` scales the penalties.
 */
export interface RiskParams {
  /** Weight on (worst − typical) seconds. */
  worstWeight: number;
  /** Seconds charged per unit chance that any attacker faints. */
  faintSeconds: number;
  /** Seconds charged per unit chance that every attacker faints. */
  buddySeconds: number;
}

export const DEFAULT_RISK: RiskParams = { worstWeight: 0.25, faintSeconds: 15, buddySeconds: 60 };

export function scaleRisk(risk: RiskParams, tolerance: number): RiskParams {
  // tolerance 1 = default; 0 = only typical time counts; 2 = twice as risk-averse.
  return {
    worstWeight: risk.worstWeight * tolerance,
    faintSeconds: risk.faintSeconds * tolerance,
    buddySeconds: risk.buddySeconds * tolerance,
  };
}

/** How stage 1 scores a 1v1 (attacker from full HP and no energy): seconds plus risk. */
export const DUEL_WEIGHTS = { faintSeconds: 20, hpLostSeconds: 12 };

export function duelCost(d: { seconds: number; faintChance: number; hpLeft: number }): number {
  return d.seconds + DUEL_WEIGHTS.faintSeconds * d.faintChance + DUEL_WEIGHTS.hpLostSeconds * (1 - d.hpLeft);
}

export function teamScore(o: Pick<TeamOutcome, 'typicalSeconds' | 'worstSeconds' | 'faintChance' | 'buddyChance'>, risk: RiskParams): number {
  return (
    o.typicalSeconds +
    risk.worstWeight * (o.worstSeconds - o.typicalSeconds) +
    risk.faintSeconds * o.faintChance +
    risk.buddySeconds * o.buddyChance
  );
}
