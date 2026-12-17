/** Regenerates the JSON Schemas next to the data files (for editor validation and future imports). */
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { InventorySchema } from '../src/data/inventory.ts';
import { formatJson } from '../src/data/json-format.ts';
import { MechanicsProfileSchema } from '../src/data/mechanics.ts';
import { paths } from '../src/data/paths.ts';
import { ResultsFileSchema } from '../src/data/results.ts';

const targets = [
  { schema: InventorySchema, file: paths.inventorySchema, title: 'grunt-work inventory (version 1)' },
  {
    schema: MechanicsProfileSchema,
    file: path.join(paths.mechanicsDir, 'mechanics.schema.json'),
    title: 'grunt-work Rocket mechanics profile',
  },
  { schema: ResultsFileSchema, file: paths.resultsSchema, title: 'grunt-work engine results (version 1)' },
];

for (const { schema, file, title } of targets) {
  writeFileSync(file, formatJson({ ...z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }), title }));
  console.log(`Wrote ${path.relative(process.cwd(), file)}`);
}
