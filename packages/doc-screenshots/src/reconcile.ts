import type { DocShot } from './manifest';
import { findMatchingPlaceholderComments } from './rewrite';

export type ReconcileStatus =
  | 'ok'
  | 'missing-capture'
  | 'missing-placeholder'
  | 'ambiguous'
  | 'orphan';

export interface ReconcileEntry {
  id: string;
  status: ReconcileStatus;
  doc?: string;
}

export interface ReconcileInput {
  shots: readonly DocShot[];
  capturedIds: readonly string[];
  docs: Readonly<Record<string, string>>;
}

export function expectedImageMarkdown(
  shot: Pick<DocShot, 'id' | 'alt'>,
): string {
  return `![${shot.alt}](./screenshots/${shot.id}.png)`;
}

export function reconcileDocShots(input: ReconcileInput): ReconcileEntry[] {
  const captured = new Set(input.capturedIds);
  const manifestIds = new Set(
    input.shots.flatMap((shot) => [shot.id, `${shot.id}-dark`]),
  );
  const report: ReconcileEntry[] = [];

  for (const shot of input.shots) {
    const markdown = input.docs[shot.doc] ?? '';
    const matches = findMatchingPlaceholderComments(markdown, shot.match);
    const applied = markdown.includes(expectedImageMarkdown(shot));

    if (matches.length > 1) {
      report.push({ id: shot.id, doc: shot.doc, status: 'ambiguous' });
    } else if (matches.length === 0 && !applied) {
      report.push({
        id: shot.id,
        doc: shot.doc,
        status: 'missing-placeholder',
      });
    } else if (
      shot.status === 'capturable' &&
      (!captured.has(shot.id) || !captured.has(`${shot.id}-dark`))
    ) {
      report.push({ id: shot.id, doc: shot.doc, status: 'missing-capture' });
    } else {
      report.push({ id: shot.id, doc: shot.doc, status: 'ok' });
    }
  }

  for (const id of captured) {
    if (!manifestIds.has(id)) report.push({ id, status: 'orphan' });
  }

  return report;
}
