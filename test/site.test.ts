import { describe, expect, it } from 'vitest';
import { loadInventory } from '../src/data/inventory.ts';
import { loadLineups } from '../src/data/lineups.ts';
import { loadMechanics } from '../src/data/mechanics.ts';
import { ResultsFileSchema } from '../src/data/results.ts';
import { weaknesses } from '../src/data/type-chart.ts';
import { expectedAssetFiles, listResultsFiles, missingAssetFiles, neededSpecies } from '../src/site/assets.ts';
import { buildSiteData, resolveResultsFile } from '../src/site/site-data.ts';
import { memberMoves, ownedRows, teamOptions, weaknessGrid } from '../web/src/model.ts';
import { readFileSync } from 'node:fs';

const m = loadMechanics().damage;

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

describe('site data', () => {
  const data = buildSiteData();
  const results = data.profiles[0]!;
  const rocket = (id: string) => data.rockets.find((r) => r.id === id)!;

  it('ships every rocket in the lineup snapshot, and budget results first', () => {
    expect(data.rockets).toHaveLength(loadLineups().rockets.length);
    expect(results.profile).toBe('budget');
    expect(results.issues).toEqual([]);
    expect(Object.keys(data.species)).toEqual(expect.arrayContaining(['sableye', 'weezing_galarian', 'kartana']));
  });

  it('falls back to the sample for budget only', () => {
    expect(resolveResultsFile('1999-01-01', 'budget')).toMatch(/sample\.json$/);
    expect(resolveResultsFile('1999-01-01', 'max')).toBeNull();
  });

  it('offers S, AA and Yours, or S, AA and A without a team of your own', () => {
    const result = results.rockets['normal-type-male-grunt']!;
    expect(teamOptions(result).map((o) => o.label)).toEqual(['S-Tier', 'AA-Tier', 'Yours']);
    expect(teamOptions({ ...result, yours: null }).map((o) => o.label)).toEqual(['S-Tier', 'AA-Tier', 'A-Tier']);
    expect(teamOptions(undefined)).toEqual([]);
  });

  it("lines defenders up by the type that answers them, odd ones out to the right", () => {
    const normal = weaknessGrid(rocket('normal-type-male-grunt'), results.rockets['normal-type-male-grunt']!.yours, data);
    expect(normal.map((row) => row.at(-1)!.speciesId)).toEqual(['hoothoot', 'starly', 'swellow']);
    expect(normal[0]![0]!.lit.map((w) => w.type)).toEqual(['fighting']);

    const ghost = weaknessGrid(rocket('ghost-type-male-grunt'), results.rockets['ghost-type-male-grunt']!.yours, data);
    expect(ghost[1]!.map((c) => c.speciesId)).toEqual(['dusclops', 'cofagrigus', 'sableye']);
    expect(ghost[1]![2]).toMatchObject({ trap: true, lit: [{ type: 'fairy', double: false }] });
  });

  it('puts unanswered defenders last and keeps lineup order without a team', () => {
    const cliff = weaknessGrid(rocket('cliff'), results.rockets.cliff!.yours, data);
    expect(cliff[2]!.at(-1)).toMatchObject({ speciesId: 'gallade', noAnswer: true });
    const fire = weaknessGrid(rocket('fire-type-female-grunt'), null, data);
    expect(fire[0]!.map((c) => c.speciesId)).toEqual(['litwick', 'ponyta', 'torchic']);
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
});
