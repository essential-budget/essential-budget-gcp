/**
 * useAppToast stacking: simultaneous toasts must never cover each other.
 * Covers the pure offset math, the document-level re-pack on toast lifecycle
 * events (present packs, dismiss collapses the survivors up), and present()
 * pre-slotting a new toast below everything already open.
 *
 * Also the in-app error log capture point: every danger toast through
 * present() is recorded with its FULL message (R1, R5), warning/info/success
 * toasts are not (D3), the app-level logDetail never reaches Ionic, recording
 * writes nothing to storage and sends nothing (R2), and a recorder that throws
 * never stops the toast. The pure logDetail builders are tested in
 * `error-logging/utils/logDetail.test.ts`.
 */

import { it, expect, vi, describe, beforeEach, afterEach } from 'vitest';
import { renderHook } from '@testing-library/react';

const { mockPresentIonToast, mockDismissIonToast, mockRecordError } =
  vi.hoisted(() => ({
    mockPresentIonToast: vi.fn(),
    mockDismissIonToast: vi.fn(),
    mockRecordError: vi.fn(),
  }));

vi.mock('@ionic/react', () => ({
  useIonToast: () => [mockPresentIonToast, mockDismissIonToast],
}));

// The store stays REAL; `recordError` is wrapped so one test can make it
// throw while every other test still records into the real log.
vi.mock(
  '@/core/features/error-logging/store/errorLog.store',
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import('@/core/features/error-logging/store/errorLog.store')
      >();
    mockRecordError.mockImplementation(actual.recordError);
    return { ...actual, recordError: mockRecordError };
  },
);

import {
  useAppToast,
  computeToastStackOffsets,
  APP_TOAST_CSS_CLASS,
  TOAST_MESSAGE_MAX,
  TOAST_STACK_OFFSET_VAR,
} from './useAppToast';
import {
  getErrorLogSnapshot,
  _resetErrorLogForTesting,
} from '@/core/features/error-logging/store/errorLog.store';

/**
 * The shape ApiClient throws on the dominant failure path (an Error carrying
 * the sanitized code). Declared here rather than imported: ApiClient pulls in
 * the Firebase config, and the duck-typed `code` is all the hook reads.
 */
class SanitizedApiError extends Error {
  constructor(
    message: string,
    public code: string,
  ) {
    super(message);
    this.name = 'SanitizedApiError';
  }
}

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
  mockRecordError.mockClear(); // keeps the real implementation, drops the calls
  _resetErrorLogForTesting();
});

afterEach(() => {
  vi.restoreAllMocks();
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

// ============================================================================
// Error log capture (docs/core-platform/features/error-log/client-log.md)
// ============================================================================

/** The options the last toast reached Ionic with. */
const lastIonicOptions = () =>
  mockPresentIonToast.mock.calls.at(-1)![0] as Record<string, unknown>;

describe('error log capture in present()', () => {
  it('presentError records one entry with the full message and a null detail for a string', () => {
    const { result } = renderHook(() => useAppToast());

    result.current.presentError('Invalid input', 'validate form');

    const log = getErrorLogSnapshot();
    expect(log).toHaveLength(1);
    expect(log[0].message).toBe('Failed to validate form: Invalid input');
    expect(log[0].name).toBe('Error');
    expect(log[0].detail).toBeNull();
    expect(log[0].reportedAt).toBeNull();
    expect(lastIonicOptions().message).toBe(
      'Failed to validate form: Invalid input',
    );
    expect(lastIonicOptions().color).toBe('danger');
  });

  it('presentError with an Error records its name and stack as the detail', () => {
    const { result } = renderHook(() => useAppToast());
    const error = new TypeError('boom');

    result.current.presentError(error, 'save');

    const [entry] = getErrorLogSnapshot();
    expect(entry.message).toBe('Failed to save: boom');
    expect(entry.name).toBe('TypeError');
    expect(entry.detail).toBe(error.stack);
    expect(entry.detail).toContain('boom');
  });

  it('keeps the FULL message in the log while the bounded one reaches Ionic (R5)', () => {
    const { result } = renderHook(() => useAppToast());
    const name = 'A'.repeat(60);
    const message = `The budget "${name}" could not be created`;
    expect(message.length).toBeGreaterThan(TOAST_MESSAGE_MAX);

    result.current.presentError(message);

    expect(getErrorLogSnapshot()[0].message).toBe(message);
    const shown = lastIonicOptions().message as string;
    expect(shown).not.toBe(message);
    expect(shown).toContain('…');
    expect(shown.length).toBeLessThanOrEqual(TOAST_MESSAGE_MAX);
  });

  it('presentApiError records the displayed message with the sanitized code in the name and detail', () => {
    const { result } = renderHook(() => useAppToast());

    result.current.presentApiError(
      new SanitizedApiError(
        'Server error. Please try again later.',
        'SERVER_ERROR',
      ),
      'save budget',
    );

    const [entry] = getErrorLogSnapshot();
    expect(entry.message).toBe(
      'Failed to save budget: Server error. Please try again later.',
    );
    expect(entry.name).toBe('SERVER_ERROR');
    expect(entry.detail).toBe('SERVER_ERROR');
    expect(lastIonicOptions().message).toBe(entry.message);
  });

  it('presentApiError records HTTP <status> and the raw message when the error carries a response', () => {
    const { result } = renderHook(() => useAppToast());

    result.current.presentApiError({
      message: 'upstream exploded',
      response: { status: 503, data: {} },
    });

    const [entry] = getErrorLogSnapshot();
    expect(entry.message).toBe('Server error. Please try again later.');
    expect(entry.name).toBe('SERVER_ERROR');
    expect(entry.detail).toBe('SERVER_ERROR\nupstream exploded\nHTTP 503');
  });

  it('any caller presenting a danger toast directly is recorded (message only)', () => {
    const { result } = renderHook(() => useAppToast());

    result.current.present({ message: 'Could not save', color: 'danger' });

    const [entry] = getErrorLogSnapshot();
    expect(entry.message).toBe('Could not save');
    expect(entry.name).toBe('Error');
    expect(entry.detail).toBeNull();
  });

  it('records only string messages (a non-string danger message is shown, not logged)', () => {
    const { result } = renderHook(() => useAppToast());

    result.current.present({
      message: { value: '<b>unsafe</b>' } as unknown as string,
      color: 'danger',
    });

    expect(mockPresentIonToast).toHaveBeenCalledTimes(1);
    expect(getErrorLogSnapshot()).toHaveLength(0);
  });

  it('warning, info, success, version-conflict and offline toasts are NOT recorded (D3)', () => {
    const { result } = renderHook(() => useAppToast());
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);

    result.current.presentWarning('careful');
    result.current.presentInfo('fyi');
    result.current.presentSuccess('done');
    result.current.presentVersionConflict('item');
    expect(result.current.guardOffline()).toBe(true);

    expect(mockPresentIonToast).toHaveBeenCalledTimes(5);
    expect(getErrorLogSnapshot()).toHaveLength(0);
  });

  it('logDetail never reaches presentIonToast', () => {
    const { result } = renderHook(() => useAppToast());

    result.current.present({
      message: 'x',
      color: 'danger',
      logDetail: { name: 'Secret', detail: 'stack' },
    });
    result.current.presentError(new Error('y'));
    result.current.presentApiError(new SanitizedApiError('z', 'CODE'));

    expect(mockPresentIonToast).toHaveBeenCalledTimes(3);
    for (const [options] of mockPresentIonToast.mock.calls) {
      expect(options).not.toHaveProperty('logDetail');
    }
  });

  it('recording makes no request and writes nothing to storage (R2)', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const { result } = renderHook(() => useAppToast());

    result.current.presentError(new Error('local only'));
    result.current.presentApiError(
      new SanitizedApiError('srv', 'SERVER_ERROR'),
    );

    expect(getErrorLogSnapshot()).toHaveLength(2);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(setItem).not.toHaveBeenCalled();
  });

  it('a recorder that throws never stops the toast (logged to the console, toast still presents)', () => {
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    mockRecordError.mockImplementationOnce(() => {
      throw new TypeError('crypto.randomUUID is not a function');
    });
    const { result } = renderHook(() => useAppToast());

    expect(() =>
      result.current.presentError('Invalid input', 'validate form'),
    ).not.toThrow();

    expect(mockRecordError).toHaveBeenCalledTimes(1);
    expect(mockPresentIonToast).toHaveBeenCalledTimes(1);
    expect(lastIonicOptions().message).toBe(
      'Failed to validate form: Invalid input',
    );
    expect(lastIonicOptions().color).toBe('danger');
    expect(getErrorLogSnapshot()).toHaveLength(0);
    expect(consoleError).toHaveBeenCalledWith(
      '[useAppToast] error log recorder failed:',
      expect.any(TypeError),
    );

    // The next danger toast records again: the failure was one call's.
    result.current.presentApiError(new Error('boom'), 'save');
    expect(getErrorLogSnapshot()).toHaveLength(1);
    expect(mockPresentIonToast).toHaveBeenCalledTimes(2);
  });
});

describe('presentVersionConflict copy (R005c)', () => {
  it('is neutral: it says the record changed and never guesses who', () => {
    const { result } = renderHook(() => useAppToast());

    result.current.presentVersionConflict('account');
    expect(lastIonicOptions().message).toBe(
      'This account changed since you opened it. Your changes were not saved.',
    );
    expect(lastIonicOptions().color).toBe('warning');

    result.current.presentVersionConflict();
    expect(lastIonicOptions().message).toBe(
      'This record changed since you opened it. Your changes were not saved.',
    );
    for (const [options] of mockPresentIonToast.mock.calls) {
      expect(String(options.message)).not.toMatch(/someone else|another user/i);
    }
  });
});
