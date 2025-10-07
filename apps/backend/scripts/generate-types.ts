#!/usr/bin/env bun

import { exec } from 'child_process';
import { promisify } from 'util';

const execAsync = promisify(exec);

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
        -o ./src/db/generated-types.ts
    `);

    if (stderr) {
      console.error('Warnings:', stderr);
    }

    console.log('✅ Types generated successfully');
    if (stdout) {
      console.log(stdout);
    }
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
  main().catch(error => {
    console.error('Fatal error:', error);
    process.exit(1);
  });
}