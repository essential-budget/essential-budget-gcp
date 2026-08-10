/**
 * Notifications are delivered in-app and by push. They MUST NOT send email.
 *
 * `notification_prefs` has `push_enabled` and per-type toggles, and
 * `resolveChannelPref` resolves exactly two channels: in-app and push. There
 * is no email channel and therefore **no way for a user to opt in or out of a
 * notification email**. Sending one would be mail nobody agreed to receive,
 * from an address with no unsubscribe path.
 *
 * The two jobs that legitimately send email do so for consequential notices
 * rather than notifications, and are deliberately excluded below:
 * `inactive-account-removal` (starts a legal clock) and `plaid-lapsed-reaper`
 * (warns before bank connections are removed).
 *
 * This is a TRANSITIVE check, not a check of one file's import list. The way
 * this invariant would realistically break is not someone adding `sendEmail`
 * to the digest job, which anyone would question in review, but someone adding
 * email delivery to `notification.repository.ts` or to a loader the job
 * already uses, where the digest job's own imports never change. So the module
 * graph is walked from each entry point and the whole reachable set is
 * asserted.
 */
import { describe, expect, it } from 'bun:test';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';

const SRC = resolve(import.meta.dir, '../..');
const EMAIL_SERVICE = join(SRC, 'services/email.service.ts');

/** Resolve a relative specifier to a real file under src/, or null. */
function resolveLocal(fromFile: string, specifier: string): string | null {
  if (!specifier.startsWith('.')) return null;
  const base = resolve(dirname(fromFile), specifier);
  for (const candidate of [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    join(base, 'index.ts'),
  ]) {
    if (existsSync(candidate) && candidate.endsWith('.ts')) return candidate;
  }
  return null;
}

/** Every local module reachable from `entry`, including `entry` itself. */
function reachableModules(entry: string): Set<string> {
  const seen = new Set<string>();
  const queue = [entry];

  while (queue.length > 0) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);

    const source = readFileSync(file, 'utf8');
    // Static `from '...'` plus dynamic `import('...')`, which the job modules
    // use heavily to keep the database out of import-time side effects.
    const specifiers = [
      ...source.matchAll(/from\s+['"]([^'"]+)['"]/g),
      ...source.matchAll(/import\(\s*['"]([^'"]+)['"]\s*\)/g),
    ].map((match) => match[1]!);

    for (const specifier of specifiers) {
      const resolved = resolveLocal(file, specifier);
      if (resolved) queue.push(resolved);
    }
  }

  return seen;
}

/**
 * Entry points that deliver notifications. None may reach the email service.
 * Listed relative to `src/` so a failure names the module rather than this
 * machine's checkout path.
 */
const NOTIFICATION_ENTRY_POINTS = [
  'jobs/bill-due-digest.job.ts',
  'repositories/notification.repository.ts',
];

describe('notification delivery never sends email', () => {
  it.each(NOTIFICATION_ENTRY_POINTS)(
    '%s cannot reach the email service',
    (relative) => {
      const entry = join(SRC, relative);
      expect(existsSync(entry)).toBe(true);
      const reachable = reachableModules(entry);
      expect(reachable.has(EMAIL_SERVICE)).toBe(false);
    },
  );

  it('walks far enough to be worth trusting', () => {
    // A resolver that silently returned nothing would make every assertion
    // above vacuous, which is the failure mode of this whole approach.
    const reachable = reachableModules(
      join(SRC, NOTIFICATION_ENTRY_POINTS[0]!),
    );
    expect(reachable.size).toBeGreaterThan(5);
    expect(reachable).toContain(
      join(SRC, 'repositories/notification.repository.ts'),
    );
  });

  it('detects the email service when a module genuinely reaches it', () => {
    // The positive control. Without it, the assertions above would still pass
    // if EMAIL_SERVICE pointed at a path that does not exist.
    expect(existsSync(EMAIL_SERVICE)).toBe(true);
    const reachable = reachableModules(
      join(SRC, 'jobs/inactive-account-removal.job.ts'),
    );
    expect(reachable.has(EMAIL_SERVICE)).toBe(true);
  });
});
