#!/usr/bin/env node

import { readFileSync, writeFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';

// Skip auto-increment in CI environments (version should already be set in package.json)
if (process.env.CI || process.env.GITHUB_ACTIONS) {
  console.log('ℹ️  Skipping version increment in CI environment');
  process.exit(0);
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const packageJsonPath = resolve(__dirname, '../package.json');

try {
  // Read package.json
  const packageJson = JSON.parse(readFileSync(packageJsonPath, 'utf-8'));

  // Parse current version
  const versionParts = packageJson.version.split('.');
  const major = parseInt(versionParts[0]);
  const minor = parseInt(versionParts[1]);
  const patch = parseInt(versionParts[2]);

  // Increment patch version
  const newVersion = `${major}.${minor}.${patch + 1}`;

  // Update version in package.json
  packageJson.version = newVersion;

  // Write back to package.json
  writeFileSync(packageJsonPath, JSON.stringify(packageJson, null, 2) + '\n');

  console.log(
    `✅ Version incremented: ${versionParts.join('.')} → ${newVersion}`,
  );

  // Exit with success
  process.exit(0);
} catch (error) {
  console.error('❌ Failed to increment version:', error.message);
  process.exit(1);
}
