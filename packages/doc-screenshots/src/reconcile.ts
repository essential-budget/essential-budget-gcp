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

/** Phone + desktop captures in ONE paragraph; the help site lays the two
 * images out side by side (`.learn-screenshot--pair`). */
export function pairedImageMarkdown(shot: Pick<DocShot, 'id' | 'alt'>): string {
  return `${expectedImageMarkdown(shot)} ![The same screen on a computer.](./screenshots/${shot.id}-desktop.png)`;
}

/** The form a fully applied doc carries: paired unless the shot is
 * phone-only. */
export function appliedImageMarkdown(
  shot: Pick<DocShot, 'id' | 'alt' | 'phoneOnly'>,
): string {
  return shot.phoneOnly
    ? expectedImageMarkdown(shot)
    : pairedImageMarkdown(shot);
}

export function reconcileDocShots(input: ReconcileInput): ReconcileEntry[] {
  const captured = new Set(input.capturedIds);
  const manifestIds = new Set(
    input.shots.flatMap((shot) => [
      shot.id,
      `${shot.id}-dark`,
      `${shot.id}-desktop`,
      `${shot.id}-desktop-dark`,
    ]),
  );
  const report: ReconcileEntry[] = [];

  for (const shot of input.shots) {
    const markdown = input.docs[shot.doc] ?? '';
    const matches = findMatchingPlaceholderComments(markdown, shot.match);
    // The paired form is the target; the bare phone image is an acceptable
    // legacy state the apply step upgrades in place.
    const applied =
      markdown.includes(appliedImageMarkdown(shot)) ||
      markdown.includes(expectedImageMarkdown(shot));
    const requiredCaptures = [shot.id, `${shot.id}-dark`];
    if (!shot.phoneOnly) {
      requiredCaptures.push(`${shot.id}-desktop`, `${shot.id}-desktop-dark`);
    }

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
      requiredCaptures.some((id) => !captured.has(id))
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
