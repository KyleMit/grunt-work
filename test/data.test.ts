import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  diffGamemaster,
  formatDiff,
  indexGamemaster,
  loadGamemaster,
  relevantHash,
  type Gamemaster,
  type GmMove,
  type GmPokemon,
} from '../src/data/gamemaster.ts';
import { computeCp, InventorySchema, validateInventory, type Inventory } from '../src/data/inventory.ts';
import { formatJson } from '../src/data/json-format.ts';
import { guessSpeciesId, listSeasons, loadLineups, normalizeLineups, parseLeekduckLineups } from '../src/data/lineups.ts';
import { listMechanicsProfiles, loadMechanics, rocketCpm } from '../src/data/mechanics.ts';
import { crossCheckResults, loadResults, ResultsFileSchema } from '../src/data/results.ts';
import { paths } from '../src/data/paths.ts';

const fixture = (name: string) => readFileSync(path.join(import.meta.dirname, 'fixtures', name), 'utf8');

const mon = (overrides: Partial<GmPokemon> = {}): GmPokemon => ({
  dex: 1,
  speciesId: 'bulbasaur',
  speciesName: 'Bulbasaur',
  baseStats: { atk: 118, def: 111, hp: 128 },
  types: ['grass', 'poison'],
  fastMoves: ['VINE_WHIP', 'TACKLE'],
  chargedMoves: ['SLUDGE_BOMB', 'SEED_BOMB'],
  ...overrides,
});
const move = (overrides: Partial<GmMove> = {}): GmMove => ({
  moveId: 'VINE_WHIP',
  name: 'Vine Whip',
  type: 'grass',
  power: 5,
  energy: 0,
  energyGain: 8,
  cooldown: 1000,
  turns: 2,
  ...overrides,
});
const gm = (overrides: Partial<Gamemaster> = {}): Gamemaster => ({
  timestamp: 't',
  pokemon: [mon()],
  moves: [move()],
  shadowPokemon: ['bulbasaur'],
  cups: [],
  ...overrides,
});

describe('formatJson', () => {
  it('round-trips and keeps primitive arrays on one line', () => {
    const value = { a: [1, 2, 'x,y'], b: { atk: 1, def: 2 }, c: [{ d: [true] }], e: {} };
    const out = formatJson(value);
    expect(JSON.parse(out)).toEqual(value);
    expect(out).toContain('"a": [1, 2, "x,y"]');
    expect(out).toContain('"b": { "atk": 1, "def": 2 }');
  });
});

describe('gamemaster diff', () => {
  it('ignores sections that do not affect battles', () => {
    expect(relevantHash(gm({ cups: [{ name: 'new cup' }] }))).toBe(relevantHash(gm()));
    expect(relevantHash(gm({ moves: [move({ power: 6 })] }))).not.toBe(relevantHash(gm()));
  });

  it('reports added species, move pool changes and move stat changes', () => {
    const before = gm();
    const after = gm({
      pokemon: [mon({ fastMoves: ['VINE_WHIP', 'RAZOR_LEAF'] }), mon({ speciesId: 'ivysaur', speciesName: 'Ivysaur' })],
      moves: [move({ power: 6, energyGain: 9 })],
      shadowPokemon: ['bulbasaur', 'ivysaur'],
    });
    const diff = diffGamemaster(before, after);
    expect(diff.pokemon.added).toEqual(['ivysaur']);
    expect(diff.pokemon.changed).toEqual([
      { id: 'bulbasaur', changes: [{ field: 'fastMoves', added: ['RAZOR_LEAF'], removed: ['TACKLE'] }] },
    ]);
    expect(diff.moves.changed[0]?.changes.map((c) => c.field)).toEqual(['power', 'energyGain']);
    expect(diff.shadowPokemon.added).toEqual(['ivysaur']);
    const text = formatDiff(diff);
    expect(text).toContain('`bulbasaur`: fastMoves: +RAZOR_LEAF, -TACKLE');
    expect(text).toContain('power: 5 → 6');
  });
});

describe('leekduck parsing', () => {
  const raw = parseLeekduckLineups(fixture('leekduck-lineups.html'));

  it('reads the season date, names, quotes, slots, catchable and shiny flags', () => {
    expect(raw.updated).toBe('2026-10-02');
    expect(raw.rockets.map((r) => r.name)).toEqual(['Normal-type Male Grunt', 'Cliff']);
    const grunt = raw.rockets[0]!;
    expect(grunt.quote).toBe('Normal does not mean weak.');
    expect(grunt.slots.map((s) => s.catchable)).toEqual([true, false, false]);
    expect(grunt.slots[0]!.defenders).toEqual([
      { name: 'Hoothoot', types: ['normal', 'flying'], shinyAvailable: true },
      { name: 'Galarian Weezing', types: ['poison', 'fairy'], shinyAvailable: false },
    ]);
  });

  it('normalizes kind, type, gender and species IDs', () => {
    const { rockets, unresolved } = normalizeLineups(raw, loadGamemaster(), {});
    expect(unresolved).toEqual([]);
    expect(rockets[0]).toMatchObject({ id: 'normal-type-male-grunt', kind: 'grunt', type: 'normal', gender: 'male' });
    expect(rockets[1]).toMatchObject({ id: 'cliff', kind: 'leader', type: null, gender: null });
    expect(rockets[0]!.slots[0]!.options.map((o) => o.speciesId)).toEqual(['hoothoot', 'weezing_galarian']);
  });

  it.each([
    ['Galarian Weezing', 'weezing_galarian'],
    ['Alolan Ninetales', 'ninetales_alolan'],
    ['Mr. Mime', 'mr_mime'],
    ["Farfetch'd", 'farfetchd'],
    ['Nidoran♀', 'nidoran_female'],
    ['Flabébé', 'flabebe'],
  ])('guesses %s → %s', (name, id) => {
    expect(guessSpeciesId(name)).toBe(id);
  });
});

describe('committed data', () => {
  const gamemaster = loadGamemaster();
  const { pokemon } = indexGamemaster(gamemaster);

  it('has a lineup snapshot whose defenders all exist in the gamemaster', () => {
    expect(listSeasons().length).toBeGreaterThan(0);
    const snapshot = loadLineups();
    const ids = new Set<string>();
    for (const rocket of snapshot.rockets) {
      expect(ids.has(rocket.id), `duplicate rocket id ${rocket.id}`).toBe(false);
      ids.add(rocket.id);
      expect(rocket.quote).not.toBe('');
      expect(rocket.slots).toHaveLength(3);
      for (const slot of rocket.slots) {
        expect(slot.options.length).toBeGreaterThan(0);
        for (const option of slot.options) expect(pokemon.has(option.speciesId), option.name).toBe(true);
      }
    }
  });

  it('identifies grunts that share a quote by name', () => {
    const { rockets } = loadLineups();
    const byQuote = Map.groupBy(rockets, (r) => r.quote);
    expect(byQuote.get('Winning is for winners.')?.map((r) => r.id).sort()).toEqual(['female-grunt', 'male-grunt']);
  });

  it('validates every inventory file', () => {
    for (const name of ['example.json', 'mine.json']) {
      const inv = InventorySchema.parse(JSON.parse(readFileSync(path.join(paths.inventoryDir, name), 'utf8')));
      expect(validateInventory(inv, gamemaster).filter((i) => i.severity === 'error'), name).toEqual([]);
    }
  });
});

describe('mechanics profiles', () => {
  it.each(listMechanicsProfiles())('%s parses and has a Rocket CPM for every trainer level 8–80', (id) => {
    const profile = loadMechanics(id);
    let previous = 0;
    for (let level = 8; level <= 80; level++) {
      const cpm = rocketCpm(profile, level);
      expect(cpm, `TL${level}`).toBeGreaterThanOrEqual(previous);
      previous = cpm;
    }
    expect(() => rocketCpm(profile, 7)).toThrow();
  });

  it('reads the level-80 CPM at float32 precision', () => {
    expect(rocketCpm(loadMechanics('rocket-2026-03'), 80)).toBe(Math.fround(1.315));
  });

  it('cites a source for every section', () => {
    const { sources } = loadMechanics('rocket-2026-03');
    for (const key of ['damage', 'shadow', 'rocketStats.formula', 'npc.pauseTurns', 'wallClock']) {
      expect(sources[key]?.refs.length, key).toBeGreaterThan(0);
    }
  });
});

describe('results contract', () => {
  const lineups = loadLineups();

  it('loads results (or the sample) that agree with the lineup snapshot', () => {
    const results = loadResults(lineups.season);
    expect(crossCheckResults(results, lineups)).toEqual([]);
  });

  it('flags wrong team sizes and misaligned matchups', () => {
    const sample = ResultsFileSchema.parse(JSON.parse(readFileSync(paths.sampleResults, 'utf8')));
    const team = sample.rockets[0]!.yours!;
    const broken = {
      ...sample,
      rockets: [
        {
          ...sample.rockets[0]!,
          yours: { ...team, attackers: [team.attackers[0]!], matchups: [team.matchups[1]!, team.matchups[0]!, team.matchups[2]!] },
        },
      ],
    };
    const issues = crossCheckResults(broken, lineups);
    expect(issues).toContainEqual(expect.stringContaining('1 attackers, expected 2'));
    expect(issues).toContainEqual(expect.stringContaining('slot 1: matchups'));
  });
});

describe('inventory validation', () => {
  const gamemaster = loadGamemaster();
  const inv = (p: Partial<Inventory['pokemon'][number]>): Inventory =>
    InventorySchema.parse({
      version: 1,
      pokemon: [
        {
          id: 'x',
          speciesId: 'terrakion',
          level: 40,
          ivs: { atk: 15, def: 15, hp: 15 },
          fastMove: 'DOUBLE_KICK',
          chargedMoves: ['SACRED_SWORD'],
          ...p,
        },
      ],
    });

  it('computes CP like the game', () => {
    expect(computeCp({ atk: 260, def: 192, hp: 209 }, { atk: 15, def: 15, hp: 15 }, 40)).toBe(3698);
  });

  it('flags CP that does not match level and IVs', () => {
    const issues = validateInventory(inv({ cp: 3700 }), gamemaster);
    expect(issues.map((i) => i.message)).toEqual([expect.stringContaining('expected 3698')]);
  });

  it('flags illegal moves and shadow speciesIds', () => {
    expect(validateInventory(inv({ fastMove: 'MUD_SLAP' }), gamemaster)[0]?.message).toContain('fast move pool');
    expect(validateInventory(inv({ speciesId: 'machamp_shadow' }), gamemaster)[0]?.message).toContain('variant "shadow"');
  });

  it('rejects duplicate ids and three charged moves', () => {
    const base = { speciesId: 'terrakion', level: 40, ivs: { atk: 1, def: 1, hp: 1 }, fastMove: 'DOUBLE_KICK' };
    expect(
      InventorySchema.safeParse({
        version: 1,
        pokemon: [
          { ...base, id: 'a', chargedMoves: ['ROCK_SLIDE'] },
          { ...base, id: 'a', chargedMoves: ['ROCK_SLIDE'] },
        ],
      }).success,
    ).toBe(false);
    expect(
      InventorySchema.safeParse({ version: 1, pokemon: [{ ...base, id: 'a', chargedMoves: ['A', 'B', 'C'] }] }).success,
    ).toBe(false);
  });
});
