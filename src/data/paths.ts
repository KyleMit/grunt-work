import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const data = (...parts: string[]) => path.join(repoRoot, 'data', ...parts);

export const paths = {
  gamemaster: data('upstream', 'pvpoke', 'gamemaster.json'),
  gamemasterMeta: data('upstream', 'pvpoke', 'meta.json'),
  gamemasterChanges: data('upstream', 'pvpoke', 'CHANGES.md'),
  lineupsDir: data('lineups'),
  speciesOverrides: data('lineups', 'species-overrides.json'),
  inventoryDir: data('inventory'),
  inventorySchema: data('inventory', 'inventory.schema.json'),
  mechanicsDir: data('mechanics'),
  resultsDir: data('results'),
  sampleResults: data('results', 'sample.json'),
  resultsSchema: data('results', 'results.schema.json'),
};
