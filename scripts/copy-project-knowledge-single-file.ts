#!/usr/bin/env node

/**
 * Project Knowledge File Combiner for Claude.ai
 *
 * This script concatenates all code and configuration files from a project into a single
 * text file suitable for uploading to Claude.ai Project Knowledge. Each file is prefixed
 * with a header showing its relative path, making it easy for Claude to understand the
 * project structure and locate specific files when answering questions.
 *
 * Features:
 * - Respects .gitignore files throughout the project hierarchy
 * - Excludes binary files, build artifacts, and unnecessary files
 * - Optional code minification to reduce file size
 * - Hierarchical gitignore rule processing (closer rules take precedence)
 * - Supports all standard gitignore patterns (*, **, ?, !, directory-only, etc.)
 * - Comprehensive logging and statistics
 *
 * Usage:
 *   ./copy-project-knowledge-single-file.ts           # Basic usage
 *   ./copy-project-knowledge-single-file.ts --minify  # With light minification
 *
 * Output:
 *   Creates 'project.txt' in the current directory with all project files concatenated.
 *   Each file is prefixed with: // ********** relative/path/to/file.ext **********
 *
 * The resulting file can be uploaded to Claude.ai Project Knowledge to give Claude
 * complete context about your codebase for better assistance with development tasks.
 */

import { readdir, readFile } from 'fs/promises';
import { join, relative, extname, basename, dirname, resolve } from 'path';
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
  'cypress.config.ts',
  'project.txt',
  'index.html',
]);

// GitIgnore pattern interface and cache
interface GitIgnoreRule {
  pattern: string;
  isNegation: boolean;
  isDirectoryOnly: boolean;
  isAbsolute: boolean;
  regex: RegExp;
}

interface GitIgnoreCache {
  [directory: string]: GitIgnoreRule[];
}

const gitignoreCache: GitIgnoreCache = {};

/**
 * Escape a string for use in a regular expression
 */
function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Convert a gitignore pattern to a regular expression
 */
function patternToRegex(pattern: string): RegExp {
  let regexPattern = pattern;

  // Handle ** patterns (zero or more directories)
  regexPattern = regexPattern.replace(/\*\*/g, '§DOUBLESTAR§');

  // Handle * patterns (anything except /)
  regexPattern = regexPattern.replace(/\*/g, '[^/]*');

  // Restore ** patterns
  regexPattern = regexPattern.replace(/§DOUBLESTAR§/g, '.*');

  // Handle ? patterns (single character except /)
  regexPattern = regexPattern.replace(/\?/g, '[^/]');

  // Escape other regex special characters
  regexPattern = regexPattern.replace(/[.+^${}()|[\]\\]/g, '\\$&');

  // If pattern doesn't start with /, it can match anywhere in the path
  if (!pattern.startsWith('/')) {
    regexPattern = '(^|/)' + regexPattern;
  } else {
    regexPattern = '^' + regexPattern.slice(1); // Remove leading /
  }

  // If pattern ends with /, only match directories
  if (pattern.endsWith('/')) {
    regexPattern = regexPattern.slice(0, -1) + '(/|$)';
  } else {
    regexPattern += '(/.*)?$';
  }

  return new RegExp(regexPattern);
}

/**
 * Parse a gitignore file content into rules
 */
function parseGitIgnore(content: string): GitIgnoreRule[] {
  const rules: GitIgnoreRule[] = [];
  const lines = content.split('\n');

  for (let line of lines) {
    line = line.trim();

    // Skip empty lines and comments
    if (!line || line.startsWith('#')) {
      continue;
    }

    let isNegation = false;
    let isDirectoryOnly = false;
    let isAbsolute = false;
    let pattern = line;

    // Handle negation patterns
    if (pattern.startsWith('!')) {
      isNegation = true;
      pattern = pattern.slice(1);
    }

    // Handle directory-only patterns
    if (pattern.endsWith('/')) {
      isDirectoryOnly = true;
    }

    // Handle absolute patterns
    if (pattern.startsWith('/')) {
      isAbsolute = true;
    }

    // Remove trailing slashes for processing
    pattern = pattern.replace(/\/+$/, '');

    try {
      const regex = patternToRegex(line);
      rules.push({
        pattern: line,
        isNegation,
        isDirectoryOnly,
        isAbsolute,
        regex,
      });
    } catch (error) {
      console.warn(`⚠️ Invalid gitignore pattern: ${line}`);
    }
  }

  return rules;
}

/**
 * Read and cache gitignore rules for a directory
 */
async function getGitIgnoreRules(directory: string): Promise<GitIgnoreRule[]> {
  const absoluteDir = resolve(directory);

  if (gitignoreCache[absoluteDir]) {
    return gitignoreCache[absoluteDir];
  }

  const gitignorePath = join(directory, '.gitignore');

  try {
    const content = await readFile(gitignorePath, 'utf8');
    const rules = parseGitIgnore(content);
    gitignoreCache[absoluteDir] = rules;
    console.log(
      `📝 Loaded ${rules.length} gitignore rules from ${relative('.', gitignorePath)}`,
    );
    return rules;
  } catch (error) {
    // No .gitignore file or can't read it
    gitignoreCache[absoluteDir] = [];
    return [];
  }
}

/**
 * Get all applicable gitignore rules for a file path
 */
async function getAllApplicableGitIgnoreRules(
  filePath: string,
): Promise<GitIgnoreRule[]> {
  const allRules: GitIgnoreRule[] = [];
  const absoluteFilePath = resolve(filePath);
  let currentDir = dirname(absoluteFilePath);
  const rootDir = resolve('.');

  // Collect rules from all parent directories up to the root
  while (currentDir.startsWith(rootDir)) {
    const rules = await getGitIgnoreRules(currentDir);
    // Prepend rules so that closer .gitignore files take precedence
    allRules.unshift(...rules);

    if (currentDir === rootDir) {
      break;
    }

    const parentDir = dirname(currentDir);
    if (parentDir === currentDir) {
      break; // Reached filesystem root
    }
    currentDir = parentDir;
  }

  return allRules;
}

/**
 * Check if a file path matches any gitignore rule
 */
async function isGitIgnored(filePath: string): Promise<boolean> {
  const rules = await getAllApplicableGitIgnoreRules(filePath);
  const relativePath = relative('.', filePath).replace(/\\/g, '/');

  let isIgnored = false;

  for (const rule of rules) {
    const matches = rule.regex.test(relativePath);

    if (matches) {
      if (rule.isNegation) {
        isIgnored = false; // Negation rules un-ignore files
      } else {
        isIgnored = true; // Normal rules ignore files
      }
    }
  }

  return isIgnored;
}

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

    // Check if this path should be excluded by hardcoded rules
    if (isPathExcluded(fullPath)) {
      continue;
    }

    // Check if this path is ignored by gitignore rules
    if (await isGitIgnored(fullPath)) {
      console.log(`🚫 Ignored by .gitignore: ${relative('.', fullPath)}`);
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

  console.log('🔍 Starting file discovery with gitignore support...');

  let includedCount = 0;
  let excludedCount = 0;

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
      includedCount++;
    } catch (err) {
      console.warn(`⚠️ Skipped (read error or binary): ${filePath}`);
      excludedCount++;
    }
  }

  output.end(() => {
    console.log('\n📊 Summary:');
    console.log(`✅ Files included: ${includedCount}`);
    console.log(`🚫 Files excluded: ${excludedCount}`);
    console.log(
      `📝 GitIgnore rules loaded from: ${Object.keys(gitignoreCache).length} directories`,
    );
    console.log(
      `✅ Finished writing project.txt${minify ? ' (with light minification)' : ''}`,
    );
  });
}

writeCombinedFile().catch(console.error);
