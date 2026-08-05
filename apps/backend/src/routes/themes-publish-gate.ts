/**
 * The policy that decides whether a theme may be published.
 *
 * Deliberately a module of its own with no repository, database, or provider
 * imports. Its I/O arrives as injected deps, so a test can exercise every
 * branch without mock.module. That is not only tidier: bun test shares one
 * process across files, so a test that imports the routes module evaluates it
 * (and everything it imports) before any later suite can mock those modules,
 * which is exactly how an earlier version of this gate's test broke
 * sse-publish-gaps.test.ts.
 */

// Rate limited: 10/min at Cloud Armor, 50/month per user at backend
export const THEME_PUBLISH_MONTHLY_LIMIT = 50;

/** What a refused publish should answer with. */
export interface ThemePublishRefusal {
  status: 400 | 403 | 429;
  body: Record<string, unknown>;
}

/** The I/O the publish gate needs, injectable so tests need no module mocks. */
export interface ThemePublishDeps {
  isPremium: (pgUserId: string) => Promise<boolean>;
  monthlyPublishCount: (pgUserId: string) => Promise<number>;
  moderate: (text: string) => Promise<{
    approved: boolean;
    rejectionReason?: string;
    rejectionDetails?: string;
    flaggedCategories?: string[];
    usage?: { api: string; responseTimeMs: number; costCents: number };
  }>;
  recordModerationUsage: (usage: {
    pgUserId: string;
    themeId: string;
    api: string;
    responseTimeMs: number;
    costCents: number;
    approved: boolean;
    flaggedCategories?: string[];
  }) => Promise<void>;
}

/**
 * Everything that has to hold before a theme may be published.
 *
 * PUT and PATCH both publish, and both used to carry their own copy of this
 * block, which is how they drifted: neither checked the subscription even
 * though Community Publishing is sold as a premium feature, and both skipped
 * moderation when the theme was already public.
 *
 * Moderation now runs on EVERY publish request rather than only the first.
 * Today a second publish cannot change the name or description (publishing
 * sets is_revoked, and the revoked guard rejects any content field), so
 * re-moderating costs nothing in practice. That coupling is the only thing
 * that made the old skip safe, and it is not obvious from here, so this does
 * not depend on it.
 *
 * Returns null when the publish may proceed, or the refusal to answer with.
 */
export async function guardThemePublish(
  deps: ThemePublishDeps,
  pgUserId: string,
  themeId: string,
  validated: { nm?: string; desc?: string },
  currentTheme: { nm: string; desc?: string },
): Promise<ThemePublishRefusal | null> {
  // Community Publishing is a premium feature (see PREMIUM_FEATURES), and
  // moderation costs real money per call, so the gate comes first.
  if (!(await deps.isPremium(pgUserId))) {
    console.warn('[Theme] Non-premium user attempted to publish theme:', {
      userId: pgUserId,
      themeId,
    });
    return {
      status: 403,
      body: {
        error: 'Premium subscription required to publish themes',
        code: 'PREMIUM_REQUIRED',
      },
    };
  }

  // Check the monthly publish limit before calling the moderation API
  const monthlyCount = await deps.monthlyPublishCount(pgUserId);
  if (monthlyCount >= THEME_PUBLISH_MONTHLY_LIMIT) {
    console.warn('[Theme] Monthly publish limit exceeded:', {
      userId: pgUserId,
      monthlyCount,
      limit: THEME_PUBLISH_MONTHLY_LIMIT,
    });
    return {
      status: 429,
      body: {
        error: `You have reached the monthly limit of ${THEME_PUBLISH_MONTHLY_LIMIT} theme publications. Please try again next month.`,
        code: 'THEME_PUBLISH_MONTHLY_LIMIT_EXCEEDED',
      },
    };
  }

  const textParts: string[] = [];
  // Use new name if provided, otherwise current name
  textParts.push(`Theme Name: ${validated.nm || currentTheme.nm}`);
  // Use new description if provided, otherwise current description
  if (validated.desc || currentTheme.desc) {
    textParts.push(`Description: ${validated.desc || currentTheme.desc}`);
  }

  const moderationResult = await deps.moderate(textParts.join('\n'));

  if (moderationResult.usage) {
    await deps.recordModerationUsage({
      pgUserId,
      themeId,
      api: moderationResult.usage.api,
      responseTimeMs: moderationResult.usage.responseTimeMs,
      costCents: moderationResult.usage.costCents,
      approved: moderationResult.approved,
      flaggedCategories: moderationResult.flaggedCategories,
    });
  }

  if (!moderationResult.approved) {
    console.warn('[Theme] Moderation rejected theme publish:', {
      themeId,
      reason: moderationResult.rejectionReason,
      categories: moderationResult.flaggedCategories,
    });
    return {
      status: 400,
      body: {
        error: 'Content moderation failed',
        code: 'MODERATION_FAILED',
        rejectionReason: moderationResult.rejectionReason,
        rejectionDetails: moderationResult.rejectionDetails,
        flaggedCategories: moderationResult.flaggedCategories,
      },
    };
  }

  return null;
}
