import { describe, expect, it } from 'vitest';
import { loadGamemaster } from '../src/data/gamemaster.ts';
import { loadMechanics, rocketCpm } from '../src/data/mechanics.ts';
import { Battle, FAST, NEVER_CHARGED, type PlayerPolicy } from '../src/engine/battle.ts';
import type { MoveOverrides } from '../src/engine/moves.ts';
import { buildAttacker, buildDefender, createContext, defenderCombatant, TeamEvaluator } from '../src/engine/team.ts';

/**
 * Recorded Rocket battles, from hestonhamilton/pokemon_go_analyzer's acceptance fixtures
 * (docs/simulator-verification.md, tests/fixtures/sim/battles.json) at commit f10076f:
 * https://github.com/hestonhamilton/pokemon_go_analyzer/blob/f10076f45e63596490550cca1dd480cb59709290/tests/fixtures/sim/battles.json
 *
 * Each battle is checked with the move stats in force on its date (passed as overrides, never by
 * editing the gamemaster) and the rCPM table of its era. Recorded or measured values must
 * reproduce exactly; numbers the source author calculated are weak cross-checks. Values our
 * model can't reproduce are skipped with the reason, never fitted.
 */

const gm = loadGamemaster();
const profile = loadMechanics();

/** Venonic's March 2023 rCPM table (pre-Oct-2025 regime), not float32: reddit.com/r/TheSilphRoad/comments/122pfk8/ */
const OLD_RCPM: Record<number, number> = { 41: 1.27002, 50: 1.31502 };

/** Move stats on each battle date (HH tests/fixtures/sim/move_history.json, from dated pvpoke commits). */
const MOVES_2022_12: MoveOverrides = {
  BULLET_PUNCH: { power: 6, gain: 7, turns: 2 },
  BITE: { power: 4, gain: 2, turns: 1 },
  TACKLE: { power: 3, gain: 3, turns: 1 },
  CHARGE_BEAM: { power: 5, gain: 11, turns: 3 },
};
const MOVES_2023_01: MoveOverrides = { SMACK_DOWN: { power: 12, gain: 8, turns: 3 } };
const MOVES_2023_02: MoveOverrides = { RAZOR_LEAF: { power: 10, gain: 4, turns: 2 } };
const MOVES_2023_11: MoveOverrides = { BULLET_PUNCH: { power: 6, gain: 7, turns: 2 }, BITE: { power: 4, gain: 2, turns: 1 } };

function era(opts: { trainerLevel: number; old: boolean; moves?: MoveOverrides }) {
  return createContext({
    profile,
    gamemaster: gm,
    trainerLevel: opts.trainerLevel,
    rcpm: opts.old ? OLD_RCPM[opts.trainerLevel] : rocketCpm(profile, opts.trainerLevel),
    moveOverrides: opts.moves,
  });
}

type Ctx = ReturnType<typeof era>;
const ivs = (atk: number, def = 15, hp = 15) => ({ atk, def, hp });

function duel(ctx: Ctx, attacker: Parameters<typeof buildAttacker>[1], defenderId: string, kind: 'grunt' | 'leader' = 'grunt') {
  const a = buildAttacker(ctx, attacker);
  const d = buildDefender(ctx, defenderId, kind);
  const start = new TeamEvaluator(ctx, [a]).initialState(0, kind);
  const battle = (fast = d.fast[0]!, stages: [number, number] = [0, 0]) => {
    const b = Battle.start(ctx.rules, ctx.dmg, [a], defenderCombatant(ctx, d, fast, NEVER_CHARGED), NEVER_CHARGED, { ...start, atkStage: stages[0] }, { slotsAfter: 0, npcPausedTurns: 0 });
    return b;
  };
  return {
    attacker: a,
    defender: d,
    /** Damage per hit the attacker deals with move slot (0 fast, 1+ charged) at an attack stage. */
    dealt: (slot = 0, atkStage = 0) => battle(undefined, [atkStage, 0]).playerDamage(slot),
    /** Damage per hit taken from a named Rocket fast move. */
    taken: (moveId: string) => battle(ctx.moves.get(moveId)).npcDamage(0),
    hitsToKo: () => Math.ceil(d.stats.hp / battle().playerDamage(0)),
    battle,
  };
}

describe('F1: Shadow Metagross vs a Fairy grunt (AurumKodEXo, video 3 Dec 2022, TL50)', () => {
  // reddit.com/r/TheSilphRoad/comments/13puajs/ and /z3qck5/
  const ctx = era({ trainerLevel: 50, old: true, moves: MOVES_2022_12 });
  const metagross = { speciesId: 'metagross', variant: 'shadow' as const, level: 43.5, ivs: ivs(15, 9, 12), fastMove: 'BULLET_PUNCH', chargedMoves: ['METEOR_MASH'] };
  const snubbull = duel(ctx, metagross, 'snubbull');
  const kirlia = duel(ctx, metagross, 'kirlia');

  it('recorded: Metagross has 163 HP', () => expect(snubbull.attacker.hp).toBe(163));
  it('recorded: Tackle does 4', () => expect(snubbull.taken('TACKLE')).toBe(4));
  it('recorded: Bite does 11', () => expect(snubbull.taken('BITE')).toBe(11));
  it('recorded: Charge Beam (Kirlia) does 8', () => expect(kirlia.taken('CHARGE_BEAM')).toBe(8));
  it('recorded: Snubbull is still standing after 7 Bullet Punches', () =>
    expect(7 * snubbull.dealt()).toBeLessThan(snubbull.defender.stats.hp));
  it('recorded: Kirlia falls to 6 Bullet Punches', () => expect(kirlia.hitsToKo()).toBe(6));
  it('weak (calculated): Bullet Punch does 19 to a 134 HP Snubbull', () => {
    expect(snubbull.dealt()).toBe(19);
    expect(snubbull.defender.stats.hp).toBe(134);
  });
});

describe('F2: grunt Cyndaquil HP at TL41 (Venonic, Mar 2023)', () => {
  // reddit.com/r/TheSilphRoad/comments/122pfk8/
  it('measured: 100 HP', () => {
    const ctx = era({ trainerLevel: 41, old: true });
    expect(buildDefender(ctx, 'cyndaquil', 'grunt').stats.hp).toBe(100);
  });
});

describe('F3: Shadow Metagross survives a Bite Snubbull with 1 HP (AurumKodEXo, Nov 2023, TL50)', () => {
  // reddit.com/r/TheSilphRoad/comments/184iqov/
  const ctx = era({ trainerLevel: 50, old: true, moves: MOVES_2023_11 });
  const metagross = { speciesId: 'metagross', variant: 'shadow' as const, level: 46.5, ivs: ivs(15, 9, 12), fastMove: 'BULLET_PUNCH', chargedMoves: ['METEOR_MASH'] };

  it('weak (calculated): 8 Bullet Punches knock Snubbull out', () => expect(duel(ctx, metagross, 'snubbull').hitsToKo()).toBe(8));

  // Open discrepancy, as in HH. Metagross has 166 HP and Bite does 11, so 1 HP left means 15
  // Bites landed; our turn loop (like HH's pvpoke port) lands 16, the last on the turn Snubbull
  // faints, for a double knockout. The battle is from the pre-Dec-2025 era (different pauses and
  // no fast-move slip-in), and a one-turn-later Rocket start would also fit. Not fitted.
  it.skip('recorded: Metagross ends on 1 HP (our loop: double knockout at 0 HP)', () => {
    const d = duel(ctx, metagross, 'snubbull');
    const b = d.battle(ctx.moves.get('BITE'));
    const fastOnly: PlayerPolicy = { decide: () => FAST, replacement: () => 0, shield: () => false };
    b.run(fastOnly);
    expect(b.hp[0]).toBe(1);
  });
});

describe('F4: Smack Down hits to knock out Flying and Bug grunt Pokémon (cwizz1, Jan 2023, TL50)', () => {
  // reddit.com/r/TheSilphRoad/comments/10hihvd/ — attackers level 50; IVs as stated (atk 15, Shadow Tyranitar 14).
  const ctx = era({ trainerLevel: 50, old: true, moves: MOVES_2023_01 });
  const attackers = {
    tyranitar: { speciesId: 'tyranitar', variant: 'normal' as const, level: 50, ivs: ivs(15) },
    rhyperior: { speciesId: 'rhyperior', variant: 'normal' as const, level: 50, ivs: ivs(15) },
    rampardos: { speciesId: 'rampardos', variant: 'normal' as const, level: 50, ivs: ivs(15) },
    shadowTyranitar: { speciesId: 'tyranitar', variant: 'shadow' as const, level: 50, ivs: ivs(14) },
  };
  // defender: [Tyranitar, Rhyperior, Rampardos, Shadow Tyranitar] recorded hits
  const recorded: Record<string, [number, number, number, number]> = {
    ducklett: [5, 5, 5, 4],
    starly: [3, 3, 3, 3],
    natu: [4, 4, 4, 3],
    staravia: [5, 5, 4, 4],
    golbat: [9, 9, 7, 7],
    weedle: [3, 3, 2, 2],
    skorupi: [6, 6, 5, 5],
    shuckle: [10, 10, 9, 9],
  };
  for (const [defender, hits] of Object.entries(recorded)) {
    Object.values(attackers).forEach((a, i) => {
      const label = `recorded: ${a.variant === 'shadow' ? 'Shadow ' : ''}${a.speciesId} needs ${hits[i]} vs ${defender}`;
      const check = () =>
        expect(duel(ctx, { ...a, fastMove: 'SMACK_DOWN', chargedMoves: ['STONE_EDGE'] }, defender).hitsToKo()).toBe(hits[i]);
      // Open discrepancy, as in HH: at the stated attack IV 14 the raw damage is 32.90, about 0.1
      // short of the 33 that would make it 4 hits (at IV 15 it is 4). A misread IV is plausible.
      if (defender === 'ducklett' && i === 3) it.skip(`${label} (our model: 5 at IV 14, 4 at IV 15)`, check);
      else it(label, check);
    });
  }
});

describe('F5: Razor Leaf hits to knock out Water and Ground grunt Pokémon (cwizz1, Feb 2023, TL50)', () => {
  // reddit.com/r/TheSilphRoad/comments/10qgrga/ — Roserade level 50; attack IV not stated, 13–15 all agree.
  const ctx = era({ trainerLevel: 50, old: true, moves: MOVES_2023_02 });
  const recorded = { totodile: 6, wailmer: 8, croconaw: 9, wailord: 12, hippopotas: 8, diglett_alolan: 4 };
  for (const [defender, hits] of Object.entries(recorded)) {
    it(`recorded: ${hits} vs ${defender} at attack IV 13, 14 and 15`, () => {
      for (const atk of [13, 14, 15]) {
        const roserade = { speciesId: 'roserade', variant: 'normal' as const, level: 50, ivs: ivs(atk), fastMove: 'RAZOR_LEAF', chargedMoves: ['GRASS_KNOT'] };
        expect(duel(ctx, roserade, defender).hitsToKo()).toBe(hits);
      }
    });
  }
});

describe('F6: Mud-Slap and Counter hit counts (cwizz1, May–Jun 2023)', () => {
  // reddit.com/r/TheSilphRoad/comments/13u4wnq/ and /13yprjp/
  it.skip('not reproducible: the attackers’ IVs are not given, and HH never extracted the counts', () => {});
});

describe('F7: Grunt Nidorina at TL76 (RestorerForer, video 14 Jul 2026, current rCPM table)', () => {
  // reddit.com/r/TheSilphRoad/comments/1uwoshu/ — weak: also passes on the old table.
  const ctx = era({ trainerLevel: 76, old: false });
  it('weak (recorded): Shadow Mewtwo (atk IV 14) needs 4 Confusions', () => {
    const mewtwo = { speciesId: 'mewtwo', variant: 'shadow' as const, level: 50, ivs: ivs(14), fastMove: 'CONFUSION', chargedMoves: ['PSYSTRIKE'] };
    expect(duel(ctx, mewtwo, 'nidorina').hitsToKo()).toBe(4);
  });
  it('weak (recorded): Mega Mewtwo Y (atk IV 15) needs 3 Confusions', () => {
    const mega = { speciesId: 'mewtwo_mega_y', variant: 'normal' as const, level: 50, ivs: ivs(15), fastMove: 'CONFUSION', chargedMoves: ['PSYSTRIKE'] };
    expect(duel(ctx, mega, 'nidorina').hitsToKo()).toBe(3);
  });
});

describe("F8: Leader Cliff's Snorlax at TL80 (cwizz1, video 30 May 2026)", () => {
  // reddit.com/r/TheSilphRoad/comments/1trpag8/ — all five values are the author's calculations (weak).
  const ctx = era({ trainerLevel: 80, old: false });
  const lucario = { speciesId: 'lucario', variant: 'normal' as const, level: 50, ivs: ivs(15), fastMove: 'FORCE_PALM', chargedMoves: ['POWER_UP_PUNCH'] };
  const d = duel(ctx, lucario, 'snorlax', 'leader');
  it('weak: Snorlax has 285 HP', () => expect(d.defender.stats.hp).toBe(285));
  it('weak: Force Palm does 17 / 21 / 25 at +0 / +1 / +2 attack', () => {
    expect([0, 1, 2].map((s) => d.dealt(0, s))).toEqual([17, 21, 25]);
  });
  it('weak: a shielded Power-Up Punch does 1', () => {
    const b = d.battle();
    b.npcShields = 1;
    b.energy[0] = 100;
    const fire: PlayerPolicy = { decide: (x) => (x.turn === 1 ? 0 : FAST), replacement: () => 0, shield: () => false };
    b.step(fire);
    expect(d.defender.stats.hp - b.nHp).toBe(1);
  });
});

describe('F9: Kartana vs Magikarp (cwizz1, Mar 2026)', () => {
  it.skip('not reproducible: the trainer level is not given (count inferred, not recorded)', () => {});
});
