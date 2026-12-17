import type { Rocket } from '../data/lineups.ts';
import type { Attacker, Matchup, TeamResult } from '../data/results.ts';
import type { BattleMove } from '../engine/moves.ts';
import { battlePolicy } from '../engine/policy.ts';
import type { Combatant } from '../engine/stats.ts';
import { evaluateTeam, TeamEvaluator, type DefenderSpec, type EngineContext, type RocketSpec, type TeamOutcome } from '../engine/team.ts';
import { effectivenessSteps } from '../engine/type-chart.ts';
import type { Candidate } from './candidates.ts';
import { duelCost } from './objective.ts';
import type { Optimizer } from './search.ts';

/** Above this faint chance a Pokémon is a risky solo counter. */
const SOLO_FAINT_THRESHOLD = 0.5;
/** Untyped lineups have a main type when this share of their defender options carry it. */
const MAIN_TYPE_SHARE = 0.6;

const round = (x: number, digits: number) => Number(x.toFixed(digits));

export function attackerOf(c: Candidate): Attacker {
  const s = c.spec;
  return {
    speciesId: s.speciesId,
    variant: s.variant,
    level: s.level,
    ivs: { ...s.ivs },
    fastMove: s.fastMove,
    chargedMoves: [...s.chargedMoves],
    ...(s.inventoryId ? { inventoryId: s.inventoryId } : {}),
  };
}

/** The lineup's specialty type, or for untyped Rockets a type most of its defenders share. */
export function mainType(rocket: Rocket, spec: RocketSpec): string | null {
  if (rocket.type) return rocket.type;
  const options = spec.slots.flat();
  const counts = new Map<string, number>();
  for (const { def } of options) for (const t of def.types) if (t !== 'none') counts.set(t, (counts.get(t) ?? 0) + 1);
  for (const [t, n] of counts) if (n >= MAIN_TYPE_SHARE * options.length) return t;
  return null;
}

/**
 * Super effective: more weaknesses than resistances. Counted in type-chart steps, because the
 * float32 multipliers make a neutral double type (1.6 × 0.625) come out a hair above 1.
 */
function superEffective(move: Pick<BattleMove, 'type'>, types: readonly string[]): boolean {
  return effectivenessSteps(move.type, types) > 0;
}

/**
 * Who on the team answers each defender, with which move type, and whether the defender threatens
 * them. Display only: the battle simulations don't use it.
 */
export function matchups(opt: Optimizer, rocket: Rocket, spec: RocketSpec, members: readonly Candidate[]): Matchup[][] {
  const answer = (def: DefenderSpec): Omit<Matchup, 'speciesId' | 'trap'> => {
    const duels = members.map((m) => opt.duel(m, def));
    const risky = (index: number) => duels[index]!.faintChance > SOLO_FAINT_THRESHOLD;
    let best = 0;
    duels.forEach((d, i) => {
      const safer = Number(risky(best)) - Number(risky(i));
      if (safer > 0 || (safer === 0 && duelCost(d) < duelCost(duels[best]!))) best = i;
    });
    const enemyMoves = [...def.fast, ...def.charged];
    if (risky(best)) {
      const threat = members.some((m) => enemyMoves.some((mv) => superEffective(mv, m.combatant.types)));
      return {
        attacker: null,
        attackType: null,
        via: null,
        threat,
        soloRisk: { attacker: best, faintChance: round(duels[best]!.faintChance, 3) },
      };
    }
    const a = members[best]!.combatant;
    let attackType: string | null = null;
    let via: Matchup['via'] = null;
    if (superEffective(a.fast, def.types)) {
      attackType = a.fast.type;
      via = 'fast';
    } else {
      let bestSteps = 0;
      for (const m of a.charged) {
        const steps = effectivenessSteps(m.type, def.types);
        if (steps > bestSteps) {
          bestSteps = steps;
          attackType = m.type;
          via = 'charged';
        }
      }
    }
    const threat = enemyMoves.some((mv) => superEffective(mv, a.types));
    return { attacker: best, attackType, via, threat };
  };

  const slots = spec.slots.map((slot) => slot.map(({ def }) => ({ def, ...answer(def) })));

  // Traps: defenders of the lineup's main type that the team's main attack types (those used
  // against at least two main-type defenders, else the most used one) don't hit super effectively.
  const main = mainType(rocket, spec);
  const used = new Map<string, number>();
  if (main) {
    for (const slot of slots) {
      for (const m of slot) {
        if (m.def.types.includes(main) && m.attackType) used.set(m.attackType, (used.get(m.attackType) ?? 0) + 1);
      }
    }
  }
  let teamTypes = [...used].filter(([, n]) => n >= 2).map(([t]) => t);
  if (!teamTypes.length && used.size) teamTypes = [[...used].sort((a, b) => b[1] - a[1])[0]![0]];

  return slots.map((slot) =>
    slot.map(({ def, ...matchup }) => ({
      speciesId: def.speciesId,
      ...matchup,
      trap:
        main !== null &&
        def.types.includes(main) &&
        teamTypes.length > 0 &&
        !teamTypes.some((t) => superEffective({ type: t }, def.types)),
    })),
  );
}

function teamAttackOrder(ctx: EngineContext, spec: RocketSpec, party: readonly Combatant[], shieldBait?: number): number[] | undefined {
  const shieldLead = shieldBait === undefined ? undefined : { index: 0, bait: shieldBait };
  const evaluator = new TeamEvaluator(ctx, party, battlePolicy(ctx.policy, spec.kind === 'grunt', shieldLead), true);
  const order = evaluateTeam(evaluator, spec, 0).attackOrder;
  return order?.some((member, index) => member !== index) ? order : undefined;
}

export function teamResult(
  opt: Optimizer,
  rocket: Rocket,
  spec: RocketSpec,
  members: readonly Candidate[],
  outcome: TeamOutcome,
  shieldBait?: number,
): TeamResult {
  const attackOrder = teamAttackOrder(opt.ctx, spec, members.map((member) => member.combatant), shieldBait);
  return {
    attackers: members.map(attackerOf),
    ...(attackOrder ? { attackOrder } : {}),
    ...(shieldBait === undefined ? {} : { shieldBaitMove: members[0]!.combatant.charged[shieldBait]!.id }),
    typicalSeconds: round(outcome.typicalSeconds, 1),
    worstSeconds: round(outcome.worstSeconds, 1),
    faintChance: round(outcome.faintChance, 3),
    buddyChance: round(outcome.buddyChance, 3),
    matchups: matchups(opt, rocket, spec, members),
  };
}
