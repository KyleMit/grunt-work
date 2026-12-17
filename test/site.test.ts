import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';
import { loadGamemaster } from '../src/data/gamemaster.ts';
import { loadInventory } from '../src/data/inventory.ts';
import { loadLineups } from '../src/data/lineups.ts';
import { loadMechanics } from '../src/data/mechanics.ts';
import { paths, repoRoot } from '../src/data/paths.ts';
import { ResultsFileSchema, sha256File } from '../src/data/results.ts';
import { weaknesses } from '../src/data/type-chart.ts';
import { createContext } from '../src/engine/team.ts';
import { expectedAssetFiles, listResultsFiles, missingAssetFiles, neededSpecies } from '../src/site/assets.ts';
import { eliteBuildMoves } from '../src/site/elite-builds.ts';
import { missingPokemon } from '../src/site/missing-pokemon.ts';
import { buildSiteData, resolveResultsFile } from '../src/site/site-data.ts';
import type { SiteAttacker, SiteMatchup, SiteRocket, SiteTeam } from '../src/site/types.ts';
import { memberMoves, orderedAttackers, ownedRows, searchText, teamOptions, weaknessGrid } from '../web/src/model.ts';

const m = loadMechanics().damage;
const loadSample = () => ResultsFileSchema.parse(JSON.parse(readFileSync(paths.sampleResults, 'utf8')));

function tempResultsDir() {
  const dir = mkdtempSync(join(tmpdir(), 'grunt-work-results-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

describe('type chart', () => {
  it('lists weaknesses with double weaknesses first', () => {
    const tyranitar = weaknesses(['rock', 'dark'], m);
    expect(tyranitar[0]).toEqual({ type: 'fighting', multiplier: expect.closeTo(2.56, 2) });
    expect(tyranitar.map((w) => w.type).sort()).toEqual(['bug', 'fairy', 'fighting', 'grass', 'ground', 'steel', 'water']);
  });

  it('treats a super-effective and a resisted type as neutral (Sableye is only weak to fairy)', () => {
    expect(weaknesses(['dark', 'ghost'], m).map((w) => w.type)).toEqual(['fairy']);
    expect(weaknesses(['normal', 'flying'], m).map((w) => w.type)).toEqual(['electric', 'ice', 'rock']);
  });
});

describe('site assets', () => {
  it('has art for every defender, owned Pokémon and results attacker', () => {
    const lineups = loadLineups();
    const results = listResultsFiles().map((f) => ResultsFileSchema.parse(JSON.parse(readFileSync(f, 'utf8'))));
    const species = neededSpecies({ lineups, inventory: loadInventory(), results });
    expect(missingAssetFiles(expectedAssetFiles(species, lineups)), 'run `pnpm sync:assets`').toEqual([]);
  });
});

describe('results selection', () => {
  it('prefers real results from the current season, then an earlier season, and only falls back to the sample for budget', () => {
    const dir = tempResultsDir();
    const season = loadLineups().season;
    const nextSeason = '2099-01-01';
    expect(resolveResultsFile(season, 'budget', dir)).toBe(paths.sampleResults);
    expect(resolveResultsFile(season, 'max', dir)).toBeNull();

    const writeResults = (date: string) => {
      const seasonDir = join(dir, date);
      const file = join(seasonDir, 'budget.json');
      const sample = loadSample();
      mkdirSync(seasonDir);
      writeFileSync(
        file,
        JSON.stringify({ ...sample, season: date, sample: false, inputs: { ...sample.inputs, lineupSeason: date } }),
      );
      return file;
    };
    const current = writeResults(season);
    expect(resolveResultsFile(season, 'budget', dir)).toBe(current);
    expect(resolveResultsFile(nextSeason, 'budget', dir)).toBe(current);
    expect(resolveResultsFile(nextSeason, 'max', dir)).toBeNull();
    const next = writeResults(nextSeason);
    expect(resolveResultsFile(nextSeason, 'budget', dir)).toBe(next);
  });
});

describe('site data', () => {
  const { inputs } = loadSample();
  const lineupSeason = inputs.lineupSeason;
  const inventoryFile = join(repoRoot, 'test', 'fixtures', 'sample-inventory.json');
  const data = buildSiteData({ lineupSeason, inventoryFile, resultsFiles: { budget: paths.sampleResults } });
  const results = data.profiles[0]!;
  const rocket = (id: string) => data.rockets.find((r) => r.id === id)!;

  it('has an inventory fixture matching the sample input', () => {
    expect(sha256File(inventoryFile), 'Refresh the inventory fixture when the sample is regenerated.').toBe(
      inputs.inventorySha256,
    );
    expect(data.versions.inventory.sha256).toBe(inputs.inventorySha256);
    expect(results.stale).not.toContain('Your Pokémon changed');
  });

  it('ships every rocket in the lineup snapshot, and budget results first', () => {
    expect(data.season).toBe(lineupSeason);
    expect(data.rockets).toHaveLength(loadLineups(lineupSeason).rockets.length);
    expect(results.profile).toBe('budget');
    expect(results.sample).toBe(true);
    expect(results.issues).toEqual([]);
    expect(Object.keys(data.species)).toEqual(expect.arrayContaining(['sableye', 'weezing_galarian', 'kartana']));
  });

  it('indexes both the lineup and gamemaster names of a defender', () => {
    const index = searchText(rocket('cliff'), data);
    expect(index).toContain('galarian weezing');
    expect(index).toContain('weezing (galarian)');
  });

  it('offers S, AA and Yours, or S, AA and A without a team of your own', () => {
    const result = results.rockets['normal-type-male-grunt']!;
    expect(teamOptions(result).map((o) => o.label)).toEqual(['S-Tier', 'AA-Tier', 'Yours']);
    expect(teamOptions({ ...result, yours: null }).map((o) => o.label)).toEqual(['S-Tier', 'AA-Tier', 'A-Tier']);
    expect(teamOptions(undefined)).toEqual([]);
  });

  it('uses first-attack order when available and keeps old team order otherwise', () => {
    const team = results.rockets['normal-type-male-grunt']!.yours!;
    expect(orderedAttackers(team)).toEqual(team.attackers);
    expect(orderedAttackers({ ...team, attackOrder: [1, 0] })).toEqual([team.attackers[1], team.attackers[0]]);
  });

  it("lines defenders up by the type that answers them, odd ones out to the right", () => {
    const normal = weaknessGrid(rocket('normal-type-male-grunt'), results.rockets['normal-type-male-grunt']!.yours, data);
    expect(normal.map((row) => row[2]?.speciesId)).toEqual(['hoothoot', 'starly', 'swellow']);
    expect(normal[0]![0]!.lit.map((w) => w.type)).toEqual(['fighting']);

    const ghost = weaknessGrid(rocket('ghost-type-male-grunt'), results.rockets['ghost-type-male-grunt']!.yours, data);
    expect(ghost[1]!.map((c) => c?.speciesId)).toEqual(['dusclops', 'cofagrigus', 'sableye']);
    expect(ghost[1]![2]).toMatchObject({ trap: true, lit: [{ type: 'fairy', double: false }] });
  });

  it('aligns Cliff’s Grass answers in rounds 1 and 2 and packs round 3 within the same width', () => {
    const aa = results.rockets.cliff!.ideal.find((team) => team.tier === 'AA')!;
    const grid = weaknessGrid(rocket('cliff'), aa, data);
    expect(grid[0]![0]).toBeNull();
    expect(grid[0]![1]).toMatchObject({ speciesId: 'cubone', attackType: 'grass' });
    expect(grid[1]![1]).toMatchObject({ speciesId: 'golurk', attackType: 'grass' });
    expect(grid[2]!.map((cell) => cell?.speciesId)).toEqual(['tyranitar', 'camerupt', 'gallade']);
    expect(Math.max(...grid.map((row) => row.length))).toBe(3);
  });

  it('puts risky solo matchups last and keeps lineup order without a team', () => {
    const cliff = weaknessGrid(rocket('cliff'), results.rockets.cliff!.yours, data);
    expect(cliff[2]!.map((c) => c?.speciesId)).toEqual(['tyranitar', 'camerupt', 'gallade']);
    expect(cliff[2]![2]).toMatchObject({ risky: true });
    const fire = weaknessGrid(rocket('fire-type-female-grunt'), null, data);
    expect(fire[0]!.map((c) => c?.speciesId)).toEqual(['litwick', 'ponyta', 'torchic']);
    expect(fire[0]![0]!.lit).toEqual([]);
  });

  it('marks TMs and second-move unlocks against the owned moveset', () => {
    const owned = (id: string) => data.inventory.find((p) => p.id === id)!;
    const metagross = results.rockets.cliff!.yours!.attackers.find((a) => a.inventoryId === 'metagross-shadow-1')!;
    const moves = memberMoves(metagross, owned('metagross-shadow-1'), data);
    expect(moves.find((x) => x.moveId === 'EARTHQUAKE')?.change).toEqual({
      tm: true,
      unlock: false,
      elite: false,
      replaces: 'Psychic',
    });
    expect(moves.filter((x) => x.change)).toHaveLength(1);

    const darkrai = results.rockets['ghost-type-male-grunt']!.yours!.attackers[0]!;
    expect(memberMoves(darkrai, owned('darkrai-shadow-1'), data).find((x) => x.moveId === 'SHADOW_BALL')?.change).toMatchObject({
      unlock: true,
      replaces: null,
    });
    // Ideal teams aren't compared with anything.
    expect(memberMoves(darkrai, undefined, data).every((x) => !x.change)).toBe(true);
  });

  it("counts each owned Pokémon's teams", () => {
    const rows = ownedRows(data, results);
    const machamp = rows.find((r) => r.owned.id === 'machamp-shadow-1')!;
    expect(machamp.teams).toBe(2);
    expect(rows.find((r) => r.owned.id === 'metagross-shadow-1')!.tags.map((t) => t.text)).toContain('Needs TM');
    expect(rows.find((r) => r.owned.id === 'garchomp-shadow-1')!.tags.map((t) => t.text)).toEqual(['Unused', 'No 2nd move']);
  });

  it('deduplicates ideal tiers per Rocket and distinguishes unlisted Shadow forms', () => {
    const team = results.rockets.cliff!.ideal[0]!;
    const make = (tier: 'S' | 'AA' | 'A', speciesId: string, variant: 'normal' | 'shadow') => ({
      ...team,
      tier,
      attackers: [{ ...team.attackers[0]!, speciesId, variant }],
    });
    const ranked = missingPokemon({
      species: data.species,
      inventory: [{ ...data.inventory[0]!, speciesId: 'mewtwo', variant: 'normal' }],
    }, {
      ...results,
      sample: false,
      rockets: {
        cliff: { rocketId: 'cliff', yours: null, ideal: [make('S', 'mewtwo', 'shadow'), make('AA', 'mewtwo', 'shadow'), make('A', 'mewtwo', 'normal')] },
        sierra: { rocketId: 'sierra', yours: null, ideal: [make('S', 'kartana', 'normal'), make('AA', 'mewtwo', 'shadow')] },
      },
    });
    expect(ranked.map(({ speciesId, variant, rockets, topTierRockets }) => [speciesId, variant, rockets, topTierRockets])).toEqual([
      ['mewtwo', 'shadow', 2, 1],
      ['kartana', 'normal', 1, 1],
    ]);
  });

  it('marks Elite moves only when regular attacks cannot match the team result', () => {
    const team = results.rockets.giovanni!.ideal[0]!;
    const ivs = { atk: 15, def: 15, hp: 15 };
    const attackers: SiteAttacker[] = [
      { speciesId: 'annihilape', variant: 'normal', level: 50, ivs, fastMove: 'LOW_KICK', chargedMoves: ['RAGE_FIST', 'CLOSE_COMBAT'] },
      { speciesId: 'gallade', variant: 'shadow', level: 50, ivs, fastMove: 'PSYCHO_CUT', chargedMoves: ['CLOSE_COMBAT', 'SYNCHRONOISE'] },
      { speciesId: 'groudon', variant: 'shadow', level: 40, ivs, fastMove: 'DRAGON_TAIL', chargedMoves: ['EARTHQUAKE', 'PRECIPICE_BLADES'] },
    ];
    const profile = {
      ...results,
      sample: false,
      rockets: {
        giovanni: {
          rocketId: 'giovanni',
          yours: null,
          ideal: [{ ...team, attackers }],
        },
      },
    };
    const ctx = createContext({ gamemaster: loadGamemaster(), profile: loadMechanics(), trainerLevel: 80 });
    const marked = eliteBuildMoves(ctx, loadLineups(lineupSeason), { ...data, inventory: [] }, profile);
    expect(marked).toMatchObject({ 'groudon:shadow': ['PRECIPICE_BLADES'] });
    expect(marked['gallade:shadow']).toBeUndefined();
  });

  it('hides saved advice that would replace a protected move and keeps the ideal teams', () => {
    const sample = loadSample();
    const cliff = sample.rockets.find((r) => r.rocketId === 'cliff')!;
    const metagross = cliff.yours!.attackers.find((a) => a.inventoryId === 'metagross-shadow-1')!;
    metagross.chargedMoves = ['EARTHQUAKE', 'PSYCHIC'];
    sample.inventory.find((a) => a.inventoryId === 'metagross-shadow-1')!.chargedMoves = metagross.chargedMoves;
    const file = join(tempResultsDir(), 'budget.json');
    writeFileSync(file, JSON.stringify(sample));

    const filtered = buildSiteData({ lineupSeason, inventoryFile, resultsFiles: { budget: file } });
    const profile = filtered.profiles[0]!;
    expect(profile.rockets.cliff).toMatchObject({ yours: null, ideal: cliff.ideal });
    expect(profile.stale).toEqual(expect.arrayContaining([expect.stringContaining('protected moves')]));
    expect(ownedRows(filtered, profile).find((row) => row.owned.id === 'metagross-shadow-1')).toMatchObject({
      seasonMoves: null,
      tags: expect.arrayContaining([{ tone: 'info', text: 'Protected move' }]),
    });
  });

  it('only uses assignments to visible Yours teams for team counts and TM advice', () => {
    const sample = loadSample();
    sample.rockets.find((r) => r.rocketId === 'giovanni')!.yours = null;
    sample.rockets.find((r) => r.rocketId === 'cliff')!.yours!.matchups[0] = [];
    sample.rockets.push({ rocketId: 'removed-rocket', yours: null, ideal: [] });
    sample.inventory.find((a) => a.inventoryId === 'machamp-shadow-1')!.rocketIds.push('removed-rocket', 'cliff');
    const file = join(tempResultsDir(), 'budget.json');
    writeFileSync(file, JSON.stringify(sample));

    const filtered = buildSiteData({ lineupSeason, inventoryFile, resultsFiles: { budget: file } });
    const profile = filtered.profiles[0]!;
    expect(profile.issues).toEqual(
      expect.arrayContaining([expect.stringContaining('cliff yours'), 'unknown rocket "removed-rocket"']),
    );
    expect(profile.rockets.cliff).toBeUndefined();
    expect(profile.rockets.giovanni?.yours).toBeNull();
    expect(profile.inventory.find((a) => a.inventoryId === 'machamp-shadow-1')?.rocketIds).toEqual(['normal-type-male-grunt']);
    expect(profile.inventory.some((a) => a.inventoryId === 'metagross-shadow-1')).toBe(false);

    const rows = ownedRows(filtered, profile);
    const machamp = rows.find((r) => r.owned.id === 'machamp-shadow-1')!;
    expect(machamp.teams).toBe(1);
    expect(machamp.tags).toContainEqual({ tone: 'team', text: '1 team' });
    const metagross = rows.find((r) => r.owned.id === 'metagross-shadow-1')!;
    expect(metagross.tags.map((t) => t.text)).toEqual(expect.arrayContaining(['Unused']));
    expect(metagross.tags.map((t) => t.text)).not.toContain('Needs TM');
    expect(metagross.seasonMoves).toBeNull();
  });

  it('supplies alternate build moves and suppresses suggestions after inventory changes', () => {
    const sample = loadSample();
    const meta = JSON.parse(readFileSync(paths.gamemasterMeta, 'utf8'));
    const build = {
      inventoryId: 'machamp-shadow-1',
      fastMove: 'BULLET_PUNCH',
      chargedMoves: ['HEAVY_SLAM'],
      rocketIds: ['cliff'],
      estimatedGainSeconds: 12.5,
    };
    const file = join(tempResultsDir(), 'budget.json');
    const current = {
      ...sample,
      sample: false,
      inputs: { ...sample.inputs, gamemasterRelevantHash: meta.relevantHash },
      rockets: [{ rocketId: 'cliff', yours: null, ideal: [] }],
      alternateBuilds: [build],
    };
    const options = { lineupSeason, inventoryFile, resultsFiles: { budget: file } };
    writeFileSync(file, JSON.stringify(current));
    const withBuild = buildSiteData(options);
    expect(withBuild.profiles[0]?.alternateBuilds).toEqual([{ ...build, speciesId: 'machamp', variant: 'shadow' }]);
    expect(withBuild.moves.HEAVY_SLAM?.name).toBe('Heavy Slam');

    writeFileSync(file, JSON.stringify({ ...current, inputs: { ...current.inputs, inventorySha256: 'different' } }));
    expect(buildSiteData(options).profiles[0]?.alternateBuilds).toBeUndefined();
  });
});

describe('weakness grid column placement', () => {
  function gridForTypes(rounds: string[][]) {
    const attacker = (fastMove: string, chargedMoves: string[]): SiteAttacker => ({
      speciesId: `attacker-${fastMove}`,
      variant: 'normal',
      level: 50,
      ivs: { atk: 15, def: 15, hp: 15 },
      fastMove,
      chargedMoves,
    });
    const matchups = rounds.map((types, round) =>
      types.map((attackType, column): SiteMatchup => ({
        speciesId: `defender-${round}-${column}`,
        attackType,
        attacker: attackType === 'water' ? 1 : 0,
        via: attackType === 'fairy' || attackType === 'fighting' ? 'charged' : 'fast',
        threat: false,
        trap: false,
      })),
    );
    const rocket: SiteRocket = {
      id: 'test-grunt',
      name: 'Test Grunt',
      kind: 'grunt',
      type: null,
      gender: 'male',
      quote: '',
      portrait: 'grunt-male',
      slots: matchups.map((round) => ({
        catchable: false,
        options: round.map(({ speciesId }) => ({ speciesId, name: speciesId })),
      })),
    };
    const team: SiteTeam = {
      attackers: [attacker('grass', ['fighting', 'fairy']), attacker('water', ['water-charge'])],
      matchups,
      typicalSeconds: 0,
      worstSeconds: 0,
      faintChance: 0,
      buddyChance: 0,
    };
    return weaknessGrid(rocket, team, { species: {}, moves: {} }).map((row) => row.map((cell) => cell?.attackType));
  }

  it('keeps Grass and Fighting aligned when the full Fairy row must stay packed', () => {
    const rounds = [['grass', 'fighting'], ['grass', 'fighting', 'fairy'], ['water', 'water', 'water']];
    expect(gridForTypes(rounds)).toEqual(rounds);
  });

  it('keeps the rows packed when no attack type repeats across rounds', () => {
    const rounds = [['grass', 'grass', 'grass'], ['fighting'], ['fairy']];
    expect(gridForTypes(rounds)).toEqual(rounds);
  });
});
