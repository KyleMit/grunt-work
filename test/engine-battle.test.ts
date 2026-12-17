import { describe, expect, it } from 'vitest';
import { loadGamemaster } from '../src/data/gamemaster.ts';
import { loadLineups } from '../src/data/lineups.ts';
import { loadMechanics } from '../src/data/mechanics.ts';
import { Battle, FAST, NEVER_CHARGED, SWAP, type PlayerPolicy } from '../src/engine/battle.ts';
import { battlePolicy, shieldBaitIndex } from '../src/engine/policy.ts';
import {
  buildAttacker,
  buildDefender,
  buildRocket,
  createContext,
  defenderCombatant,
  evaluateTeam,
  TeamEvaluator,
  type AttackerSpec,
} from '../src/engine/team.ts';

const profile = loadMechanics();
const ctx = createContext({ profile, gamemaster: loadGamemaster(), trainerLevel: 80 });
const max = { atk: 15, def: 15, hp: 15 };
const machamp: AttackerSpec = { speciesId: 'machamp', variant: 'shadow', level: 50, ivs: max, fastMove: 'COUNTER', chargedMoves: ['CROSS_CHOP', 'ROCK_SLIDE'] };
const rampardos: AttackerSpec = { speciesId: 'rampardos', variant: 'shadow', level: 50, ivs: max, fastMove: 'SMACK_DOWN', chargedMoves: ['ROCK_SLIDE', 'FLAMETHROWER'] };

/** A scripted policy: `plan(turn)` returns the action; never shields unless told to. */
const scripted = (plan: (b: Battle) => number, shield = false): PlayerPolicy => ({
  decide: plan,
  replacement: (b) => b.hp.findIndex((h) => h > 0),
  shield: () => shield,
});

function setup(opts: {
  team?: AttackerSpec[];
  defender?: string;
  kind?: 'grunt' | 'leader' | 'boss';
  fast?: string;
  charged?: string | null;
  energy?: number[];
  npcEnergy?: number;
  paused?: number;
}) {
  const team = (opts.team ?? [machamp]).map((a) => buildAttacker(ctx, a));
  const kind = opts.kind ?? 'grunt';
  const d = buildDefender(ctx, opts.defender ?? 'ursaring', kind);
  const fast = opts.fast ? ctx.moves.get(opts.fast) : d.fast[0]!;
  const charged = opts.charged === null ? NEVER_CHARGED : opts.charged ? ctx.moves.get(opts.charged) : d.charged[0]!;
  const ev = new TeamEvaluator(ctx, team);
  const state = { ...ev.initialState(0, kind), energy: opts.energy ?? team.map(() => 0) };
  const b = Battle.start(ctx.rules, ctx.dmg, team, defenderCombatant(ctx, d, fast, charged), charged, state, {
    slotsAfter: 0,
    npcPausedTurns: opts.paused ?? 0,
  });
  b.nEnergy = opts.npcEnergy ?? 0;
  return b;
}

/** Turns on which the NPC started a new action (fast move or charged move). */
function npcInputTurns(b: Battle, policy: PlayerPolicy, turns: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < turns && !b.done && !b.lost; i++) {
    const before = { fast: b.nFastStart, charged: b.npcChargedCount };
    b.step(policy);
    if (b.nFastStart === b.turn || b.npcChargedCount > before.charged) out.push(b.turn);
  }
  return out;
}

describe('Rocket pauses', () => {
  it('after your charged move on turn t, the NPC is idle through t + 1 + 7', () => {
    const b = setup({ energy: [35], charged: null });
    const inputs = npcInputTurns(b, scripted((x) => (x.turn === 1 ? 0 : FAST)), 14);
    // Both act on turn 1; Cross Chop resolves on turn 1, so turn 2 is the no-input turn and the
    // 7-turn pause covers turns 3–9. The NPC's next input is turn 10.
    expect(inputs[0]).toBe(1);
    expect(inputs[1]).toBe(1 + 1 + profile.npc.pauseTurns.afterChargedMove + 1);
  });

  it('a defender that arrives after a faint waits 7 turns', () => {
    const b = setup({ charged: null, paused: profile.npc.pauseTurns.afterReplacement });
    const inputs = npcInputTurns(b, scripted(() => FAST), 10);
    expect(inputs[0]).toBe(profile.npc.pauseTurns.afterReplacement + 1);
  });

  it('your manual swap pauses the NPC for 9 turns and starts the 45 s cooldown', () => {
    const b = setup({ team: [machamp, rampardos], charged: null });
    const policy = scripted((x) => (x.turn === 3 && x.canSwap() ? SWAP + 1 : FAST));
    const inputs = npcInputTurns(b, policy, 16);
    expect(b.active).toBe(1);
    expect(inputs.filter((t) => t > 3)[0]).toBe(3 + profile.npc.pauseTurns.afterPlayerSwap + 1);
    expect(b.canSwap()).toBe(false);
    expect(b.swapReady - 3).toBe(profile.player.swapCooldownSeconds / profile.turnSeconds);
  });
});

describe('charged moves', () => {
  it('the Rocket wins charged-move ties, and your move still fires if it knocks you out', () => {
    // Ursaring's Hyper Beam knocks a low-HP Machamp out; Cross Chop still lands.
    const b = setup({ energy: [35], charged: 'HYPER_BEAM', npcEnergy: 100 });
    b.hp[0] = 1;
    b.step(scripted(() => 0));
    expect(b.hp[0]).toBe(0);
    expect(b.npcChargedCount).toBe(1);
    expect(b.playerCharged).toBe(1);
    expect(b.nHp).toBe(b.npc.hp - b.playerDamage(1));
  });

  it('leaders shield your first two charged moves for 1 damage; the third lands', () => {
    const b = setup({ defender: 'snorlax', kind: 'leader', energy: [100], charged: null });
    expect(b.npcShields).toBe(profile.npc.shields.leader);
    const fullDamage = b.playerDamage(1);
    const chargedHits: number[] = [];
    const policy = scripted((x) => (x.energy[0]! >= 35 ? 0 : FAST));
    while (b.playerCharged < 3) {
      const before = { hp: b.nHp, fired: b.playerCharged, fastLands: b.pFastStart >= 0 || b.nFastStart >= 0 };
      b.step(policy);
      if (b.playerCharged > before.fired && !before.fastLands) chargedHits.push(before.hp - b.nHp);
    }
    expect(chargedHits).toEqual([1, 1, fullDamage]);
    expect(b.npcShields).toBe(0);
  });

  it('grunts never shield', () => {
    expect(setup({ kind: 'grunt' }).npcShields).toBe(0);
  });

  it('energy caps at 100', () => {
    const b = setup({ energy: [98], charged: null });
    b.run(scripted(() => FAST), 4);
    expect(b.energy[0]).toBe(profile.turnRules.energyCap);
  });
});

describe('profile switches', () => {
  it('without the post-charge no-input turn, both sides act on the turn after a charged move', () => {
    const b = setup({ energy: [35], charged: null, fast: 'LICK' });
    b.rules = { ...b.rules, noInputAfterCharged: false };
    const decided: number[] = [];
    const policy = scripted((x) => (decided.push(x.turn), x.turn === 1 ? 0 : FAST));
    b.step(policy);
    b.step(policy);
    expect(decided).toEqual([1, 2]);
    expect(b.teamState().inputLocked).toBe(false);
  });

  it('an NPC fast move in flight when a pause starts lands only if the profile says so', () => {
    // Mud Slap (3 turns) starts on turn 1 and is still in flight when Cross Chop resolves.
    const hpAfter = (lands: boolean) => {
      const b = setup({ energy: [35], charged: null, fast: 'MUD_SLAP' });
      b.rules = { ...b.rules, fastInFlightLands: lands };
      b.run(scripted((x) => (x.turn === 1 ? 0 : FAST)), 4);
      return { lost: b.team[0]!.hp - b.hp[0]!, hit: b.npcDamage(0) };
    };
    const landed = hpAfter(true);
    expect(landed.lost).toBe(landed.hit);
    expect(hpAfter(false).lost).toBe(0);
  });
});

describe('carrying over between defenders', () => {
  it('a knockout by a charged move locks the first turn against the next defender', () => {
    const b = setup({ energy: [35], charged: null });
    b.nHp = 1;
    b.step(scripted(() => 0));
    expect(b.done).toBe(true);
    const state = b.teamState();
    expect(state.inputLocked).toBe(true);

    const team = [buildAttacker(ctx, machamp)];
    const d = buildDefender(ctx, 'ursaring', 'grunt');
    const next = Battle.start(ctx.rules, ctx.dmg, team, defenderCombatant(ctx, d, d.fast[0]!, NEVER_CHARGED), NEVER_CHARGED, state, {
      slotsAfter: 0,
      npcPausedTurns: 0,
    });
    const decided: number[] = [];
    next.run(scripted((x) => (decided.push(x.turn), FAST)), 3);
    expect(decided[0]).toBe(2);
  });

  it('the risk policy decides for the current turn: it fires before an NPC fast move in flight lands', () => {
    // Mud Slap started on turn 1 lands at the end of turn 3 and would knock Machamp out; a
    // Counter started on turn 3 lands on turn 4, too late. Cross Chop on turn 3 wins first.
    const b = setup({ energy: [35], charged: null, fast: 'MUD_SLAP' });
    b.nHp = 2 * b.playerDamage(0);
    b.hp[0] = b.npcDamage(0);
    const fast = scripted(() => FAST);
    b.step(fast);
    b.step(fast);
    b.step(ctx.policy);
    expect(b.done).toBe(true);
    expect(b.playerFaints).toBe(0);
    expect(b.playerCharged).toBe(1);
  });
});

describe('opening and finishing policies', () => {
  it('uses a finishing charge in a close grunt race and accounts for its animation', () => {
    const b = setup({ energy: [35], charged: null });
    const fast = scripted(() => FAST);
    const policy = battlePolicy(fast, true);
    b.nHp = 2 * b.playerDamage(0);
    expect(policy.decide(b)).toBe(FAST);
    b.hp[0] = b.npcDamage(0);
    b.step(policy);
    expect(b.done).toBe(true);
    expect(b.seconds).toBe(profile.wallClock.playerChargedMoveSeconds);
  });

  it('keeps the shield-breaking lead in against Pancham and uses its guaranteed Attack boost', () => {
    const annihilape: AttackerSpec = {
      speciesId: 'annihilape',
      variant: 'normal',
      level: 50,
      ivs: { atk: 14, def: 14, hp: 12 },
      fastMove: 'COUNTER',
      chargedMoves: ['NIGHT_SLASH', 'RAGE_FIST'],
    };
    const b = setup({ team: [annihilape, machamp], kind: 'leader', defender: 'pancham', fast: 'LOW_KICK' });
    const base = scripted((battle) => battle.npcShields > 0 ? SWAP + 1 : FAST, true);
    const bait = shieldBaitIndex(b.team[0]!.charged);
    b.run(battlePolicy(base, false, { index: 0, bait }));
    expect(b.team[0]!.charged[bait]!.id).toBe('RAGE_FIST');
    expect(b.npcShields).toBe(0);
    expect(b.active).toBe(0);
    expect(b.playerFaints).toBe(0);
    expect(b.canSwap()).toBe(true);
  });
});

describe('wall-clock time', () => {
  it('counts the faint switch time only when a replacement follows', () => {
    const seconds = (slotsAfter: number) => {
      const b = setup({ energy: [35], charged: null });
      b.slotsAfter = slotsAfter;
      b.nHp = 1;
      b.step(scripted(() => 0));
      return b.seconds;
    };
    expect(seconds(0)).toBe(profile.wallClock.playerChargedMoveSeconds);
    expect(seconds(1)).toBe(profile.wallClock.playerChargedMoveSeconds + profile.wallClock.faintSwitchSeconds);
  });

  it('is turns × 0.5 s plus 10 s per player charged move, 7 s per NPC charged move and 1 s per faint a replacement follows', () => {
    const b = setup({ team: [machamp, rampardos], defender: 'kangaskhan', charged: 'CRUNCH' });
    const policy = ctx.policy;
    let chargedTurns = 0;
    let swaps = 0;
    while (!b.done && !b.lost) {
      const before = { p: b.playerCharged, n: b.npcChargedCount, swap: b.swapReady };
      b.step(policy);
      if (b.playerCharged > before.p || b.npcChargedCount > before.n) chargedTurns++;
      if (b.swapReady !== before.swap) swaps++;
    }
    const w = profile.wallClock;
    const expected =
      (b.turn - chargedTurns) * profile.turnSeconds +
      b.playerCharged * w.playerChargedMoveSeconds +
      b.npcChargedCount * w.npcChargedMoveSeconds +
      // Every player faint here is followed by a replacement; the defender's only if more come.
      (b.playerFaints + (b.slotsAfter > 0 ? 1 : 0)) * w.faintSwitchSeconds +
      swaps * (w.playerSwapSeconds ?? 0);
    expect(b.seconds).toBeCloseTo(expected, 9);
  });
});

describe('segments and team evaluation', () => {
  const team = [buildAttacker(ctx, machamp), buildAttacker(ctx, rampardos)];

  it('a charged move the NPC never had the energy for gives the same result as no charged move', () => {
    const ev = new TeamEvaluator(ctx, team);
    const start = ev.initialState(0, 'grunt');
    for (const id of ['ursaring', 'kangaskhan', 'swellow', 'hoothoot']) {
      const d = buildDefender(ctx, id, 'grunt');
      for (const f of d.fast) {
        const blind = ev.segment(start, d, f, NEVER_CHARGED, 2, true);
        for (const c of d.charged) {
          const real = new TeamEvaluator(ctx, team).segment(start, d, f, c, 2, true);
          if (c.energy > blind.maxNpcEnergy) expect(real, `${id} ${f.id} ${c.id}`).toEqual(blind);
        }
      }
    }
  });

  it('covers every lineup with weights summing to 1 and probabilities in range', () => {
    const rocket = buildRocket(ctx, loadLineups().rockets.find((r) => r.id === 'normal-type-male-grunt')!);
    const out = evaluateTeam(new TeamEvaluator(ctx, team), rocket, 0);
    expect(out.lineups).toHaveLength(27);
    expect(out.lineups.reduce((s, l) => s + l.weight, 0)).toBeCloseTo(1, 12);
    for (const l of out.lineups) {
      expect(l.faintChance).toBeGreaterThanOrEqual(0);
      expect(l.faintChance).toBeLessThanOrEqual(1 + 1e-12);
      expect(l.buddyChance).toBeLessThanOrEqual(l.faintChance + 1e-12);
    }
    expect(out.worstSeconds).toBeGreaterThanOrEqual(out.typicalSeconds);
    // Deterministic.
    expect(evaluateTeam(new TeamEvaluator(ctx, team), rocket, 0)).toEqual(out);
  });
});
