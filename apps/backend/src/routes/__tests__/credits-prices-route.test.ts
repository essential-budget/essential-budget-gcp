/**
 * GET /api/credits/prices - the public pricing endpoint now carries the
 * one-time "500 AI Credits" pack (v2 pricing D8) beside the icon-credit
 * tiers. Pins the response SHAPE the purchase modals consume: the pack's
 * Paddle price id comes from PADDLE_AI_CREDITS_PRICE_ID (test-preload sets
 * pri_ai_500), credits/price from the shared constants, and the formatted
 * price string is the only price representation intended for display.
 */

import { describe, it, expect } from 'bun:test';
import {
  AI_CREDITS_PACK_CREDITS,
  AI_CREDITS_PACK_PRICE_USD,
  CREDIT_TIERS,
} from '@my-eb-app/shared';

const { default: creditsRoutes } = await import('../credits');

describe('GET /prices', () => {
  it('returns the icon tiers plus the AI credit pack with its env price id', async () => {
    const res = await creditsRoutes.request('/prices');
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      tiers: Array<{ priceId: string; credits: number; priceFmt: string }>;
      aiPack: {
        priceId: string;
        credits: number;
        price: number;
        priceFmt: string;
      };
    };

    expect(body.tiers).toHaveLength(CREDIT_TIERS.length);
    expect(body.aiPack).toEqual({
      priceId: 'pri_ai_500',
      credits: AI_CREDITS_PACK_CREDITS,
      price: AI_CREDITS_PACK_PRICE_USD,
      priceFmt: '$6.99',
    });
  });
});
