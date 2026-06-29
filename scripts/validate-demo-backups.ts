/**
 * Validate all 10 demo budget backup JSON files against the strict Zod schema.
 * Run with: bun run scripts/validate-demo-backups.ts
 */

import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { strictBudgetDataSchema } from '../packages/shared/src/schemas/budget-data';

const BACKUPS_DIR = join(
  import.meta.dir,
  '../docs/marketing/video-content-strategy/backups',
);

const files = readdirSync(BACKUPS_DIR)
  .filter((f) => f.endsWith('.json'))
  .sort();

console.log(`Found ${files.length} backup files to validate:\n`);

let passed = 0;
let failed = 0;

for (const file of files) {
  const filePath = join(BACKUPS_DIR, file);
  const raw = readFileSync(filePath, 'utf-8');

  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch (e) {
    console.log(`  FAIL  ${file} — Invalid JSON: ${(e as Error).message}`);
    failed++;
    continue;
  }

  const result = strictBudgetDataSchema.safeParse(data);
  if (result.success) {
    const d = result.data;
    console.log(
      `  PASS  ${file} — ${d.budget.nm} (${d.accounts.length} accounts, ${d.categories.length} categories, ${d.items.length} items)`,
    );
    passed++;
  } else {
    console.log(`  FAIL  ${file} — ${result.error.issues.length} error(s):`);
    for (const issue of result.error.issues) {
      console.log(`         [${issue.path.join('.')}] ${issue.message}`);
    }
    failed++;
  }
}

console.log(
  `\n${passed} passed, ${failed} failed out of ${files.length} files`,
);
process.exit(failed > 0 ? 1 : 0);
