// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// R5: nothing about the signed-in account survives in the browser beyond the
// HttpOnly cookie. This scan fails the build on any shipped source under
// src/ that reaches for browser storage. Test files are not shipped and are
// skipped; the patterns below are assembled so this file cannot match itself.

const SRC_ROOT = fileURLToPath(new URL('..', import.meta.url));
const STORAGE_PATTERNS = [
  ['local', 'Storage'],
  ['session', 'Storage'],
  ['document', '.cookie'],
  ['indexed', 'DB'],
].map((parts) => parts.join(''));

export interface SourceFile {
  path: string;
  content: string;
}

export interface StorageHit {
  path: string;
  line: number;
  pattern: string;
}

function isShippedSource(name: string): boolean {
  return /\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name);
}

function listSourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return listSourceFiles(full);
    return isShippedSource(entry.name) ? [full] : [];
  });
}

/** Pure: every line of every file that mentions a browser-storage API. */
export function findBrowserStorageUses(files: SourceFile[]): StorageHit[] {
  const hits: StorageHit[] = [];
  for (const file of files) {
    file.content.split('\n').forEach((text, index) => {
      for (const pattern of STORAGE_PATTERNS) {
        if (text.includes(pattern)) {
          hits.push({ path: file.path, line: index + 1, pattern });
        }
      }
    });
  }
  return hits;
}

describe('no browser storage in apps/admin/src', () => {
  it('self-check: the scan flags a synthetic offending file', () => {
    const hits = findBrowserStorageUses([
      { path: 'ok.ts', content: 'export const x = 1;\n' },
      {
        path: 'bad.tsx',
        content: `const a = window.${STORAGE_PATTERNS[0]}.getItem('k');\n${STORAGE_PATTERNS[2]} = 'x';\n`,
      },
    ]);
    expect(hits).toEqual([
      { path: 'bad.tsx', line: 1, pattern: STORAGE_PATTERNS[0] },
      { path: 'bad.tsx', line: 2, pattern: STORAGE_PATTERNS[2] },
    ]);
  });

  it('sees the source tree (a scan that reads nothing is not green)', () => {
    const files = listSourceFiles(SRC_ROOT);
    expect(files.length).toBeGreaterThan(20);
    expect(files.some((f) => f.endsWith('components/ui/sidebar.tsx'))).toBe(
      true,
    );
  });

  it('finds no localStorage, sessionStorage, document.cookie or indexedDB use', () => {
    const files = listSourceFiles(SRC_ROOT).map((path) => ({
      path: relative(SRC_ROOT, path),
      content: readFileSync(path, 'utf8'),
    }));
    expect(findBrowserStorageUses(files)).toEqual([]);
  });
});
