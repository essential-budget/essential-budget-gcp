#!/usr/bin/env node

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const targetDir = process.argv[2] || '.';

if (!fs.existsSync(targetDir)) {
  console.error(`Error: Directory '${targetDir}' does not exist.`);
  process.exit(1);
}

function getAllFiles(dirPath, arrayOfFiles) {
  const files = fs.readdirSync(dirPath);
  arrayOfFiles = arrayOfFiles || [];

  files.forEach(function (file) {
    const fullPath = path.join(dirPath, file);
    if (fs.statSync(fullPath).isDirectory()) {
      if (
        [
          'node_modules',
          'dist',
          'build',
          '.git',
          '.turbo',
          '.firebase',
        ].includes(file)
      )
        return;
      arrayOfFiles = getAllFiles(fullPath, arrayOfFiles);
    } else {
      arrayOfFiles.push(fullPath);
    }
  });

  return arrayOfFiles;
}

console.log(`Scanning ${targetDir} for unused .ts/.tsx files...`);

const allFiles = getAllFiles(targetDir);

const candidates = allFiles.filter((f) => {
  if (!f.endsWith('.ts') && !f.endsWith('.tsx')) return false;

  // Filter out tests, config files, etc.
  const ignorePatterns = [
    '.test.',
    '.spec.',
    '.d.ts',
    'vite.config',
    'setupTests',
    'cypress',
  ];
  if (ignorePatterns.some((pattern) => f.includes(pattern))) return false;

  return true;
});

console.log(`Found ${candidates.length} candidate files.`);

const unused = [];

candidates.forEach((filePath, index) => {
  const filename = path.basename(filePath);
  const nameNoExt = path.parse(filename).name;

  // Skip common entry points
  const skipNames = ['index', 'main', 'App', 'routes', 'theme', 'global'];
  if (skipNames.includes(nameNoExt)) return;

  if (index > 0 && index % 50 === 0) {
    console.log(`Checked ${index}/${candidates.length} files...`);
  }

  let isUsed = false;

  try {
    // grep returns 0 if found, 1 if not found
    // -r: recursive, -l: files with matches, -F: fixed string, -I: ignore binary
    // --exclude: exclude the file itself from results
    const cmd = `grep -r -l -F -I --exclude="${filename}" "${nameNoExt}" "${targetDir}"`;
    execSync(cmd, { stdio: 'ignore', encoding: 'utf-8' });
    isUsed = true;
  } catch (e) {
    // Exit code 1 means not found (which is what we want for "unused")
    // Exit code 2 is error
    if (e.status !== 1) {
      console.error(`Error checking ${filePath}: ${e.message}`);
    }
  }

  if (!isUsed) {
    const scriptsDir = 'scripts';
    if (fs.existsSync(scriptsDir)) {
      try {
        // Check if the name appears in scripts
        const cmdScripts = `grep -r -l -F -I "${nameNoExt}" "${scriptsDir}"`;
        execSync(cmdScripts, { stdio: 'ignore', encoding: 'utf-8' });
        isUsed = true;
      } catch (e) {
        // Not found in scripts
      }
    }
  }

  if (!isUsed) {
    unused.push(filePath);
  }
});

console.log('\n' + '='.repeat(60));
console.log(`Found ${unused.length} potentially unused files in ${targetDir}:`);
console.log('='.repeat(60));

unused.forEach((f) => {
  console.log(path.relative(process.cwd(), f));
});

console.log('\nNOTE: This is a heuristic search. Verify before deleting!');
