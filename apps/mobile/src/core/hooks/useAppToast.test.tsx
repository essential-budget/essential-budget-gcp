/**
 * useAppToast stacking: simultaneous toasts must never cover each other.
 * Covers the pure offset math, the document-level re-pack on toast lifecycle
 * events (present packs, dismiss collapses the survivors up), and present()
 * pre-slotting a new toast below everything already open.
 */

import { it, expect, vi, describe, beforeEach, afterEach } from 'vitest';
import { renderHook } from '@testing-library/react';

const { mockPresentIonToast, mockDismissIonToast } = vi.hoisted(() => ({
  mockPresentIonToast: vi.fn(),
  mockDismissIonToast: vi.fn(),
}));

vi.mock('@ionic/react', () => ({
  useIonToast: () => [mockPresentIonToast, mockDismissIonToast],
}));

import {
  useAppToast,
  computeToastStackOffsets,
  APP_TOAST_CSS_CLASS,
  TOAST_STACK_OFFSET_VAR,
} from './useAppToast';

/** A fake open ion-toast overlay whose shadow wrapper reports `height`. */
function mountToast(height: number): HTMLElement {
  const el = document.createElement('ion-toast');
  el.classList.add(APP_TOAST_CSS_CLASS);
  const root = el.attachShadow({ mode: 'open' });
  const wrapper = document.createElement('div');
  wrapper.className = 'toast-wrapper';
  wrapper.getBoundingClientRect = () => ({ height }) as unknown as DOMRect;
  root.appendChild(wrapper);
  document.body.appendChild(el);
  return el;
}

const offsetOf = (el: HTMLElement) =>
  el.style.getPropertyValue(TOAST_STACK_OFFSET_VAR);

const nextFrame = () =>
  new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

beforeEach(() => {
  mockPresentIonToast.mockReset();
  mockDismissIonToast.mockReset();
});

afterEach(() => {
  document
    .querySelectorAll('ion-toast')
    .forEach((el) => el.parentNode?.removeChild(el));
});

describe('computeToastStackOffsets', () => {
  it('stacks each toast below the summed heights above it, plus the gap', () => {
    expect(computeToastStackOffsets([])).toEqual([]);
    expect(computeToastStackOffsets([40])).toEqual([0]);
    expect(computeToastStackOffsets([40, 60, 30])).toEqual([0, 48, 116]);
  });

  it('a zero-height (unmeasurable) toast occupies no slot', () => {
    expect(computeToastStackOffsets([0, 40])).toEqual([0, 0]);
    expect(computeToastStackOffsets([40, 0, 30])).toEqual([0, 48, 48]);
  });
});

describe('stack re-packing on toast lifecycle events', () => {
  it('packs open toasts on present and collapses survivors on dismiss', async () => {
    renderHook(() => useAppToast()); // installs the document listeners

    const first = mountToast(40);
    const second = mountToast(60);
    document.dispatchEvent(
      new CustomEvent('ionToastDidPresent', { bubbles: true }),
    );
    expect(offsetOf(first)).toBe('0px');
    expect(offsetOf(second)).toBe('48px'); // 40 + 8 gap

    // The first toast expires: the survivor slides up into its slot.
    first.remove();
    document.dispatchEvent(
      new CustomEvent('ionToastDidDismiss', { bubbles: true }),
    );
    await nextFrame();
    expect(offsetOf(second)).toBe('0px');
  });

  it('present() opens a new toast pre-slotted below the open ones', () => {
    const { result } = renderHook(() => useAppToast());
    mountToast(40);

    result.current.present({ message: 'second toast' });

    expect(mockPresentIonToast).toHaveBeenCalledTimes(1);
    const options = mockPresentIonToast.mock.calls[0][0];
    expect(options.htmlAttributes.style).toContain(
      `${TOAST_STACK_OFFSET_VAR}: 48px`,
    );
    // The canonical placement still applies.
    expect(options.position).toBe('top');
    expect(options.cssClass).toContain(APP_TOAST_CSS_CLASS);
  });

  it('the first toast opens at the anchor (0px offset)', () => {
    const { result } = renderHook(() => useAppToast());
    result.current.present({ message: 'only toast' });
    const options = mockPresentIonToast.mock.calls[0][0];
    expect(options.htmlAttributes.style).toContain(
      `${TOAST_STACK_OFFSET_VAR}: 0px`,
    );
  });
});
