/**
 * The theme create gate (D-093).
 *
 * The create route used to apply THEME_LIMITS.premium to everyone with a
 * "TODO: Check user subscription" comment, so THEME_LIMITS.free was dead.
 * These pin the tiered cap. Deps are injected, so no module mocking.
 */

import { describe, it, expect, beforeEach } from 'bun:test';

process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';
process.env.NODE_ENV ||= 'test';

import { THEME_LIMITS } from '@my-eb-app/shared/schemas/budget-tracker';
import {
  guardThemeCreate,
  themeLibraryLimit,
  type ThemeCreateDeps,
} from '../themes-create-gate';

const PG_USER_ID = '11111111-1111-4111-8111-111111111111';

const state = { isPremium: false, count: 0 };
const calls = { isPremium: 0, count: 0 };

function deps(): ThemeCreateDeps {
  return {
    isPremium: async () => {
      calls.isPremium++;
      return state.isPremium;
    },
    themeCount: async () => {
      calls.count++;
      return state.count;
    },
  };
}

const create = () => guardThemeCreate(deps(), PG_USER_ID);

describe('themeLibraryLimit', () => {
  it('is the free cap for free users and the premium cap for premium', () => {
    expect(themeLibraryLimit(false)).toBe(THEME_LIMITS.free);
    expect(themeLibraryLimit(true)).toBe(THEME_LIMITS.premium);
    // The whole point of the gate: the two caps differ.
    expect(THEME_LIMITS.free).toBeLessThan(THEME_LIMITS.premium);
  });
});

describe('guardThemeCreate', () => {
  beforeEach(() => {
    state.isPremium = false;
    state.count = 0;
    calls.isPremium = 0;
    calls.count = 0;
  });

  it('allows a free user below the free cap', async () => {
    state.count = THEME_LIMITS.free - 1;
    expect(await create()).toBeNull();
  });

  it('refuses a free user at the free cap, and says what Premium raises it to', async () => {
    state.count = THEME_LIMITS.free;

    const refusal = await create();

    expect(refusal?.status).toBe(400);
    expect(refusal?.body).toMatchObject({
      code: 'THEME_LIMIT_REACHED',
      limit: THEME_LIMITS.free,
      count: THEME_LIMITS.free,
    });
    expect(refusal?.body.error).toContain(`(${THEME_LIMITS.free})`);
    expect(refusal?.body.error).toContain(`${THEME_LIMITS.premium}`);
  });

  it('lets a premium user past the free cap', async () => {
    state.isPremium = true;
    state.count = THEME_LIMITS.free;
    expect(await create()).toBeNull();
  });

  it('refuses a premium user at the premium cap, without an upgrade hint', async () => {
    state.isPremium = true;
    state.count = THEME_LIMITS.premium;

    const refusal = await create();

    expect(refusal?.status).toBe(400);
    expect(refusal?.body).toMatchObject({
      code: 'THEME_LIMIT_REACHED',
      limit: THEME_LIMITS.premium,
    });
    expect(refusal?.body.error).not.toContain('Premium raises');
  });

  it('asks the subscription exactly once per check', async () => {
    await create();
    expect(calls.isPremium).toBe(1);
    expect(calls.count).toBe(1);
  });
});
