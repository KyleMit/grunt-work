import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadGamemaster } from '../src/data/gamemaster.ts';
import { loadInventory, type Inventory, type OwnedPokemon } from '../src/data/inventory.ts';
import { loadLineups, type Rocket } from '../src/data/lineups.ts';
import { loadMechanics } from '../src/data/mechanics.ts';
import { crossCheckResults, ResultsFileSchema } from '../src/data/results.ts';
import { buildRocket, createContext, evaluateTeam, TeamEvaluator } from '../src/engine/team.ts';
import { analyze, SECOND_COPY_SECONDS } from '../src/optimizer/analyze.ts';
import { idealBuilds, lockBuild, movesetKey, ownedBuilds, type Moveset } from '../src/optimizer/candidates.ts';
import { DEFAULT_RISK, teamScore } from '../src/optimizer/objective.ts';
import { WorkerPool, type Solver } from '../src/optimizer/pool.ts';
import { lineups, segmentTable, teamProxy } from '../src/optimizer/proxy.ts';
import { matchups, teamResult } from '../src/optimizer/report.ts';
import { rocketDefenders, screenBuild, screenShieldLeads } from '../src/optimizer/screen.ts';
import { DEFAULT_LIMITS, Optimizer, tiers } from '../src/optimizer/search.ts';
import type { SolveJob, SolvedTeam } from '../src/optimizer/solve.ts';

const season = '2026-10-02';
const trainerLevel = 80;
const mechanicsProfile = 'rocket-2026-03';
const gamemaster = loadGamemaster();
const snapshot = loadLineups(season);
const profile = loadMechanics(mechanicsProfile);
const ctx = createContext({ profile, gamemaster, trainerLevel });
const budget = idealBuilds(ctx, 'budget');
const hundo = { atk: 15, def: 15, hp: 15 };
const findRocket = (id: string) => snapshot.rockets.find((rocket) => rocket.id === id)!;
const water = findRocket('water-type-male-grunt');
const ghost = findRocket('ghost-type-male-grunt');
const waterSpec = buildRocket(ctx, water);
const build = (key: string) => budget.find((entry) => entry.key === key)!;

const counter: Moveset = { fast: 'COUNTER', charged: ['CROSS_CHOP', 'ROCK_SLIDE'] };
const bulletPunch: Moveset = { ...counter, fast: 'BULLET_PUNCH' };
const machamp: OwnedPokemon = {
  id: 'machamp-1',
  speciesId: 'machamp',
  variant: 'normal',
  level: 37.5,
  ivs: { atk: 14, def: 13, hp: 12 },
  fastMove: counter.fast,
  chargedMoves: ['CROSS_CHOP', 'ROCK_SLIDE'],
};

describe('candidate builds', () => {
  it('filters ideal forms, uses perfect IVs, and sets levels by profile', () => {
    const max = idealBuilds(ctx, 'max');
    expect(max.map((entry) => entry.key).sort()).toEqual(budget.map((entry) => entry.key).sort());
    expect(max.filter((entry) => entry.level !== 50)).toEqual([]);

    const shadowEligible = new Set(gamemaster.shadowPokemon);
    const normal = budget.filter((entry) => entry.variant === 'normal');
    expect(budget.filter((entry) => entry.variant === 'shadow').map((entry) => entry.speciesId).sort()).toEqual(
      normal.filter((entry) => shadowEligible.has(entry.speciesId)).map((entry) => entry.speciesId).sort(),
    );
    for (const entry of budget) {
      const species = ctx.pokemon.get(entry.speciesId)!;
      const tags = species.tags ?? [];
      expect(tags, entry.key).not.toContain('mega');
      expect(tags, entry.key).not.toContain('supermega');
      expect(entry.speciesId.endsWith('_shadow'), entry.key).toBe(false);
      expect(species, entry.key).not.toHaveProperty('formChange');
      expect(entry.ivs, entry.key).toEqual(hundo);
      const capped = ['legendary', 'mythical'].some((tag) => tags.includes(tag));
      expect(entry.level, entry.key).toBe(capped ? 40 : 50);
    }
    expect(build('mewtwo:normal').level).toBe(40);
    expect(build('darkrai:shadow').level).toBe(40);
    expect(build('kartana:normal').level).toBe(50); // ultra beast, not legendary or mythical
    expect(build('machamp:normal').level).toBe(50);

    // The snapshot's supermegas also carry the mega tag, so exercise the tags independently.
    const supermega = gamemaster.pokemon.find((p) => p.released && p.tags?.includes('supermega'))!;
    const pokemon = new Map([[supermega.speciesId, { ...supermega, tags: ['supermega'] }]]);
    expect(idealBuilds({ ...ctx, pokemon }, 'budget')).toEqual([]);
  });

  it('excludes COUNTER from ideal Shadow Mewtwo because mewtwo_shadow cannot learn it', () => {
    expect(build('mewtwo:shadow').fastMoves).not.toContain('COUNTER');
  });

  it('preserves learned exclusive moves, charged slots, and locked movesets', () => {
    const kyurem: OwnedPokemon = {
      ...machamp,
      id: 'kyurem-white-1',
      speciesId: 'kyurem_white',
      fastMove: 'ICE_FANG',
      chargedMoves: ['ICE_BURN'],
    };
    const inventory: Inventory = {
      version: 1,
      pokemon: [
        kyurem,
        { ...kyurem, id: 'kyurem-white-2', chargedMoves: ['BLIZZARD'] },
        machamp,
        { ...machamp, id: 'machamp-2', fastMove: 'KARATE_CHOP', chargedMoves: ['PAYBACK'] },
        { ...machamp, id: 'machamp-3', lockedMoveset: true },
      ],
    };
    const builds = ownedBuilds(ctx, inventory);
    const [legacy, regularKyurem, regularMachamp, elite, locked] = builds;
    expect(legacy!.chargedMoves).toEqual(['ICE_BURN']);
    expect(regularKyurem!.chargedMoves).not.toContain('ICE_BURN');
    expect(regularMachamp!.fastMoves).toContain('BULLET_PUNCH');
    expect(regularMachamp!.fastMoves).not.toContain('KARATE_CHOP');
    expect(regularMachamp!.chargedMoves).not.toContain('PAYBACK');
    expect(elite!.fastMoves).toEqual(['KARATE_CHOP']);
    expect(elite!.chargedMoves).toEqual(['PAYBACK']);
    expect(builds.map((entry) => entry.chargedCount)).toEqual([1, 1, 2, 1, 2]);
    expect(locked).toMatchObject({ fastMoves: ['COUNTER'], chargedMoves: ['CROSS_CHOP', 'ROCK_SLIDE'] });
  });

  it('keeps protected charged moves when screening damage and shield bait', () => {
    const spec = buildRocket(ctx, findRocket('sierra'));
    const builds = ownedBuilds(ctx, {
      version: 1,
      pokemon: [
        { ...machamp, fastMove: 'KARATE_CHOP', chargedMoves: ['PAYBACK', 'ROCK_SLIDE'] },
        { ...machamp, id: 'mewtwo-1', speciesId: 'mewtwo', fastMove: 'CONFUSION', chargedMoves: ['PSYSTRIKE', 'SHADOW_BALL'] },
      ],
    });
    const screened = builds.map((entry) => screenBuild(ctx, entry, rocketDefenders(spec)));
    for (const stage of [screened.flat(), screenShieldLeads(ctx, spec, screened)]) {
      expect(stage.filter((entry) => entry.build.speciesId === 'machamp')).toHaveLength(1);
      expect(stage.filter((entry) => entry.build.speciesId === 'mewtwo').length).toBeGreaterThan(0);
      for (const entry of stage) {
        const moves = entry.moveset.charged;
        expect(moves).toHaveLength(2);
        if (entry.build.speciesId === 'machamp') {
          expect(entry.moveset.fast).toBe('KARATE_CHOP');
          expect(moves).toContain('PAYBACK');
          expect(moves).not.toContain('STONE_EDGE');
        } else {
          expect(moves).toEqual(['PSYSTRIKE', 'SHADOW_BALL']);
        }
      }
    }
    expect(() => lockBuild(builds[0]!, { fast: 'KARATE_CHOP', charged: ['CROSS_CHOP', 'ROCK_SLIDE'] })).toThrow('Unavailable moveset');
  });

  it('locks a build without changing its identity or original move pools', () => {
    const original = build('machamp:normal');
    const restricted = lockBuild(original, counter);
    expect(restricted).toEqual({ ...original, fastMoves: [counter.fast], chargedMoves: counter.charged });
    expect(original.fastMoves).toContain('BULLET_PUNCH');
    expect(original.chargedMoves).toContain('DYNAMIC_PUNCH');
    expect(movesetKey(counter)).toBe(movesetKey({ ...counter, charged: [...counter.charged].reverse() }));
    expect(movesetKey(counter)).not.toBe(movesetKey(bulletPunch));
  });
});

describe('defender screening and proxy', () => {
  it('weights three slots and screens at most one correctly sized moveset per fast move in score order', () => {
    const defenders = rocketDefenders(waterSpec);
    expect(defenders.reduce((sum, { weight }) => sum + weight, 0)).toBeCloseTo(3, 12);
    expect(defenders.filter(({ def }) => def.speciesId === 'magikarp')).toHaveLength(1);

    const full = build('machamp:normal');
    const single = { ...full, chargedCount: 1 } as const;
    const magikarp = build('magikarp:normal');
    for (const [entry, count] of [[full, 2], [single, 1], [magikarp, 1]] as const) {
      const screened = screenBuild(ctx, entry, defenders);
      const fasts = screened.map(({ moveset }) => moveset.fast);
      expect(fasts.sort()).toEqual([...entry.fastMoves].sort());
      const scores = screened.map(({ score }) => score);
      expect(scores.every(Number.isFinite)).toBe(true);
      expect(scores).toEqual([...scores].sort((a, b) => a - b));
      for (const { moveset } of screened) {
        expect(moveset.charged).toHaveLength(count);
        expect(entry.chargedMoves).toEqual(expect.arrayContaining([...moveset.charged]));
      }
    }
  });

  it('enumerates every slot combination with normalized lineup weights', () => {
    const defs = rocketDefenders(waterSpec);
    const options = waterSpec.slots.map((slot) => slot.map(({ def }) => def.speciesId));
    const [first, second, third] = options;
    const expected = first!.flatMap((a) => second!.flatMap((b) => third!.map((c) => [a, b, c])));
    const combinations = lineups(waterSpec, defs);
    expect(combinations.map(({ defenders }) => defenders.map((i) => defs[i]!.def.speciesId))).toEqual(expected);
    expect(combinations.reduce((sum, { weight }) => sum + weight, 0)).toBeCloseTo(1, 12);
  });

  it('switches after the first defender only when the time saved exceeds the swap cost', () => {
    const lineup = [{ defenders: [0, 1, 2], weight: 1 }];
    const table = (times: number[]) =>
      segmentTable(times.map((seconds) => ({ seconds, hpLeft: 1, faintChance: 0 })), lineup);
    const lead = table([2, 10, 10]);
    const partner = table([30, 3, 3]);
    expect(teamProxy([lead, partner], lineup, 1, 0)).toBe(9); // 2 + 1 + 3 + 3
    expect(teamProxy([lead, partner], lineup, 15, 0)).toBe(22); // 2 + 10 + 10
  });
});

function ghostMatchups(opt: Optimizer) {
  const members = [
    opt.candidate(build('darkrai:shadow'), { fast: 'SUCKER_PUNCH', charged: ['DARK_PULSE', 'FOUL_PLAY'] }),
    opt.candidate(build('machamp:normal'), counter),
  ];
  return matchups(opt, ghost, buildRocket(opt.ctx, ghost), members);
}

describe('team search and reporting', () => {
  it('prefers speed for grunts and fewer expected faints for shielded battles', () => {
    const fast = { typicalSeconds: 30, worstSeconds: 30, expectedFaints: 1 };
    const safe = { typicalSeconds: 50, worstSeconds: 50, expectedFaints: 0 };
    expect(teamScore(fast, DEFAULT_RISK, 'grunt')).toBeLessThan(teamScore(safe, DEFAULT_RISK, 'grunt'));
    expect(teamScore(fast, DEFAULT_RISK, 'leader')).toBeGreaterThan(teamScore(safe, DEFAULT_RISK, 'leader'));
    expect(teamScore(safe, DEFAULT_RISK, 'boss')).toBeCloseTo(10);
    expect(teamScore(fast, DEFAULT_RISK, 'leader')).toBeCloseTo(22);
  });

  it('reports the shield-breaking opener selected for Sierra', () => {
    const opt = new Optimizer(ctx, DEFAULT_RISK);
    const sierra = findRocket('sierra');
    const spec = buildRocket(ctx, sierra);
    const members = [
      opt.candidate({ ...build('annihilape:normal'), ivs: { atk: 14, def: 14, hp: 12 } }, { fast: 'COUNTER', charged: ['RAGE_FIST', 'NIGHT_SLASH'] }),
      opt.candidate(build('machamp:shadow'), counter),
      opt.candidate(build('kartana:normal'), { fast: 'RAZOR_LEAF', charged: ['LEAF_BLADE', 'SACRED_SWORD'] }),
    ];
    const pick = opt.evaluate(spec, members);
    const result = teamResult(opt, sierra, spec, pick.members, pick.outcome, pick.shieldBait);
    expect(result.attackers[0]?.speciesId).toBe('annihilape');
    expect(result.shieldBaitMove).toBe('RAGE_FIST');
    expect(pick.outcome.expectedFaints).toBeLessThan(0.05);
  });

  it('shows Sierra’s first fighter and preserves Conkeldurr as the risky Houndoom fallback', () => {
    const opt = new Optimizer(ctx, DEFAULT_RISK);
    const sierra = findRocket('sierra');
    const spec = buildRocket(ctx, sierra);
    const members = [
      opt.candidate(build('conkeldurr:shadow'), { fast: 'FORCE_PALM', charged: ['DYNAMIC_PUNCH', 'FOCUS_BLAST'] }),
      opt.candidate(build('alakazam:shadow'), { fast: 'CONFUSION', charged: ['FIRE_PUNCH', 'FOCUS_BLAST'] }),
      opt.candidate(build('kartana:normal'), { fast: 'RAZOR_LEAF', charged: ['LEAF_BLADE', 'SACRED_SWORD'] }),
    ];
    const battle = evaluateTeam(new TeamEvaluator(ctx, members.map((m) => m.combatant)), spec, 0);
    const result = teamResult(opt, sierra, spec, members, battle);

    expect(result.attackers[0]?.speciesId).toBe('conkeldurr');
    expect(result.attackOrder).toEqual([1, 2, 0]);
    expect(result.matchups[2]?.find((matchup) => matchup.speciesId === 'houndoom')).toMatchObject({
      attacker: null,
      soloRisk: { attacker: 0, faintChance: 0.6 },
    });
  });

  it('returns the best lead first and reuses the evaluated outcome for reordered members', () => {
    const opt = new Optimizer(ctx, DEFAULT_RISK);
    const charizard = opt.candidate(build('charizard:normal'), { fast: 'FIRE_SPIN', charged: ['BLAST_BURN'] });
    const kartana = opt.candidate(build('kartana:normal'), { fast: 'RAZOR_LEAF', charged: ['LEAF_BLADE'] });
    const evaluator = new TeamEvaluator(ctx, [charizard.combatant, kartana.combatant]);
    const charizardScore = teamScore(evaluateTeam(evaluator, waterSpec, 0), DEFAULT_RISK, waterSpec.kind);
    const kartanaScore = teamScore(evaluateTeam(evaluator, waterSpec, 1), DEFAULT_RISK, waterSpec.kind);
    expect(kartanaScore).toBeLessThan(charizardScore);

    const first = opt.evaluate(waterSpec, [charizard, kartana]);
    expect(first.members).toEqual([kartana, charizard]);
    expect(first.score).toBe(kartanaScore);
    expect(opt.teamEvaluations).toBe(2);

    const cached = opt.evaluate(waterSpec, [kartana, charizard]);
    expect(cached).toEqual(first);
    expect(cached.outcome).toBe(first.outcome);
    expect(opt.teamEvaluations).toBe(2);
  });

  it('deduplicates tiers by unordered build sets while preserving variant differences and rank', () => {
    const opt = new Optimizer(ctx, DEFAULT_RISK);
    const normal = opt.candidate(build('machamp:normal'), counter);
    const otherMoves = opt.candidate(build('machamp:normal'), bulletPunch);
    const shadow = opt.candidate(build('machamp:shadow'), counter);
    const partner = opt.candidate(build('kartana:normal'), { fast: 'RAZOR_LEAF', charged: ['LEAF_BLADE'] });
    const charizard = opt.candidate(build('charizard:normal'), { fast: 'FIRE_SPIN', charged: ['BLAST_BURN'] });
    const first = opt.evaluate(waterSpec, [normal, partner]);
    const reversed = { ...first, members: [...first.members].reverse() };
    const retuned = { ...first, members: first.members.map((m) => m === normal ? otherMoves : m) };
    const second = { ...first, members: [shadow, partner], score: first.score + 1 };
    const third = { ...first, members: [charizard, partner], score: first.score + 2 };
    expect(tiers([first, reversed, retuned, second, third])).toEqual([first, second, third]);
  });

  it('reports matchup order, attacker indices and Darkrai’s attack type for the Ghost grunt', () => {
    const slots = ghostMatchups(new Optimizer(ctx, DEFAULT_RISK));
    expect(slots.map((slot) => slot.map(({ speciesId }) => speciesId))).toEqual(
      ghost.slots.map((slot) => slot.options.map(({ speciesId }) => speciesId)),
    );
    const all = slots.flat();
    expect(all.filter(({ speciesId }) => ['cofagrigus', 'gengar'].includes(speciesId))
      .map(({ speciesId, trap }) => [speciesId, trap])).toEqual([
      ['cofagrigus', false], ['gengar', false], ['cofagrigus', false],
    ]);
    for (const { attacker } of all) {
      if (attacker === null) continue;
      expect(Number.isInteger(attacker)).toBe(true);
      expect(attacker).toBeGreaterThanOrEqual(0);
      expect(attacker).toBeLessThan(2);
    }
    expect(all.find(({ speciesId }) => speciesId === 'gengar')).toMatchObject({
      attacker: 0, attackType: 'dark', via: 'fast',
    });
  });

  it('flags Sableye as a trap when Dark damage against it is exactly neutral', () => {
    const exact = createContext({
      profile: { ...profile, damage: { ...profile.damage, superEffective: 1 / profile.damage.resisted } },
      gamemaster,
      trainerLevel,
    });
    const all = ghostMatchups(new Optimizer(exact, DEFAULT_RISK)).flat();
    expect(all.find(({ speciesId }) => speciesId === 'sableye')).toMatchObject({ trap: true, attackType: null });
  });

  // The stock float32 multipliers make Dark against Dark/Ghost come out a hair above 1.
  it('flags Sableye as a trap with the stock mechanics profile', () => {
    const all = ghostMatchups(new Optimizer(ctx, DEFAULT_RISK)).flat();
    expect(all.find(({ speciesId }) => speciesId === 'sableye')).toMatchObject({ trap: true, attackType: null });
  });
});

const analyzeOptions = {
  season, trainerLevel, mechanicsProfile, levelProfile: 'budget', riskTolerance: 1, workers: 0,
} as const;

const rampardos: OwnedPokemon = {
  ...machamp, id: 'rampardos-1', speciesId: 'rampardos', fastMove: 'SMACK_DOWN', chargedMoves: ['ROCK_SLIDE'],
};
const darkrai: OwnedPokemon = {
  ...machamp, id: 'darkrai-1', speciesId: 'darkrai', fastMove: 'SUCKER_PUNCH', chargedMoves: ['DARK_PULSE'],
};

function cannedTeam(rocket: Rocket, score: number, first: OwnedPokemon, second: OwnedPokemon, owned: boolean): SolvedTeam {
  const team = [first, second];
  return {
    score,
    members: team.map((p) => ({
      buildKey: owned ? p.id : `${p.speciesId}:${p.variant}`,
      ...(owned ? { inventoryId: p.id } : {}),
      moveset: { fast: p.fastMove, charged: p.chargedMoves },
    })),
    result: {
      attackers: team.map(({ id, speciesId, variant, level, ivs, fastMove, chargedMoves }) => ({
        speciesId, variant, level, ivs, fastMove, chargedMoves, ...(owned ? { inventoryId: id } : {}),
      })),
      typicalSeconds: score,
      worstSeconds: score,
      faintChance: 0,
      buddyChance: 0,
      matchups: rocket.slots.map(({ options }) => options.map(({ speciesId }) => ({
        speciesId, attacker: 0, attackType: null, via: null, threat: false, trap: false,
      }))),
    },
  };
}

describe('analyze', () => {
  it.each([
    [SECOND_COPY_SECONDS - 1, SECOND_COPY_SECONDS - 1, false],
    [SECOND_COPY_SECONDS, SECOND_COPY_SECONDS, false],
    [SECOND_COPY_SECONDS + 2, 0, false],
    [SECOND_COPY_SECONDS, SECOND_COPY_SECONDS, true],
  ])(
    'checks exclusion loss %i, lock loss %i, and whether both movesets fit one copy (%s)',
    async (runnerUpLoss, lockedLoss, fitsOneCopy) => {
      const kept = fitsOneCopy ? { fast: bulletPunch.fast, charged: ['CROSS_CHOP'] } : bulletPunch;
      const alternate = fitsOneCopy ? { fast: bulletPunch.fast, charged: ['ROCK_SLIDE'] } : counter;
      const jobs: SolveJob[] = [];
      const dir = mkdtempSync(join(tmpdir(), 'grunt-work-optimizer-'));
      try {
        const inventoryFile = join(dir, 'inventory.json');
        const inventory: Inventory = { version: 1, pokemon: [machamp, rampardos, darkrai] };
        writeFileSync(inventoryFile, JSON.stringify(inventory));
        const solver: Solver = {
          async solve(job) {
            jobs.push(structuredClone(job));
            if (jobs.length > 7) throw new Error('Unexpected assignment retry');
            const rocket = findRocket(job.rocketId);
            const winner = rocket.id === ghost.id;
            const base = winner ? 70 : 100;
            const desired = winner ? kept : alternate;
            const without = job.excluded?.includes(machamp.id);
            const lock = job.locks?.[machamp.id];
            const blocked = lock && movesetKey(lock) !== movesetKey(desired);
            const score = base + (without ? (winner ? 25 : runnerUpLoss) : blocked ? lockedLoss : 0);
            const first = without || blocked ? darkrai : {
              ...machamp,
              fastMove: desired.fast,
              chargedMoves: [...desired.charged] as OwnedPokemon['chargedMoves'],
            };
            const owned = job.pool === 'yours';
            const team = cannedTeam(rocket, score, owned ? first : darkrai, rampardos, owned);
            return { job, teams: [team], millis: 0, stats: { duels: 0, quick: 0, full: 0 } };
          },
          async close() {},
        };
        const { results, assignments, notes } = await analyze({
          ...analyzeOptions, inventoryFile, rocketIds: [water.id, ghost.id], solver,
        });

        expect(crossCheckResults(ResultsFileSchema.parse(results), snapshot)).toEqual([]);
        expect(assignments).toEqual([{
          inventoryId: machamp.id, moveset: kept, loss: 25, runnerUpLoss,
          keptFor: [ghost.id], movedOff: [water.id],
        }]);
        expect(jobs.filter((job) => job.excluded?.length)).toEqual([
          { rocketId: water.id, pool: 'yours', locks: {}, excluded: [machamp.id] },
          { rocketId: ghost.id, pool: 'yours', locks: {}, excluded: [machamp.id] },
        ]);
        // Each ideal search tries the rocket's first owned team, as ideal builds.
        const seeds = Object.fromEntries(jobs.filter((job) => job.pool === 'ideal').map((job) => [job.rocketId, job.seeds]));
        const seed = (fast: Moveset) => [[
          { buildKey: 'machamp:normal', moveset: fast },
          { buildKey: 'rampardos:normal', moveset: { fast: rampardos.fastMove, charged: rampardos.chargedMoves } },
        ]];
        expect(seeds).toEqual({ [water.id]: seed(alternate), [ghost.id]: seed(kept) });
        expect(jobs.filter((job) => job.locks?.[machamp.id])).toEqual([
          { rocketId: water.id, pool: 'yours', locks: { [machamp.id]: kept } },
        ]);
        expect(results.inventory.find(({ inventoryId }) => inventoryId === machamp.id)).toEqual({
          inventoryId: machamp.id, fastMove: kept.fast, chargedMoves: kept.charged, rocketIds: [ghost.id],
        });
        const yours = results.rockets.find(({ rocketId }) => rocketId === water.id)!.yours;
        expect(yours?.attackers.map(({ inventoryId }) => inventoryId)).toEqual([darkrai.id, rampardos.id]);
        expect(notes[0]).toContain(`${movesetKey(kept)} for ${ghost.id}`);
        expect(notes[0]).toContain(`${water.id} re-solved`);
        const secondCopy = notes.filter((note) => note.startsWith('Consider a second'));
        if (fitsOneCopy || lockedLoss < SECOND_COPY_SECONDS) {
          expect(secondCopy).toEqual([]);
          expect(results.alternateBuilds).toEqual([]);
        } else {
          expect(secondCopy).toEqual([expect.stringContaining(`${movesetKey(alternate)} for ${water.id}`)]);
          expect(results.alternateBuilds).toEqual([{
            inventoryId: machamp.id,
            fastMove: alternate.fast,
            chargedMoves: alternate.charged,
            rocketIds: [water.id],
            estimatedGainSeconds: lockedLoss,
          }]);
        }
      } finally {
        rmSync(dir, { recursive: true });
      }
    },
  );

  it('reports a failed ideal solve as the run failing, not as an unhandled rejection', async () => {
    // Water's ideal search fails while Ghost's owned search is still running.
    const solver: Solver = {
      async solve(job) {
        if (job.pool === 'ideal') throw new Error('ideal failed');
        if (job.rocketId === ghost.id) await new Promise((r) => setTimeout(r, 100));
        const rocket = findRocket(job.rocketId);
        return { job, teams: [cannedTeam(rocket, 50, machamp, rampardos, true)], millis: 0, stats: { duels: 0, quick: 0, full: 0 } };
      },
      async close() {},
    };
    await expect(analyze({ ...analyzeOptions, rocketIds: [water.id, ghost.id], solver })).rejects.toThrow('ideal failed');
  });

  it('fails every queued job when its workers crash, instead of leaving them pending', async () => {
    const pool = new WorkerPool({ ...analyzeOptions, mechanicsProfile: 'no-such-profile' }, 1);
    try {
      const jobs = [water.id, ghost.id].map((rocketId) => pool.solve({ rocketId, pool: 'ideal' }));
      const settled = await Promise.allSettled(jobs);
      expect(settled.map((r) => r.status)).toEqual(['rejected', 'rejected']);
      await expect(pool.solve({ rocketId: water.id, pool: 'ideal' })).rejects.toThrow(/no workers/);
    } finally {
      await pool.close();
    }
  }, 15_000);

  it('solves the Water grunt in process and returns three distinct tiers and all inventory entries', async () => {
    const limits = {
      ...DEFAULT_LIMITS,
      screenKeep: 12,
      screenPerDefender: 2,
      movesetsPerBuild: 1,
      poolTop: { grunt: 8, other: 8 },
      poolPerDefender: 2,
      proxySeeds: { grunt: 12, other: 12 },
      seedTop: { grunt: 4, other: 4 },
      improveRounds: 0,
      finalists: { grunt: 8, other: 8 },
      refineRounds: 0,
    };
    const { results } = await analyze({ ...analyzeOptions, rocketIds: [water.id], limits });
    expect(crossCheckResults(ResultsFileSchema.parse(results), snapshot)).toEqual([]);
    expect(results.rockets.map(({ rocketId }) => rocketId)).toEqual([water.id]);
    const { ideal, yours } = results.rockets[0]!;
    expect(yours).not.toBeNull();
    expect(ideal.map(({ tier }) => tier)).toEqual(['S', 'AA', 'A']);
    const attackerSets = ideal.map(({ attackers }) =>
      attackers.map(({ speciesId, variant }) => `${speciesId}:${variant}`).sort().join('&'),
    );
    expect(new Set(attackerSets).size).toBe(3);
    expect(results.inventory.map(({ inventoryId }) => inventoryId).sort()).toEqual(
      loadInventory().pokemon.map(({ id }) => id).sort(),
    );
  }, 15_000);
});
