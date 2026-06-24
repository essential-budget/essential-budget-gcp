/**
 * resolveCommunityGate tests (Plan 2.5 correction): the account-level gate every
 * community chart shows before pooled data. Geo-independent (keys off
 * availableLevels), so switching the geo selector never flips a chart to
 * recruiting.
 */

import { describe, it, expect } from 'vitest';
import type {
  CommunityDashboard,
  ReceiptShareSettings,
  ReceiptShareArea,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { resolveCommunityGate } from './communityGate';

const EMPTY_AREA: ReceiptShareArea = {
  country: null,
  state: null,
  city: null,
  postal: null,
};
const SET_AREA: ReceiptShareArea = {
  country: 'US',
  state: 'ID',
  city: 'Boise',
  postal: '83702',
};

const settings = (
  over: Partial<ReceiptShareSettings>,
): ReceiptShareSettings => ({
  enabled: true,
  decided: true,
  enabledAt: null,
  consentVersion: 1,
  area: SET_AREA,
  ...over,
});

const dash = (over: Partial<CommunityDashboard>): CommunityDashboard => ({
  access: { sharing: true, hasRecentReceipt: true, eligible: true },
  area: SET_AREA,
  level: 'P',
  availableLevels: ['N', 'S', 'C', 'P'],
  areaProgressPercent: null,
  comparisons: [],
  summary: null,
  ...over,
});

describe('resolveCommunityGate', () => {
  it('loading while settings or dashboard are absent', () => {
    expect(
      resolveCommunityGate({
        sharingLoading: true,
        settings: null,
        communityLoading: false,
        dashboard: null,
      }),
    ).toBe('loading');
    expect(
      resolveCommunityGate({
        sharingLoading: false,
        settings: settings({}),
        communityLoading: true,
        dashboard: null,
      }),
    ).toBe('loading');
  });

  it('optin when not sharing', () => {
    expect(
      resolveCommunityGate({
        sharingLoading: false,
        settings: settings({ enabled: false }),
        communityLoading: false,
        dashboard: dash({}),
      }),
    ).toBe('optin');
  });

  it('relock when sharing but no recent legit receipt', () => {
    expect(
      resolveCommunityGate({
        sharingLoading: false,
        settings: settings({}),
        communityLoading: false,
        dashboard: dash({
          access: { sharing: true, hasRecentReceipt: false, eligible: false },
        }),
      }),
    ).toBe('relock');
  });

  it('setarea when eligible but no area set', () => {
    expect(
      resolveCommunityGate({
        sharingLoading: false,
        settings: settings({ area: EMPTY_AREA }),
        communityLoading: false,
        dashboard: dash({}),
      }),
    ).toBe('setarea');
  });

  it('country-only area is treated as a set area (not setarea)', () => {
    // hasReceiptShareArea counts country, so a user who set only their country
    // is past the setarea gate (regression guard for the share-area fix).
    expect(
      resolveCommunityGate({
        sharingLoading: false,
        settings: settings({
          area: { country: 'US', state: null, city: null, postal: null },
        }),
        communityLoading: false,
        dashboard: dash({ availableLevels: [] }),
      }),
    ).toBe('buildarea');
  });

  it('buildarea when eligible but no published data for the products', () => {
    expect(
      resolveCommunityGate({
        sharingLoading: false,
        settings: settings({}),
        communityLoading: false,
        dashboard: dash({ availableLevels: [] }),
      }),
    ).toBe('buildarea');
  });

  it('eligible once any level has published data', () => {
    expect(
      resolveCommunityGate({
        sharingLoading: false,
        settings: settings({}),
        communityLoading: false,
        dashboard: dash({ availableLevels: ['N'] }),
      }),
    ).toBe('eligible');
  });
});
