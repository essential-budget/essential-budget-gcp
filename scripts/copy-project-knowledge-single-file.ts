#!/usr/bin/env node

import { readdir, readFile } from 'fs/promises';
import { join, relative, extname, basename } from 'path';
import { createWriteStream } from 'fs';

// Parse command line arguments
const args = process.argv.slice(2);
const minify = args.includes('--minify');

const excludedDirs = new Set([
  '.git',
  '.github',
  '.DS_Store',
  'scripts',
  'node_modules',
  'dist',
  'public',
  'cypress',
  '.vscode',
  '.firebase',
  'seed',
  'docs',
  'android/build',
  'android/app/build',
  'android/.gradle',
  'android/capacitor-cordova-android-plugins',
  'android/app/src/main/res',
  'android/app/src/androidTest',
  'gradlew',
]);

const excludedFiles = new Set([
  'firebase.json',
  'service-account.json',
  'package-lock.json',
  'src/generated/icons/LucideIconMap.tsx',
  'src/generated/icons/LucideIcons.ts',
  'src/firebase-config.js',
]);

// File names or extensions considered binary
const excludedExtensions = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.ico',
  '.bmp',
  '.tiff',
  '.svg',
  '.eot',
  '.woff',
  '.woff2',
  '.ttf',
  '.pdf',
  '.zip',
  '.gz',
  '.tar',
  '.7z',
  '.mp3',
  '.mp4',
  '.mov',
  '.avi',
  '.log',
  '.jar',
]);

// Extensions that should be minified
const minifiableExtensions = new Set(['.js', '.ts', '.tsx', '.jsx', '.json']);

const excludedFilenames = new Set([
  '.DS_Store',
  'TODO.md',
  // '.browserslistrc',
  // '.eslintrc.cjs',
  // '.firebaserc',
  // '.gitignore',
  // '.prettierrc',
  // 'capacitor.config.ts',
  'cypress.config.ts',
  // 'firestore.indexes.json',
  // 'firestore.rules',
  // 'ionic.config.json',
  'project.txt',
  // 'capacitor.config.ts',
  'cypress.config.ts',
  'index.html',
]);

/**
 * Check if a path should be excluded based on containing any excluded directory
 */
function isPathExcluded(filePath: string): boolean {
  let relativePath = relative('.', filePath).replace(/\\/g, '/'); // Normalize path separators

  // Remove leading './' if present
  if (relativePath.startsWith('./')) {
    relativePath = relativePath.slice(2);
  }

  // Check if the path contains any excluded directory
  for (const excludedDir of excludedDirs) {
    if (relativePath.includes(excludedDir)) {
      return true;
    }
  }

  return false;
}

async function* getAllFiles(dir: string): AsyncGenerator<string> {
  const entries = await readdir(dir, { withFileTypes: true });

  for (const entry of entries) {
    const fullPath = join(dir, entry.name);

    // Check if this path should be excluded
    if (isPathExcluded(fullPath)) {
      continue;
    }

    if (entry.isDirectory()) {
      yield* getAllFiles(fullPath);
    } else {
      const ext = extname(entry.name).toLowerCase();
      const base = basename(entry.name);
      const rel = relative('.', fullPath).replace(/^\.\.\//, '');

      if (
        excludedFiles.has(rel) ||
        excludedFilenames.has(base) ||
        excludedExtensions.has(ext)
      ) {
        continue;
      }

      yield fullPath;
    }
  }
}

/**
 * Simple JSON minification
 */
function minifyJSON(content: string): string {
  try {
    return JSON.stringify(JSON.parse(content));
  } catch (e) {
    console.warn(`⚠️ JSON parse error, skipping minification`);
    return content;
  }
}

/**
 * Simple code minification that preserves readability
 */
function minifyCode(content: string): string {
  // Remove comments (both single-line and multi-line)
  let minified = content
    .replace(/\/\/.*$/gm, '') // Remove single-line comments
    .replace(/\/\*[\s\S]*?\*\//g, ''); // Remove multi-line comments

  // Replace multiple spaces with a single space (but preserve indentation)
  minified = minified.replace(/([^\s])\s{2,}([^\s])/g, '$1 $2');

  // Remove trailing whitespace from lines
  minified = minified.replace(/\s+$/gm, '');

  // Remove multiple blank lines
  minified = minified.replace(/\n\s*\n\s*\n/g, '\n\n');

  return minified;
}

async function writeCombinedFile(): Promise<void> {
  const outputFilePath = './project.txt';
  const output = createWriteStream(outputFilePath, { flags: 'w' });

  for await (const filePath of getAllFiles('.')) {
    try {
      let content = await readFile(filePath, 'utf8');
      const relativePath = relative('.', filePath);
      const fileExt = extname(filePath).toLowerCase();

      const header = `// ********** ${relativePath} **********\n`;

      // Minify content if the flag is set
      if (minify && minifiableExtensions.has(fileExt)) {
        if (fileExt === '.json') {
          content = minifyJSON(content);
          console.log(`✅ Included (JSON minified): ${relativePath}`);
        } else {
          content = minifyCode(content);
          console.log(`✅ Included (lightly minified): ${relativePath}`);
        }
      } else {
        console.log(`✅ Included: ${relativePath}`);
      }

      output.write(header);
      output.write(content);
      output.write('\n\n');
    } catch (err) {
      console.warn(`⚠️ Skipped (read error or binary): ${filePath}`);
    }
  }

  output.end(() => {
    console.log(
      `✅ Finished writing project.txt${minify ? ' (with light minification)' : ''}`,
    );
  });
}

writeCombinedFile().catch(console.error);
