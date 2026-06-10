import { describe, expect, it } from 'vitest';

import {
  NAVIGATE_FALLBACK_URL,
  NAVIGATION_DENYLIST,
  STATIC_CACHE_ROUTES,
} from './sw-cache-config';

/**
 * Pins the caching behavior of the custom service worker to the values the
 * previous generateSW configuration used, so the injectManifest migration
 * (and future edits) cannot silently change what gets cached.
 */

const matchesDenylist = (pathname: string): boolean =>
  NAVIGATION_DENYLIST.some((pattern) => pattern.test(pathname));

const findRoute = (cacheName: string) => {
  const route = STATIC_CACHE_ROUTES.find((r) => r.cacheName === cacheName);
  if (!route) throw new Error(`missing route: ${cacheName}`);
  return route;
};

describe('sw-cache-config', () => {
  it('uses the app shell as navigation fallback', () => {
    expect(NAVIGATE_FALLBACK_URL).toBe('index.html');
  });

  describe('navigation denylist', () => {
    it('excludes API requests from the app-shell fallback', () => {
      expect(matchesDenylist('/api/budgets')).toBe(true);
      expect(matchesDenylist('/api/notifications/123')).toBe(true);
    });

    it('excludes Firebase auth handlers from the app-shell fallback', () => {
      expect(matchesDenylist('/__/auth/handler')).toBe(true);
    });

    it('lets app routes fall back to the app shell', () => {
      expect(matchesDenylist('/')).toBe(false);
      expect(matchesDenylist('/budget/abc')).toBe(false);
      expect(matchesDenylist('/notifications')).toBe(false);
    });
  });

  describe('image cache route', () => {
    const image = findRoute('image-cache');

    it('matches static image extensions', () => {
      for (const url of [
        'https://app.example.com/assets/logo.png',
        'https://app.example.com/icons/icon.svg',
        'https://app.example.com/photo.jpeg',
        'https://app.example.com/photo.jpg',
        'https://app.example.com/anim.gif',
        'https://app.example.com/pic.webp',
        'https://app.example.com/favicon.ico',
      ]) {
        expect(image.urlPattern.test(url)).toBe(true);
      }
    });

    it('never matches API or app resources', () => {
      expect(image.urlPattern.test('https://app.example.com/api/budgets')).toBe(
        false,
      );
      expect(
        image.urlPattern.test('https://app.example.com/assets/index.js'),
      ).toBe(false);
      expect(image.urlPattern.test('https://app.example.com/index.html')).toBe(
        false,
      );
    });

    it('keeps the previous expiration settings', () => {
      expect(image.maxEntries).toBe(50);
      expect(image.maxAgeSeconds).toBe(60 * 60 * 24 * 30);
    });
  });

  describe('font cache route', () => {
    const font = findRoute('font-cache');

    it('matches font extensions', () => {
      for (const url of [
        'https://app.example.com/fonts/roboto.woff',
        'https://app.example.com/fonts/roboto.woff2',
        'https://app.example.com/fonts/roboto.ttf',
        'https://app.example.com/fonts/roboto.eot',
      ]) {
        expect(font.urlPattern.test(url)).toBe(true);
      }
    });

    it('keeps the previous expiration settings', () => {
      expect(font.maxEntries).toBe(20);
      expect(font.maxAgeSeconds).toBe(60 * 60 * 24 * 365);
    });
  });

  it('only caches images and fonts, never API responses', () => {
    expect(STATIC_CACHE_ROUTES).toHaveLength(2);
    for (const route of STATIC_CACHE_ROUTES) {
      expect(
        route.urlPattern.test('https://app.example.com/api/accounts'),
      ).toBe(false);
    }
  });
});
