#!/usr/bin/env node

import { readdir, copyFile, mkdir, rm, readFile, writeFile } from 'fs/promises';
import { join, basename, relative } from 'path';
import { existsSync } from 'fs';

const excludedDirs = new Set([
  '.git',
  '.github',
  '.DS_Store',
  'scripts',
  'node_modules',
  'dist',
  'public',
  'cypress',
  '.github',
  '.vscode',
  '.firebase',
  'seed',
  'docs',
]);

const excludedFiles = new Set([
  'firebase.json',
  'service-account.json',
  'package-lock.json',
  'src/generated/icons/LucideIconMap.tsx',
  'src/generated/icons/LucideIcons.ts',
  'src/firebase-config.js',
]);

const supportedExtensions = new Set(['.ts', '.tsx', '.scss']);

async function* getAllFiles(dir: string): AsyncGenerator<string> {
  const entries = await readdir(dir, { withFileTypes: true });

  for (const entry of entries) {
    const fullPath = join(dir, entry.name);

    if (entry.isDirectory()) {
      if (!excludedDirs.has(entry.name)) {
        console.log(fullPath);
        yield* getAllFiles(fullPath);
      }
    } else if (!excludedFiles.has(fullPath.replace(/^\.\.\//, ''))) {
      console.log(fullPath);
      yield fullPath;
    }
  }
}

async function addPathComment(
  filePath: string,
  targetPath: string,
): Promise<void> {
  const ext = filePath.substring(filePath.lastIndexOf('.'));

  // Only process supported file types
  if (!supportedExtensions.has(ext)) {
    await copyFile(filePath, targetPath);
    return;
  }

  // Read the original file
  const content = await readFile(filePath, 'utf8');

  // Get relative path, removing 'src/' if it's at the start
  let relativePath = relative('.', filePath);
  if (relativePath.startsWith('src/')) {
    relativePath = relativePath.substring(4);
  }

  // Create path comment
  const pathComment = `// src/${relativePath}\n`;

  // Check if file already has a path comment
  const lines = content.split('\n');
  const fileBasename = basename(filePath);
  const pathCommentRegex = new RegExp(`^\/\/.*${fileBasename}$`);
  const hasPathComment = pathCommentRegex.test(lines[0]);

  // Create new content
  const newContent = hasPathComment
    ? [pathComment, ...lines.slice(1)].join('\n')
    : pathComment + content;

  // Write to target file
  await writeFile(targetPath, newContent);
}

async function copyFiles(): Promise<void> {
  const targetDir = './project-knowledge';

  if (existsSync(targetDir)) {
    await rm(targetDir, { recursive: true });
  }
  await mkdir(targetDir);

  for await (const filePath of getAllFiles('.')) {
    const targetPath = join(targetDir, basename(filePath));
    await addPathComment(filePath, targetPath);
    console.log(`Copied: ${filePath} -> ${targetPath}`);
  }
}

copyFiles().catch(console.error);
