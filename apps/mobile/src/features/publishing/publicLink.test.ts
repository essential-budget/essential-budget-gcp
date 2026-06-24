/**
 * publicLink helpers (plan section 8). Covers the pure URL builder and every
 * branch of the share/copy fallback: native share success, user-cancel
 * (AbortError -> 'cancelled', no clipboard fallback), share-error -> clipboard
 * copy, no-share -> clipboard copy, clipboard error -> 'failed', and nothing
 * available -> 'failed'.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { publicUrlForSlug, sharePublicLink } from './publicLink';

const ORIGIN = 'https://app.example.com';

function stubLocation(origin: string | undefined) {
  if (origin === undefined) {
    // Simulate a non-browser window (no location) by clearing the global.
    (globalThis as { window?: unknown }).window = undefined;
    return;
  }
  (globalThis as { window?: unknown }).window = {
    location: { origin },
  } as Window & typeof globalThis;
}

function stubNavigator(over: {
  share?: (d: unknown) => Promise<void>;
  writeText?: (t: string) => Promise<void>;
}) {
  (globalThis as { navigator?: unknown }).navigator = {
    ...(over.share ? { share: over.share } : {}),
    ...(over.writeText ? { clipboard: { writeText: over.writeText } } : {}),
  };
}

afterEach(() => {
  stubLocation(ORIGIN);
  // Reset navigator to an empty object between tests.
  (globalThis as { navigator?: unknown }).navigator = {};
  vi.restoreAllMocks();
});

describe('publicUrlForSlug', () => {
  it('builds the PublishedView route from the window origin, encoding the slug', () => {
    stubLocation(ORIGIN);
    expect(publicUrlForSlug('happy-pancakes-7f3a')).toBe(
      `${ORIGIN}/published/happy-pancakes-7f3a`,
    );
    expect(publicUrlForSlug('a b/c')).toBe(`${ORIGIN}/published/a%20b%2Fc`);
  });

  it('falls back to a relative path when there is no window (SSR-safe)', () => {
    stubLocation(undefined);
    expect(publicUrlForSlug('s')).toBe('/published/s');
  });
});

describe('sharePublicLink', () => {
  it('uses the native share sheet when available and reports "shared"', async () => {
    stubLocation(ORIGIN);
    const share = vi.fn(async () => {});
    stubNavigator({ share });
    const out = await sharePublicLink('Pancakes', 'pancakes-1');
    expect(out).toBe('shared');
    expect(share).toHaveBeenCalledWith({
      title: 'Pancakes',
      url: `${ORIGIN}/published/pancakes-1`,
    });
  });

  it('reports "cancelled" (and does NOT copy) when the user dismisses the share sheet', async () => {
    stubLocation(ORIGIN);
    const share = vi.fn(() =>
      Promise.reject(new DOMException('User cancelled', 'AbortError')),
    );
    const writeText = vi.fn(async () => {});
    stubNavigator({ share, writeText });
    const out = await sharePublicLink('Pancakes', 'pancakes-1');
    expect(out).toBe('cancelled');
    expect(writeText).not.toHaveBeenCalled();
  });

  it('falls back to clipboard copy when share throws a non-abort error', async () => {
    stubLocation(ORIGIN);
    const share = vi.fn(() => Promise.reject(new Error('no target')));
    const writeText = vi.fn(async () => {});
    stubNavigator({ share, writeText });
    const out = await sharePublicLink('Pancakes', 'pancakes-1');
    expect(out).toBe('copied');
    expect(writeText).toHaveBeenCalledWith(`${ORIGIN}/published/pancakes-1`);
  });

  it('copies to clipboard when there is no share API', async () => {
    stubLocation(ORIGIN);
    const writeText = vi.fn(async () => {});
    stubNavigator({ writeText });
    const out = await sharePublicLink('Pancakes', 'pancakes-1');
    expect(out).toBe('copied');
    expect(writeText).toHaveBeenCalledOnce();
  });

  it('reports "failed" when the clipboard write throws', async () => {
    stubLocation(ORIGIN);
    const writeText = vi.fn(() => Promise.reject(new Error('denied')));
    stubNavigator({ writeText });
    expect(await sharePublicLink('Pancakes', 'pancakes-1')).toBe('failed');
  });

  it('reports "failed" when neither share nor clipboard is available', async () => {
    stubLocation(ORIGIN);
    stubNavigator({});
    expect(await sharePublicLink('Pancakes', 'pancakes-1')).toBe('failed');
  });
});
