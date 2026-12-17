import type { RocketKind } from '../data/lineups.ts';
import type { TeamOutcome } from '../engine/team.ts';

/**
 * The risk-adjusted objective that ranks teams (docs/decisions.md, "Objective"): expected time to
 * win, pulled toward the slowest lineup, plus the expected share of the attacking party that
 * faints. Normalize time against one minute so the weights combine comparable quantities.
 */
export interface RiskParams {
  /** Weight on (worst − typical) seconds. */
  worstWeight: number;
  /** Multiplier for the survival share of either objective. */
  survivalMultiplier: number;
}

export const DEFAULT_RISK: RiskParams = { worstWeight: 0.25, survivalMultiplier: 1 };

export function scaleRisk(risk: RiskParams, tolerance: number): RiskParams {
  return {
    worstWeight: risk.worstWeight * tolerance,
    survivalMultiplier: risk.survivalMultiplier * tolerance,
  };
}

/** How stage 1 scores a 1v1 (attacker from full HP and no energy): seconds plus risk. */
export const DUEL_WEIGHTS = { faintSeconds: 20, hpLostSeconds: 12 };

export function duelCost(d: { seconds: number; faintChance: number; hpLeft: number }): number {
  return d.seconds + DUEL_WEIGHTS.faintSeconds * d.faintChance + DUEL_WEIGHTS.hpLostSeconds * (1 - d.hpLeft);
}

export function teamScore(
  o: Pick<TeamOutcome, 'typicalSeconds' | 'worstSeconds' | 'expectedFaints'>,
  risk: RiskParams,
  kind: RocketKind,
): number {
  const grunt = kind === 'grunt';
  const speed = grunt ? 0.9 : 0.2;
  const survival = (grunt ? 0.1 : 0.8) * risk.survivalMultiplier;
  const seconds = o.typicalSeconds + risk.worstWeight * (o.worstSeconds - o.typicalSeconds);
  const faintShare = o.expectedFaints / (grunt ? 2 : 3);
  return speed * seconds + survival * 60 * faintShare;
}
