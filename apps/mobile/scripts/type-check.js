#!/usr/bin/env node

import { execSync } from 'child_process';

console.log('🔍 TypeScript: Checking types...');

try {
  // Run TypeScript compiler
  execSync('npx tsc --noEmit --pretty', {
    stdio: 'inherit',
    cwd: process.cwd(),
  });

  // If we get here, no errors were found
  console.log('✅ TypeScript: No type errors found!');
  process.exit(0);
} catch (error) {
  // TypeScript found errors
  console.log('\n❌ TypeScript: Found type errors (see above)');

  // Check if these are only the known pre-existing errors
  try {
    const output = execSync('npx tsc --noEmit 2>&1', {
      encoding: 'utf8',
      cwd: process.cwd(),
    });
  } catch (err) {
    const errorOutput = err.stdout || err.message || '';

    // Count error files
    const colorPickerErrors = (errorOutput.match(/ColorPicker\.tsx/g) || [])
      .length;
    const radioSelectorErrors = (errorOutput.match(/RadioSelector\.tsx/g) || [])
      .length;
    const totalErrors = (errorOutput.match(/error TS\d+:/g) || []).length;

    // If only the known errors exist
    if (
      totalErrors === 2 &&
      colorPickerErrors === 1 &&
      radioSelectorErrors === 1
    ) {
      console.log(
        'ℹ️  Note: Only pre-existing errors in ColorPicker and RadioSelector components',
      );
      console.log('✨ All other files pass type checking!');
    }
  }

  process.exit(1);
}
