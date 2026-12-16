/**
 * Validates inventory files against the schema and the gamemaster (species, moves, CP).
 *
 *   pnpm validate:inventory                       # every file in data/inventory/
 *   pnpm validate:inventory data/inventory/mine.json
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { loadGamemaster } from '../src/data/gamemaster.ts';
import { InventorySchema, validateInventory } from '../src/data/inventory.ts';
import { paths } from '../src/data/paths.ts';

const files = process.argv.slice(2).length
  ? process.argv.slice(2)
  : readdirSync(paths.inventoryDir)
      .filter((f) => f.endsWith('.json') && !f.endsWith('.schema.json'))
      .map((f) => path.join(paths.inventoryDir, f));

const gm = loadGamemaster();
let errors = 0;

for (const file of files) {
  const parsed = InventorySchema.safeParse(JSON.parse(readFileSync(file, 'utf8')));
  const name = path.relative(process.cwd(), file);
  if (!parsed.success) {
    errors++;
    console.error(`✗ ${name}: schema errors\n${parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n')}`);
    continue;
  }
  const issues = validateInventory(parsed.data, gm);
  const fileErrors = issues.filter((i) => i.severity === 'error').length;
  errors += fileErrors;
  console.log(`${fileErrors ? '✗' : '✓'} ${name}: ${parsed.data.pokemon.length} Pokémon`);
  for (const i of issues) console.log(`  ${i.severity === 'error' ? 'error' : 'warn '} ${i.id}: ${i.message}`);
}

process.exit(errors ? 1 : 0);
