#!/usr/bin/env node

import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import { BudgetIcons } from '../src/core/features/icons/config/BudgetIcons';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// File paths
const GENERATED_ROOT = './src/core/features/icons/generated';
const INDEX_FILE = './node_modules/lucide-react/dist/esm/icons/index.js';
const LUCIDE_ENUM_FILE = `${GENERATED_ROOT}/LucideIcons.ts`;
const BUDGETING_ENUM_FILE = `${GENERATED_ROOT}/BudgetingIcons.ts`;
const LUCIDE_MAP_FILE = `${GENERATED_ROOT}/LucideIconMap.tsx`;
const BUDGETING_MAP_FILE = `${GENERATED_ROOT}/BudgetingIconMap.tsx`;

interface IconInfo {
  pascal: string;
  original: string;
}

interface GeneratedFile {
  path: string;
  type: 'created' | 'updated';
  itemCount?: number;
}

async function ensureDirectoryExists(filePath: string): Promise<void> {
  const dirname = path.dirname(filePath);
  try {
    await fs.access(dirname);
  } catch {
    await fs.mkdir(dirname, { recursive: true });
  }
}

async function writeFile(
  path: string,
  content: string,
): Promise<'created' | 'updated'> {
  try {
    await fs.access(path);
    await fs.writeFile(path, content);
    return 'updated';
  } catch {
    await fs.writeFile(path, content);
    return 'created';
  }
}

async function generateIcons(): Promise<GeneratedFile[]> {
  const generatedFiles: GeneratedFile[] = [];

  try {
    // Verify index file exists
    try {
      await fs.access(INDEX_FILE);
    } catch {
      console.error(`Index file not found: ${INDEX_FILE}`);
      console.error('Make sure lucide-react is installed in your node_modules');
      process.exit(1);
    }

    // Read package.json to get version
    const packageJson = JSON.parse(
      await fs.readFile('./node_modules/lucide-react/package.json', 'utf-8'),
    );

    // Read and parse the index file
    const indexContent = await fs.readFile(INDEX_FILE, 'utf-8');

    // Extract all export lines
    const exportRegex =
      /export\s*{\s*default\s+as\s+(\w+)\s*}\s*from\s*'\.\/([^']+)\.js'/g;
    const iconNames = Array.from(indexContent.matchAll(exportRegex))
      .map((match) => ({
        pascal: match[1],
        original: match[2],
      }))
      .sort((a, b) => a.pascal.localeCompare(b.pascal));

    if (iconNames.length === 0) {
      console.error('No icons found in the index file');
      process.exit(1);
    }

    // Get unique budgeting icons
    const budgetingIconNames = Array.from(
      new Set(BudgetIcons.map((item) => item.icon)),
    ).sort();

    // Verify all budgeting icons exist in Lucide
    const invalidIcons = budgetingIconNames.filter(
      (icon) => !iconNames.find((n) => n.pascal === icon),
    );
    if (invalidIcons.length > 0) {
      console.error('Invalid budgeting icons found:', invalidIcons.join(', '));
      process.exit(1);
    }

    // Ensure output directories exist
    await Promise.all([
      ensureDirectoryExists(LUCIDE_ENUM_FILE),
      ensureDirectoryExists(BUDGETING_ENUM_FILE),
      ensureDirectoryExists(LUCIDE_MAP_FILE),
      ensureDirectoryExists(BUDGETING_MAP_FILE),
    ]);

    // Generate Lucide enum
    const lucideEnumContent = `/**
 ***************************************************************************
 ***************************************************************************
 * !!!!!!!!!! WARNING !!!!!!!!!!
 * FOR REFERENCE AND NODE SCRIPTS ONLY. DO NOT IMPORT THIS FILE ANYWHERE
 * IN THE REACT PROJECT, OR IT WILL BLOAT THE BUILD FOR NO REASON.
 ***************************************************************************
 ***************************************************************************
 * Enum containing all available Lucide icon names.
 * Auto-generated from lucide-react package v${packageJson.version}.
 * @see https://lucide.dev/icons
 * 
 * @example
 * \`\`\`tsx
 * import { Icon } from '@/components/Icon';
 * import { LucideIcon } from 'lucide-react';
 * import { LucideIcons } from './LucideIcons';
 * 
 * <Icon icon={LucideIcons.${iconNames[0].pascal}} />
 * \`\`\`
 */
export enum LucideIcons {
${iconNames.map((icon) => `  ${icon.pascal} = "${icon.pascal}"`).join(',\n')}
}
`;

    // Generate Budgeting enum
    const budgetingEnumContent = `/**
 * Auto-generated enum of Lucide icons used in budgeting categories.
 * Generated from BudgetingItems array.
 * Do not modify manually - use 'npm run gen-icons' to regenerate.
 * All icons have been validated against the Lucide icon set.
 */
export enum BudgetingIcons {
${budgetingIconNames.map((icon) => `  ${icon} = "${icon}"`).join(',\n')}
}
`;

    // Generate Lucide icon map
    const lucideMapContent = `/**
 ***************************************************************************
 ***************************************************************************
 * !!!!!!!!!! WARNING !!!!!!!!!!
 * FOR REFERENCE AND NODE SCRIPTS ONLY. DO NOT IMPORT THIS FILE ANYWHERE
 * IN THE REACT PROJECT, OR IT WILL BLOAT THE BUILD FOR NO REASON.
 ***************************************************************************
 ***************************************************************************
 * Auto-generated icon map from lucide-react package v${packageJson.version}.
 * @see https://lucide.dev/icons
 */
import { LucideIcon } from 'lucide-react';
import {
${iconNames.map((icon) => `  ${icon.pascal} as L_${icon.pascal},`).join('\n')}
} from 'lucide-react';
import { LucideIcons } from './LucideIcons';

const iconMap = new Map<string, LucideIcon>([
${iconNames.map((icon) => `  [LucideIcons.${icon.pascal}, L_${icon.pascal}],`).join('\n')}
]);

/**
 * Gets the Lucide icon component for a given icon name.
 * @param icon The icon name from LucideIcons enum
 * @returns The corresponding Lucide icon component
 */
export function getLucideIcon(icon: LucideIcons | string): LucideIcon {
  if (typeof icon === 'string') {
    return iconMap.get(icon as LucideIcons) || iconMap.get(LucideIcons.X)!;
  }
  return iconMap.get(icon) || iconMap.get(LucideIcons.X)!;
}
`;

    // Generate budgeting icon map
    const budgetingMapContent = `/**
 * Auto-generated icon map for budgeting-specific icons.
 * Contains only icons used in BudgetingItems.
 * @see BudgetingItems.ts for the source of icons
 */
import { LucideIcon } from 'lucide-react';
import {
${budgetingIconNames.map((icon) => `  ${icon} as L_${icon},`).join('\n')}
  X as L_X,
} from 'lucide-react';
import { BudgetingIcons } from './BudgetingIcons';

const iconMap = new Map<string, LucideIcon>([
${budgetingIconNames
  .map((icon) => `  [BudgetingIcons.${icon}, L_${icon}],`)
  .join('\n')}
]);

/**
 * Gets the Lucide icon component for a given budgeting icon name.
 * @param icon The icon name from BudgetingIcons enum
 * @returns The corresponding Lucide icon component
 */
export function getBudgetingIcon(icon: BudgetingIcons | string): LucideIcon {
  if (typeof icon === 'string') {
    return iconMap.get(icon as BudgetingIcons) || L_X;
  }
  return iconMap.get(icon) || L_X;
}
`;

    // Write all files and track their status
    const writeResults = await Promise.all([
      writeFile(LUCIDE_ENUM_FILE, lucideEnumContent).then((status) => ({
        path: LUCIDE_ENUM_FILE,
        type: status,
        itemCount: iconNames.length,
      })),
      writeFile(BUDGETING_ENUM_FILE, budgetingEnumContent).then((status) => ({
        path: BUDGETING_ENUM_FILE,
        type: status,
        itemCount: budgetingIconNames.length,
      })),
      writeFile(LUCIDE_MAP_FILE, lucideMapContent).then((status) => ({
        path: LUCIDE_MAP_FILE,
        type: status,
        itemCount: iconNames.length,
      })),
      writeFile(BUDGETING_MAP_FILE, budgetingMapContent).then((status) => ({
        path: BUDGETING_MAP_FILE,
        type: status,
        itemCount: budgetingIconNames.length,
      })),
    ]);

    generatedFiles.push(...writeResults);

    // Log version information
    console.log(`\nUsing lucide-react version ${packageJson.version}\n`);

    return generatedFiles;
  } catch (error) {
    if (error instanceof Error) {
      console.error('Error generating files:', error.message);
    } else {
      console.error('An unknown error occurred');
    }
    process.exit(1);
  }
}

// Run the generator
console.log('>>> Running icon generation script');
generateIcons().then((files) => {
  console.log('\nGeneration Summary:');
  console.log('------------------');
  files.forEach((file) => {
    const relativePath = path.relative(process.cwd(), file.path);
    const status = file.type === 'created' ? 'Created' : 'Updated';
    const countInfo = file.itemCount ? ` (${file.itemCount} icons)` : '';
    console.log(`${status}: ${relativePath}${countInfo}`);
  });
  console.log('\nIcon generation complete! ✨');
});
