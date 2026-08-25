/**
 * task-note-check.ts - refuse a task/fix note whose Files section names a
 * surface those tiers may not touch.
 *
 * `task` and `fix` exist so a one-sitting change does not pay compile + plan
 * review + branch review. That saving is only safe if the entry test is
 * mechanical: a note that names a migration, a route, a schema or a packages/
 * wire file is a milestone wearing a task-note hat. `fix` also refuses
 * published user documentation, because a checker was the layer that caught
 * help pages over-claiming.
 *
 * Usage: bun scripts/dev/task-note-check.ts --kind task|fix <note.md>
 * Exit: 0 allowed, 1 refused, 2 bad usage.
 */
import { readFileSync } from 'node:fs';

export type TaskKind = 'task' | 'fix';

const FORBIDDEN_TASK = [
  {
    label: 'a migration',
    test: /(?:^|\/)migrations(?:\/|$)/i,
  },
  {
    label: 'a route',
    test: /(?:^|\/)routes(?:\/|$)|-routes\./i,
  },
  {
    label: 'a schema',
    test: /(?:^|\/)schemas(?:\/|$)|schema\.(?:ts|js)/i,
  },
  {
    label: 'a packages/ wire file',
    test: /^packages\//,
  },
];

const FORBIDDEN_FIX_EXTRA = [
  {
    label: 'published user documentation',
    test: /docs\/user-documentation\//,
  },
];

/** Paths listed under a Files heading, one per line, ignoring comments. */
export function filesListed(markdown: string): string[] {
  const lines = markdown.split(/\r?\n/);
  const start = lines.findIndex((l) => /^##\s+Files\b/i.test(l));
  if (start === -1) return [];
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => /^##\s/.test(l));
  const body = end === -1 ? rest : rest.slice(0, end);
  return body
    .map((l) => l.replace(/^\s*[-*`]+/, '').trim())
    .filter((l) => l && !l.startsWith('<') && !/^the paths/i.test(l));
}

export function refusalReasons(kind: TaskKind, markdown: string): string[] {
  const paths = filesListed(markdown);
  const rules = [
    ...FORBIDDEN_TASK,
    ...(kind === 'fix' ? FORBIDDEN_FIX_EXTRA : []),
  ];
  const reasons: string[] = [];
  for (const path of paths) {
    for (const rule of rules) {
      if (rule.test.test(path)) {
        reasons.push(`${path} is ${rule.label}, which ${kind} may not touch`);
      }
    }
  }
  return reasons;
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  const kIdx = argv.indexOf('--kind');
  const kind = kIdx === -1 ? '' : argv[kIdx + 1];
  const file = argv.find((a, i) => !a.startsWith('--') && i !== kIdx + 1);
  if ((kind !== 'task' && kind !== 'fix') || !file) {
    console.error(
      'usage: bun scripts/dev/task-note-check.ts --kind task|fix <note.md>',
    );
    process.exit(2);
  }
  const reasons = refusalReasons(kind, readFileSync(file, 'utf8'));
  if (reasons.length === 0) {
    console.log(`task-note-check: ${kind} note allowed`);
    process.exit(0);
  }
  console.error(`task-note-check: ${file} is not a ${kind}`);
  for (const r of reasons) console.error(`  - ${r}`);
  process.exit(1);
}
