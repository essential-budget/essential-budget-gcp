import '@testing-library/jest-dom/vitest';

// jsdom gaps the components rely on. `matchMedia`: the sidebar's useIsMobile
// hook subscribes to it. `ResizeObserver`: Base UI positions popups
// (tooltip, sheet) with floating-ui, which observes the anchor.
if (typeof window !== 'undefined') {
  if (!window.matchMedia) {
    window.matchMedia = (query: string): MediaQueryList => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => undefined,
      removeListener: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => false,
    });
  }
  if (!window.ResizeObserver) {
    window.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
}
