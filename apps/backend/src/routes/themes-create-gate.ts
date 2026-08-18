/**
 * The policy that decides whether a user may create one more theme.
 *
 * Same shape as themes-publish-gate.ts, and for the same reason: its I/O
 * arrives as injected deps so a test can exercise every branch without
 * mock.module (bun test shares one process across files, and mocking the
 * repositories module from a route test has broken unrelated suites before).
 *
 * History: the create route hard-coded THEME_LIMITS.premium with a
 * "TODO: Check user subscription" comment, so every user got the Premium
 * library size and THEME_LIMITS.free was never enforced (D-093).
 */

import { THEME_LIMITS } from '@my-eb-app/shared/schemas/budget-tracker';

/** How many themes a user may keep in their library. */
export function themeLibraryLimit(isPremium: boolean): number {
  return isPremium ? THEME_LIMITS.premium : THEME_LIMITS.free;
}

/** What a refused create should answer with. */
export interface ThemeCreateRefusal {
  status: 400;
  body: {
    error: string;
    code: 'THEME_LIMIT_REACHED';
    limit: number;
    count: number;
  };
}

/** The I/O the create gate needs, injectable so tests need no module mocks. */
export interface ThemeCreateDeps {
  isPremium: (pgUserId: string) => Promise<boolean>;
  themeCount: (pgUserId: string) => Promise<number>;
}

/**
 * Returns null when the user may create another theme, or the refusal to
 * answer with. A free user who is at the free cap is told what Premium raises
 * it to, because that message is what the app shows verbatim
 * ("Failed to save theme: ...").
 */
export async function guardThemeCreate(
  deps: ThemeCreateDeps,
  pgUserId: string,
): Promise<ThemeCreateRefusal | null> {
  const [isPremium, count] = await Promise.all([
    deps.isPremium(pgUserId),
    deps.themeCount(pgUserId),
  ]);
  const limit = themeLibraryLimit(isPremium);
  if (count < limit) return null;

  const upgradeHint = isPremium
    ? ''
    : ` Premium raises the limit to ${THEME_LIMITS.premium}.`;
  return {
    status: 400,
    body: {
      error: `Theme limit reached (${limit}).${upgradeHint}`,
      code: 'THEME_LIMIT_REACHED',
      limit,
      count,
    },
  };
}
