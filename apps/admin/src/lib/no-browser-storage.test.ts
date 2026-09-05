// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  readShippedSources,
  type SourceFile,
} from './test-support/source-files';

// R5: nothing about the signed-in account survives in the browser beyond the
// HttpOnly cookie. This scan fails the build on any shipped source under
// src/ that reaches for browser storage. Test files are not shipped and are
// skipped (the listing lives in test-support/source-files.ts); the patterns
// below are assembled so this file cannot match itself.

const STORAGE_PATTERNS = [
  ['local', 'Storage'],
  ['session', 'Storage'],
  ['document', '.cookie'],
  ['indexed', 'DB'],
].map((parts) => parts.join(''));

export interface StorageHit {
  path: string;
  line: number;
  pattern: string;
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
    const files = readShippedSources();
    expect(files.length).toBeGreaterThan(20);
    expect(
      files.some((f) => f.path.endsWith('components/ui/sidebar.tsx')),
    ).toBe(true);
  });

  it('finds no localStorage, sessionStorage, document.cookie or indexedDB use', () => {
    expect(findBrowserStorageUses(readShippedSources())).toEqual([]);
  });
});
