import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { useIsMobile } from './use-mobile';

type Listener = () => void;

// A matchMedia double whose `matches` can be flipped and whose change
// listeners can be fired, so the subscription path is exercised for real.
function installMatchMedia(initial: boolean) {
  const listeners = new Set<Listener>();
  const state = { matches: initial };
  window.matchMedia = (media: string) =>
    ({
      get matches() {
        return state.matches;
      },
      media,
      onchange: null,
      addListener: () => undefined,
      removeListener: () => undefined,
      addEventListener: (_: string, cb: Listener) => {
        listeners.add(cb);
      },
      removeEventListener: (_: string, cb: Listener) => {
        listeners.delete(cb);
      },
      dispatchEvent: () => false,
    }) as unknown as MediaQueryList;
  return {
    set(matches: boolean) {
      state.matches = matches;
      for (const cb of listeners) cb();
    },
    listeners,
  };
}

const originalMatchMedia = window.matchMedia;

describe('useIsMobile', () => {
  afterEach(() => {
    window.matchMedia = originalMatchMedia;
    vi.restoreAllMocks();
  });

  it('reflects the media query and follows its changes', () => {
    const media = installMatchMedia(false);
    const { result, unmount } = renderHook(() => useIsMobile());
    expect(result.current).toBe(false);
    act(() => media.set(true));
    expect(result.current).toBe(true);
    expect(media.listeners.size).toBe(1);
    unmount();
    expect(media.listeners.size).toBe(0);
  });

  it('assumes desktop on the server', () => {
    installMatchMedia(true);
    function Probe() {
      return <span>{useIsMobile() ? 'mobile' : 'desktop'}</span>;
    }
    expect(renderToString(<Probe />)).toContain('desktop');
  });
});
