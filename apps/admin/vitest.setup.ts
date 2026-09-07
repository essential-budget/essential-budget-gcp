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
  // `PointerEvent`: jsdom implements none of the pointer-event API, and Base
  // UI re-dispatches a click as a PointerEvent when a radio or a select item
  // is activated (`utils/dispatchClickWithModifiers`). Without this the
  // constructor throws asynchronously, which surfaces as an unhandled error
  // rather than a failing assertion. MouseEvent already carries everything
  // those handlers read (button, modifier keys, coordinates), so the shim is
  // a MouseEvent that also answers to `instanceof PointerEvent`.
  if (!window.PointerEvent) {
    window.PointerEvent = class PointerEvent extends window.MouseEvent {
      readonly pointerId: number;
      readonly pointerType: string;
      readonly isPrimary: boolean;
      constructor(type: string, init: PointerEventInit = {}) {
        super(type, init);
        this.pointerId = init.pointerId ?? 0;
        this.pointerType = init.pointerType ?? '';
        this.isPrimary = init.isPrimary ?? false;
      }
    } as unknown as typeof window.PointerEvent;
  }
}
