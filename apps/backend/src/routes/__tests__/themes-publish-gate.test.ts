/**
 * The theme publish gate.
 *
 * Two defects this pins:
 *   - Community Publishing is sold as a premium feature and the icon-set route
 *     enforced it, but the theme routes did not, so a free user could publish
 *     themes. PUT and PATCH both publish, and both carried their own copy of
 *     the block, which is how they drifted apart in the first place.
 *   - Moderation ran only when the theme was not already public. That was safe
 *     only because publishing sets is_revoked and the revoked guard then blocks
 *     content edits, a coupling three files apart. Publishing now always
 *     moderates.
 *
 * The gate takes its I/O as injected deps, so these tests need no module
 * mocking. That matters beyond tidiness: bun test shares one process across
 * files, and an earlier version of this file used mock.module('../../
 * repositories'), which leaked into sse-publish-gaps.test.ts and broke it.
 */

import { describe, it, expect, beforeEach } from 'bun:test';

process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';
process.env.NODE_ENV ||= 'test';

import {
  guardThemePublish,
  type ThemePublishDeps,
} from '../themes-publish-gate';

const PG_USER_ID = '11111111-1111-4111-8111-111111111111';
const THEME_ID = '22222222-2222-4222-8222-222222222222';
const CURRENT = { nm: 'Evening Ledger', desc: 'Warm colors' };

const state = {
  isPremium: true,
  monthlyPublishCount: 0,
  moderationApproved: true,
};
const calls = { isPremium: 0, count: 0, moderate: 0, record: 0 };
const moderatedText: string[] = [];

function deps(): ThemePublishDeps {
  return {
    isPremium: async () => {
      calls.isPremium++;
      return state.isPremium;
    },
    monthlyPublishCount: async () => {
      calls.count++;
      return state.monthlyPublishCount;
    },
    moderate: async (text) => {
      calls.moderate++;
      moderatedText.push(text);
      return {
        approved: state.moderationApproved,
        rejectionReason: state.moderationApproved ? undefined : 'nope',
        flaggedCategories: [],
        usage: { api: 'nl', responseTimeMs: 1, costCents: 0.15 },
      };
    },
    recordModerationUsage: async () => {
      calls.record++;
    },
  };
}

const publish = (validated: { nm?: string; desc?: string } = {}) =>
  guardThemePublish(deps(), PG_USER_ID, THEME_ID, validated, CURRENT);

describe('guardThemePublish', () => {
  beforeEach(() => {
    state.isPremium = true;
    state.monthlyPublishCount = 0;
    state.moderationApproved = true;
    calls.isPremium = 0;
    calls.count = 0;
    calls.moderate = 0;
    calls.record = 0;
    moderatedText.length = 0;
  });

  it('allows a premium user through', async () => {
    expect(await publish()).toBeNull();
  });

  it('refuses a free user with PREMIUM_REQUIRED', async () => {
    state.isPremium = false;

    const refusal = await publish();

    expect(refusal?.status).toBe(403);
    expect(refusal?.body).toMatchObject({ code: 'PREMIUM_REQUIRED' });
  });

  it('does not spend a moderation call on a free user', async () => {
    state.isPremium = false;

    await publish();

    // The gate comes first precisely so the app is not billed for a request
    // it is about to refuse.
    expect(calls.moderate).toBe(0);
    expect(calls.count).toBe(0);
  });

  it('refuses once the monthly publish limit is reached', async () => {
    state.monthlyPublishCount = 50;

    const refusal = await publish();

    expect(refusal?.status).toBe(429);
    expect(refusal?.body).toMatchObject({
      code: 'THEME_PUBLISH_MONTHLY_LIMIT_EXCEEDED',
    });
    expect(calls.moderate).toBe(0);
  });

  it('allows the 50th publish and refuses the 51st', async () => {
    state.monthlyPublishCount = 49;
    expect(await publish()).toBeNull();

    state.monthlyPublishCount = 50;
    expect((await publish())?.status).toBe(429);
  });

  it('refuses content the moderator rejects', async () => {
    state.moderationApproved = false;

    const refusal = await publish();

    expect(refusal?.status).toBe(400);
    expect(refusal?.body).toMatchObject({ code: 'MODERATION_FAILED' });
  });

  it('logs the moderation call so the monthly limit can count it', async () => {
    await publish();

    expect(calls.record).toBe(1);
  });

  it('logs a rejected moderation too, so it still counts', async () => {
    state.moderationApproved = false;

    await publish();

    expect(calls.record).toBe(1);
  });

  it('moderates the current name and description', async () => {
    await publish();

    expect(moderatedText[0]).toBe(
      'Theme Name: Evening Ledger\nDescription: Warm colors',
    );
  });

  it('moderates an incoming name and description over the stored ones', async () => {
    await publish({ nm: 'New Name', desc: 'New words' });

    expect(moderatedText[0]).toBe(
      'Theme Name: New Name\nDescription: New words',
    );
  });

  it('omits the description line when there is none', async () => {
    await guardThemePublish(deps(), PG_USER_ID, THEME_ID, {}, { nm: 'Bare' });

    expect(moderatedText[0]).toBe('Theme Name: Bare');
  });

  it('moderates every publish, with no already-public shortcut', async () => {
    // The gate is not told whether the theme is already public: there is no
    // longer any path that skips moderation.
    await publish();
    await publish();

    expect(calls.moderate).toBe(2);
  });
});
