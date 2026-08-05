/**
 * Recipe photo moderation (recipe photos plan, slice P.4b).
 *
 * Two tripwire zones meet in this file: AI billing, and the decision that lets
 * an image reach storage. Every test here exists because getting it wrong
 * either charges a user for a check the app imposed on them, or stores a photo
 * nothing reviewed, which then becomes public the moment the recipe is
 * published.
 *
 * Collaborators are injected, never `mock.module`, which Bun applies
 * process-wide.
 */

import { describe, test, expect } from 'bun:test';
import {
  moderateRecipePhoto,
  RECIPE_PHOTO_REJECTED_MESSAGE,
} from '../recipe-photo-moderation.service';

interface RecordedUsage {
  endpoint: string;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  totalCostCents: number;
  billingSource?: string;
  usageType?: string;
  metadata?: Record<string, unknown>;
}

function harness(
  options: {
    safeSearch?: unknown;
    review?: {
      isFood: boolean;
      matchesRecipe: boolean;
      isAppropriate: boolean;
    };
    rawContent?: string;
    providerThrows?: boolean;
  } = {},
) {
  const usage: RecordedUsage[] = [];
  let geminiCalls = 0;

  const safeSearch = options.safeSearch ?? {
    approved: true,
    categories: {
      adult: { level: 'VERY_UNLIKELY', blocked: false },
      violence: { level: 'VERY_UNLIKELY', blocked: false },
      racy: { level: 'VERY_UNLIKELY', blocked: false },
      medical: { level: 'VERY_UNLIKELY', blocked: false },
    },
    usage: { imageCount: 1, costCents: 0.15, responseTimeMs: 40 },
  };

  const deps = {
    getModerationProvider: () =>
      ({ moderateImage: async () => safeSearch }) as never,
    getProvider: () =>
      ({
        getCompletion: async () => {
          geminiCalls += 1;
          if (options.providerThrows) throw new Error('model unreachable');
          return {
            content:
              options.rawContent ??
              JSON.stringify(
                options.review ?? {
                  isFood: true,
                  matchesRecipe: true,
                  isAppropriate: true,
                },
              ),
            tokens: {
              prompt: 800,
              completion: 20,
              thinking: 60,
              total: 880,
            },
            provider: 'gemini',
            model: 'gemini-3.5-flash-lite',
          };
        },
      }) as never,
    getUsageRepository: () =>
      ({
        recordUsage: async (entry: RecordedUsage) => {
          usage.push(entry);
        },
      }) as never,
    now: () => 0,
  };

  const run = () =>
    moderateRecipePhoto(
      {
        imageBase64: 'AAAA',
        recipeTitle: 'Weeknight pasta',
        ingredientNames: ['spaghetti', 'tomato'],
        pgUserId: 'user-1',
      },
      deps,
    );

  return { run, usage, geminiCalls: () => geminiCalls };
}

describe('the moderation decision', () => {
  test('accepts a food photo that passes both checks', async () => {
    const { run } = harness();
    expect(await run()).toEqual({ ok: true });
  });

  test('a SafeSearch block short-circuits and never reaches Gemini', async () => {
    // This is the cost assertion as much as the safety one: the cheap
    // deterministic check runs first precisely so blocked content never buys a
    // language-model call.
    const h = harness({
      safeSearch: {
        approved: false,
        categories: {
          adult: { level: 'VERY_LIKELY', blocked: true },
          violence: { level: 'UNLIKELY', blocked: false },
          racy: { level: 'LIKELY', blocked: true },
          medical: { level: 'UNLIKELY', blocked: false },
        },
        rejectionReason: 'Your icon could not be generated: adult content',
        rejectionDetails: 'adult=VERY_LIKELY, racy=LIKELY',
        usage: { imageCount: 1, costCents: 0.15, responseTimeMs: 30 },
      },
    });

    const result = await h.run();
    expect(result.ok).toBe(false);
    expect(h.geminiCalls()).toBe(0);
  });

  test('rejects a photo that is not food', async () => {
    const { run } = harness({
      review: { isFood: false, matchesRecipe: false, isAppropriate: true },
    });
    const result = await run();
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.cause).toBe('not_food');
  });

  test('rejects an inappropriate photo', async () => {
    const { run } = harness({
      review: { isFood: true, matchesRecipe: true, isAppropriate: false },
    });
    const result = await run();
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.cause).toBe('inappropriate');
  });

  test('ACCEPTS food that does not match the recipe', async () => {
    // Soup on a bread recipe is mislabelled, not abusive. Refusing it would be
    // the app second-guessing the cook.
    const { run } = harness({
      review: { isFood: true, matchesRecipe: false, isAppropriate: true },
    });
    expect(await run()).toEqual({ ok: true });
  });
});

describe('failing closed', () => {
  test('an unavailable Vision client is a rejection, not an approval', async () => {
    // The shared provider fails OPEN here: it returns approved:true with every
    // category UNKNOWN and no usage when its client never initialised. That is
    // tolerable for private icons and not for photos that become public on
    // publish, so this service must refuse.
    const { run, geminiCalls } = harness({
      safeSearch: {
        approved: true,
        categories: {
          adult: { level: 'UNKNOWN', blocked: false },
          violence: { level: 'UNKNOWN', blocked: false },
          racy: { level: 'UNKNOWN', blocked: false },
          medical: { level: 'UNKNOWN', blocked: false },
        },
        // no usage: nothing was actually checked
      },
    });

    const result = await run();
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.cause).toBe('moderation_unavailable');
    expect(geminiCalls()).toBe(0);
  });

  test('an unreachable model is a rejection', async () => {
    const { run } = harness({ providerThrows: true });
    const result = await run();
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.cause).toBe('review_failed');
  });

  test('an unparseable verdict is a rejection', async () => {
    const { run } = harness({ rawContent: 'I cannot help with that' });
    const result = await run();
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.cause).toBe('review_failed');
  });
});

describe('rejection copy', () => {
  test('is always the same generic message', async () => {
    for (const options of [
      { review: { isFood: false, matchesRecipe: false, isAppropriate: true } },
      { review: { isFood: true, matchesRecipe: true, isAppropriate: false } },
      { providerThrows: true },
    ]) {
      const result = await harness(options).run();
      expect(result.ok).toBe(false);
      if (!result.ok)
        expect(result.message).toBe(RECIPE_PHOTO_REJECTED_MESSAGE);
    }
  });

  test('never names the category that tripped, nor carries the provider copy', async () => {
    // Telling someone precisely what a filter caught is a bypass guide, and the
    // shared provider's own copy is icon-branded, so it would be wrong here
    // even if the detail were harmless.
    const result = await harness({
      safeSearch: {
        approved: false,
        categories: {
          adult: { level: 'VERY_LIKELY', blocked: true },
          violence: { level: 'UNLIKELY', blocked: false },
          racy: { level: 'UNLIKELY', blocked: false },
          medical: { level: 'UNLIKELY', blocked: false },
        },
        rejectionReason: 'Your icon could not be generated: adult content',
        rejectionDetails: 'adult=VERY_LIKELY',
        usage: { imageCount: 1, costCents: 0.15, responseTimeMs: 20 },
      },
    }).run();

    expect(result.ok).toBe(false);
    if (!result.ok) {
      const message = result.message.toLowerCase();
      expect(message).not.toContain('adult');
      expect(message).not.toContain('icon');
      expect(message).not.toContain('very_likely');
    }
  });
});

describe('billing: moderation never draws the user AI budget', () => {
  test('both usage rows are billing_source free with ZERO token columns', async () => {
    const h = harness();
    await h.run();

    expect(h.usage).toHaveLength(2);
    for (const row of h.usage) {
      expect(row.billingSource).toBe('free');
      // The token columns feed a monthly backstop with NO billing_source
      // filter. Real counts here would let heavy uploading exhaust the user's
      // general AI access, which is this decision's failure mode by another
      // route.
      expect(row.promptTokens).toBe(0);
      expect(row.completionTokens).toBe(0);
      expect(row.totalTokens).toBe(0);
    }
  });

  test('the real token counts are preserved in metadata', async () => {
    // Zeroed columns must not mean lost data: this is what makes a spend
    // dashboard possible once real traffic exists.
    const h = harness();
    await h.run();

    const review = h.usage.find((r) => r.endpoint.endsWith('.review'))!;
    expect(review.metadata?.actualPromptTokens).toBe(800);
    // completion + thinking: thinking bills at the output rate, so omitting it
    // would understate what the platform actually paid.
    expect(review.metadata?.actualCompletionTokens).toBe(80);
    expect(review.metadata?.actualTotalTokens).toBe(880);
  });

  test('records the real cost, so platform spend stays visible', async () => {
    const h = harness();
    await h.run();

    const safeSearch = h.usage.find((r) => r.endpoint.endsWith('.safesearch'))!;
    expect(safeSearch.totalCostCents).toBe(0.15);

    const review = h.usage.find((r) => r.endpoint.endsWith('.review'))!;
    expect(review.totalCostCents).toBeGreaterThan(0);
  });

  test('both rows are marked as vision usage', async () => {
    const h = harness();
    await h.run();
    expect(h.usage.every((r) => r.usageType === 'vision')).toBe(true);
  });

  test('a SafeSearch rejection still records its cost', async () => {
    // A refused photo cost real money to refuse. Not recording it would
    // understate platform spend by exactly the abusive traffic.
    const h = harness({
      safeSearch: {
        approved: false,
        categories: {
          adult: { level: 'VERY_LIKELY', blocked: true },
          violence: { level: 'UNLIKELY', blocked: false },
          racy: { level: 'UNLIKELY', blocked: false },
          medical: { level: 'UNLIKELY', blocked: false },
        },
        usage: { imageCount: 1, costCents: 0.15, responseTimeMs: 20 },
      },
    });
    await h.run();

    expect(h.usage).toHaveLength(1);
    expect(h.usage[0]!.totalCostCents).toBe(0.15);
    expect(h.usage[0]!.billingSource).toBe('free');
  });

  test('never calls a budget or quota check', async () => {
    // The whole point of decision 3: this path must not consult the $5 budget
    // or the token backstop, so a user who has spent their allowance elsewhere
    // can still upload. The service reaches for the BASE provider, and the
    // harness would fail if it tried to construct a tracked one.
    const h = harness();
    expect(await h.run()).toEqual({ ok: true });
    expect(h.usage.every((r) => r.billingSource === 'free')).toBe(true);
  });
});
