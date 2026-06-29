#!/usr/bin/env bun

import { exec } from 'child_process';
import { promisify } from 'util';

const execAsync = promisify(exec);

/**
 * Convert a plural type name to singular.
 * Examples: Accounts → Account, Categories → Category, History → History
 */
function toSingular(plural: string): string {
  // Words ending in 'ies' → 'y' (Categories → Category)
  if (plural.endsWith('ies')) {
    return plural.slice(0, -3) + 'y';
  }
  // Words ending in double 's' stay as-is (BudgetAccess, VBudgetAccess)
  if (plural.endsWith('ss')) {
    return plural;
  }
  // Words ending in 'ses' → 's' (Addresses → Address)
  if (plural.endsWith('ses')) {
    return plural.slice(0, -2);
  }
  // Words ending in 'es' after certain patterns (Matches → Match, Boxes → Box)
  if (
    plural.endsWith('ches') ||
    plural.endsWith('shes') ||
    plural.endsWith('xes')
  ) {
    return plural.slice(0, -2);
  }
  // Regular plurals ending in 's' (Accounts → Account, Budgets → Budget)
  if (plural.endsWith('s')) {
    return plural.slice(0, -1);
  }
  // Already singular or mass noun (History)
  return plural;
}

// Pattern for partition tables (e.g., changes_archived_p000, ChangesArchivedP000)
const PARTITION_PATTERN_SNAKE = /_p\d{3}$/;
const PARTITION_PATTERN_PASCAL = /P\d{3}$/;

/**
 * Remove partition table definitions from pg-to-ts output.
 * Partitions are internal PostgreSQL structures, not application tables.
 */
function removePartitionTables(content: string): string {
  const lines = content.split('\n');
  const result: string[] = [];
  let skipUntilClosingBrace = false;
  let braceDepth = 0;

  for (const line of lines) {
    // Check if this is a partition interface definition (export interface ChangesArchivedP000 {)
    const interfaceMatch = line.match(/^export interface (\w+)(Input)? \{/);
    if (interfaceMatch && PARTITION_PATTERN_PASCAL.test(interfaceMatch[1])) {
      skipUntilClosingBrace = true;
      braceDepth = 1;
      continue;
    }

    // Check if this is a partition const definition (const changes_archived_p000 = {)
    const constMatch = line.match(/^const (\w+) = \{/);
    if (constMatch && PARTITION_PATTERN_SNAKE.test(constMatch[1])) {
      skipUntilClosingBrace = true;
      braceDepth = 1;
      continue;
    }

    // Check if this is a partition property in Tables interface (  changes_archived_p000: {)
    const propertyMatch = line.match(/^\s+(\w+): \{/);
    if (propertyMatch && PARTITION_PATTERN_SNAKE.test(propertyMatch[1])) {
      skipUntilClosingBrace = true;
      braceDepth = 1;
      continue;
    }

    // Skip simple partition entries in the tables object (e.g., "  changes_archived_p000,")
    const simpleEntry = line.trim().replace(/,$/, '');
    if (PARTITION_PATTERN_SNAKE.test(simpleEntry)) {
      continue;
    }

    if (skipUntilClosingBrace) {
      braceDepth += (line.match(/\{/g) || []).length;
      braceDepth -= (line.match(/\}/g) || []).length;
      if (braceDepth <= 0) {
        skipUntilClosingBrace = false;
      }
      continue;
    }

    result.push(line);
  }

  return result.join('\n');
}

/**
 * Parse generated types file and dynamically create singular Row aliases.
 */
async function appendSingularAliases() {
  console.log('📝 Adding singular Row type aliases...');

  const filePath = './src/db/types.generated.ts';
  let content = await Bun.file(filePath).text();

  // Remove partition tables from pg-to-ts output
  console.log('🧹 Removing partition table definitions...');
  content = removePartitionTables(content);

  // Find all exported interfaces
  const interfaceRegex = /^export interface (\w+) \{/gm;
  const allTypes = new Set<string>();

  let match;
  while ((match = interfaceRegex.exec(content)) !== null) {
    allTypes.add(match[1]);
  }

  // Separate main types from Input types, filtering out partition tables
  const mainTypes = new Set<string>();
  const inputTypes = new Set<string>();

  // Skip partition tables (e.g., ChangesArchivedP000, ChangesArchivedP001)
  const partitionPattern = /P\d{3}$/;

  for (const typeName of allTypes) {
    if (typeName.endsWith('Input')) {
      inputTypes.add(typeName);
    } else if (!partitionPattern.test(typeName)) {
      mainTypes.add(typeName);
    }
  }

  // Generate aliases for each main type
  const aliases: string[] = [];
  const sortedTypes = Array.from(mainTypes).sort();

  for (const pluralType of sortedTypes) {
    const singularType = toSingular(pluralType);
    aliases.push(`export type ${singularType}Row = ${pluralType};`);

    // Only add RowInput alias if the corresponding Input type exists
    const inputType = `${pluralType}Input`;
    if (inputTypes.has(inputType)) {
      aliases.push(`export type ${singularType}RowInput = ${inputType};`);
    }
    aliases.push('');
  }

  const singularAliases = `

// ============================================================================
// SINGULAR ROW TYPE ALIASES (for cleaner code when working with single rows)
// ============================================================================
// Note: These have "Row" suffix to avoid conflicts with frontend types from @my-eb-app/shared
// - AccountRow = database row type (name, sort_order, etc.)
// - Account (from shared) = API type (nm, sort, etc.)
// Generated dynamically from ${mainTypes.size} database table types.

${aliases.join('\n')}`;

  await Bun.write(filePath, content + singularAliases);
  console.log(`✅ Generated ${mainTypes.size} singular Row type aliases`);
}

// Option 1: Using pg-to-ts
async function generateTypesWithPgToTs() {
  console.log('📝 Generating types with pg-to-ts...');

  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    console.error('❌ DATABASE_URL environment variable is required');
    process.exit(1);
  }

  try {
    const { stdout, stderr } = await execAsync(`
      pg-to-ts generate \
        -c "${databaseUrl}" \
        -o ./src/db/types.generated.ts \
        --type-map '{"tsvector": "string"}'
    `);

    if (stderr) {
      console.error('Warnings:', stderr);
    }

    console.log('✅ Types generated successfully');
    if (stdout) {
      console.log(stdout);
    }

    // Append singular Row type aliases
    await appendSingularAliases();
  } catch (error) {
    console.error('❌ Failed to generate types:', error);
    process.exit(1);
  }
}

// Option 2: Using kysely-codegen
async function generateTypesWithKysely() {
  console.log('📝 Generating types with kysely-codegen...');

  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    console.error('❌ DATABASE_URL environment variable is required');
    process.exit(1);
  }

  try {
    const { stdout, stderr } = await execAsync(`
      kysely-codegen \
        --connection-string "${databaseUrl}" \
        --out-file ./src/db/kysely-types.ts
    `);

    if (stderr) {
      console.error('Warnings:', stderr);
    }

    console.log('✅ Kysely types generated successfully');
    if (stdout) {
      console.log(stdout);
    }
  } catch (error) {
    console.error('❌ Failed to generate Kysely types:', error);
    process.exit(1);
  }
}

// Run type generation based on command line argument
async function main() {
  const generator = process.argv[2] || 'pg-to-ts';

  console.log(`🚀 Starting type generation with ${generator}...\n`);

  if (generator === 'kysely') {
    await generateTypesWithKysely();
  } else {
    await generateTypesWithPgToTs();
  }

  console.log('\n🎉 Type generation completed!');
}

// Run if called directly
if (import.meta.main) {
  main().catch((error) => {
    console.error('Fatal error:', error);
    process.exit(1);
  });
}
