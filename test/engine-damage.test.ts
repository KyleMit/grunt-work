import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { loadGamemaster, indexGamemaster, type GmPokemon } from '../src/data/gamemaster.ts';
import { loadMechanics, rocketCpm } from '../src/data/mechanics.ts';
import { DamageModel } from '../src/engine/damage.ts';
import { toBattleMove } from '../src/engine/moves.ts';
import { playerStats, rocketRank, rocketStats, typesOf, type Combatant, type Stats } from '../src/engine/stats.ts';
import { effectiveness, TYPES } from '../src/engine/type-chart.ts';

/**
 * Damage per hit against pvpoke's own DamageCalculator.js (vendored at the gamemaster's commit),
 * driven through mock Pokémon that follow pvpoke's Pokemon.js: stats = CPM × (base + IV),
 * getEffectiveStat = stat × (stageMultiplier × shadowMultiplier), STAB 1.2 on a type match.
 */

const gm = loadGamemaster();
const idx = indexGamemaster(gm);
const profile = loadMechanics();
const model = new DamageModel(profile, gm.settings);

interface PvpokeCalc {
  damage(attacker: unknown, defender: unknown, move: unknown): number;
  getEffectiveness(moveType: string, types: string[]): number;
}

const pvpoke = (() => {
  const code = readFileSync(path.join(import.meta.dirname, 'fixtures', 'pvpoke', 'DamageCalculator.js'), 'utf8');
  const context = vm.createContext({});
  vm.runInContext(`${code}\n;globalThis.DamageCalculator = DamageCalculator;`, context);
  return (context as { DamageCalculator: PvpokeCalc }).DamageCalculator;
})();

const BUFF_DIVISOR = (gm.settings as { buffDivisor: number }).buffDivisor;

function pvpokeMon(stats: Stats, types: readonly string[], shadow: boolean, stages: [number, number]) {
  const typeEffectiveness: Record<string, number> = {};
  for (const t of TYPES) typeEffectiveness[t] = pvpoke.getEffectiveness(t, [...types]);
  return {
    stats,
    types,
    activeFormId: 'mock',
    typeEffectiveness,
    hasTag: () => false,
    // Pokemon.js L2091-L2130
    getEffectiveStat(index: 0 | 1) {
      const s = stages[index];
      let multiplier = s > 0 ? (BUFF_DIVISOR + s) / BUFF_DIVISOR : BUFF_DIVISOR / (BUFF_DIVISOR - s);
      if (shadow) multiplier *= index === 0 ? 1.2 : 0.83333331;
      return (index === 0 ? stats.atk : stats.def) * multiplier;
    },
  };
}

function pvpokeDamage(
  attacker: Combatant,
  defender: Combatant,
  moveId: string,
  atkStage: number,
  defStage: number,
): number {
  const m = idx.moves.get(moveId)!;
  const stab = m.type === attacker.types[0] || m.type === attacker.types[1] ? 1.2000000476837158203125 : 1;
  const move = { power: m.power, type: m.type, stab, energyGain: m.energyGain };
  return pvpoke.damage(
    pvpokeMon(attacker, attacker.types, attacker.shadow, [atkStage, 0]),
    pvpokeMon(defender, defender.types, defender.shadow, [0, defStage]),
    move,
  );
}

const combatant = (p: GmPokemon, stats: Stats, shadow: boolean): Combatant => ({
  ...stats,
  name: p.speciesId,
  speciesId: p.speciesId,
  types: typesOf(p),
  shadow,
  fast: toBattleMove(idx.moves.get(p.fastMoves[0]!)!),
  charged: [],
});

const max = { atk: 15, def: 15, hp: 15 };
const player = (id: string, level: number, shadow: boolean, ivs = max) => {
  const p = idx.pokemon.get(id)!;
  return combatant(p, playerStats(p.baseStats, ivs, level), shadow);
};
const rocket = (id: string, kind: 'grunt' | 'leader' | 'boss' = 'grunt', trainerLevel = 80) => {
  const p = idx.pokemon.get(id)!;
  return combatant(p, rocketStats(p.baseStats, rocketCpm(profile, trainerLevel), rocketRank(profile, kind), profile), true);
};
const hit = (a: Combatant, d: Combatant, moveId: string, atkStage = 0, defStage = 0) =>
  model.damage(toBattleMove(idx.moves.get(moveId)!), a, d, atkStage, defStage);

describe('type chart', () => {
  it('matches pvpoke for every attacking type against every single and dual type', () => {
    const defenders = TYPES.flatMap((a) => [[a], ...TYPES.filter((b) => b !== a).map((b) => [a, b])]);
    let checked = 0;
    for (const move of TYPES) {
      for (const types of defenders) {
        expect(effectiveness(move, types, profile), `${move} vs ${types.join('/')}`).toBe(pvpoke.getEffectiveness(move, types));
        checked++;
      }
    }
    expect(checked).toBe(18 * 18 * 18);
  });
});

describe('damage per hit vs pvpoke DamageCalculator', () => {
  const cases: Array<[string, Combatant, Combatant, string, number?, number?]> = [
    ['Shadow Machamp Counter → TL80 grunt Ursaring', player('machamp', 50, true), rocket('ursaring'), 'COUNTER'],
    ['Shadow Machamp Cross Chop → TL80 grunt Ursaring', player('machamp', 50, true), rocket('ursaring'), 'CROSS_CHOP'],
    ['TL80 grunt Ursaring Counter → Shadow Machamp', rocket('ursaring'), player('machamp', 50, true), 'COUNTER'],
    ['Shadow Rampardos Smack Down → TL80 grunt Swellow', player('rampardos', 50, true), rocket('swellow'), 'SMACK_DOWN'],
    ['Darkrai Snarl → TL80 grunt Sableye (neutral)', player('darkrai', 40, false), rocket('sableye'), 'SNARL'],
    ['TL80 grunt Gengar Shadow Claw → Darkrai (resisted)', rocket('gengar'), player('darkrai', 40, false), 'SHADOW_CLAW'],
    ['TL80 grunt Gengar Shadow Claw → Shadow Chandelure (super effective)', rocket('gengar'), player('chandelure', 50, true), 'SHADOW_CLAW'],
    ['TL80 grunt Sableye Shadow Claw → Shadow Machamp (double resisted)', rocket('sableye'), player('machamp', 50, true), 'SHADOW_CLAW'],
    ['Kartana Razor Leaf → TL80 grunt Swampert (2.56×)', player('kartana', 40, false), rocket('swampert'), 'RAZOR_LEAF'],
    ['White Kyurem Ice Fang → TL80 grunt Dragonite (2.56×)', player('kyurem_white', 40, false), rocket('dragonite'), 'ICE_FANG'],
    ['Lucario Power-Up Punch at +2 → Cliff (leader) Snorlax', player('lucario', 50, false), rocket('snorlax', 'leader'), 'POWER_UP_PUNCH', 2],
    ['Shadow Garchomp Dragon Tail → Giovanni Zekrom at −1 defence', player('garchomp', 50, true), rocket('zekrom', 'boss'), 'DRAGON_TAIL', 0, -1],
    ['Giovanni Zekrom Wild Charge → Shadow Garchomp (immune)', rocket('zekrom', 'boss'), player('garchomp', 50, true), 'WILD_CHARGE'],
  ];
  it.each(cases)('%s', (_label, a, d, moveId, atkStage = 0, defStage = 0) => {
    expect(hit(a, d, moveId, atkStage, defStage)).toBe(pvpokeDamage(a, d, moveId, atkStage, defStage));
  });

  it('recorded values from the engine traces stay put', () => {
    expect(hit(player('machamp', 50, true), rocket('ursaring'), 'COUNTER')).toBe(15);
    expect(hit(player('machamp', 50, true), rocket('ursaring'), 'CROSS_CHOP')).toBe(108);
    expect(hit(rocket('ursaring'), player('machamp', 50, true), 'COUNTER')).toBe(29);
  });

  it('agrees with pvpoke on 3,000 sampled attacker/defender/move/stage combinations', () => {
    const pool = gm.pokemon.filter((p) => p.released && !p.speciesId.includes('_mega') && !p.speciesId.endsWith('_shadow'));
    let seed = 20261216;
    const rand = (n: number) => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed % n;
    };
    const levels = [15, 20, 25.5, 33, 40, 43.5, 50, 51];
    let checked = 0;
    while (checked < 3000) {
      const pa = pool[rand(pool.length)]!;
      const pd = pool[rand(pool.length)]!;
      const moves = [...pa.fastMoves, ...pa.chargedMoves].filter((m) => idx.moves.get(m)?.power);
      if (!moves.length) continue;
      const moveId = moves[rand(moves.length)]!;
      const ivs = { atk: rand(16), def: rand(16), hp: rand(16) };
      const attacker = rand(3) === 0
        ? combatant(pa, rocketStats(pa.baseStats, rocketCpm(profile, 8 + rand(73)), [1, 1.05, 1.15][rand(3)]!, profile), true)
        : combatant(pa, playerStats(pa.baseStats, ivs, levels[rand(levels.length)]!), rand(2) === 0);
      const defender = rand(2) === 0
        ? combatant(pd, rocketStats(pd.baseStats, rocketCpm(profile, 8 + rand(73)), [1, 1.05, 1.15][rand(3)]!, profile), true)
        : combatant(pd, playerStats(pd.baseStats, ivs, levels[rand(levels.length)]!), rand(2) === 0);
      const atkStage = rand(9) - 4;
      const defStage = rand(9) - 4;
      expect(hit(attacker, defender, moveId, atkStage, defStage), `${pa.speciesId} ${moveId} → ${pd.speciesId}`).toBe(
        pvpokeDamage(attacker, defender, moveId, atkStage, defStage),
      );
      checked++;
    }
  });
});

describe('Rocket stats', () => {
  it('attack IV matches the exact integer form floor((5·base + 75) / 3) − base for every species', () => {
    for (const p of gm.pokemon) {
      const s = rocketStats(p.baseStats, 1, 1, profile);
      const exactIv = Math.floor((2 * p.baseStats.atk + 75) / 3);
      expect(s.atk, p.speciesId).toBe(p.baseStats.atk + exactIv);
      expect(s.hp, p.speciesId).toBe(Math.floor((3 * (p.baseStats.hp + 15)) / 5));
    }
  });
});
