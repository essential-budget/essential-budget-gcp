/**
 * The photo-first package capture flow (photo-first capture C.2; P8, P11,
 * P14; D1, D2, D10, D13, D14).
 *
 * The camera underneath is a contract here, not a subject: `takeStill` and
 * `decodeFrame` are the two functions the modal hands the flow, and both are
 * fakes a test controls frame by frame. What is under test is the STEP
 * MACHINE: the order of the steps, what each transition needs, what the read
 * prefills, what Next refuses, what the barcode step hands up and when it
 * refuses to, and that the decoder is not asked a single frame before the
 * barcode step. The read itself is stubbed at the product-record client, so a
 * test states what the SERVER answered.
 *
 * `@ionic/react` is stubbed to plain elements (the repo's pattern for form
 * components in jsdom): the unit picker is a <select> whose <option> text is
 * what the person sees, so "labels, not tokens" is a literal assertion.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  render,
  screen,
  fireEvent,
  waitFor,
  act,
} from '@testing-library/react';

const { mockReadPackageFront } = vi.hoisted(() => ({
  mockReadPackageFront: vi.fn(),
}));

vi.mock('../services/productRecord.service', () => ({
  productRecordService: { readPackageFront: mockReadPackageFront },
}));
vi.mock('@ionic/react', () => ({
  IonButton: ({ children, onClick, disabled, ...p }: any) => (
    <button
      type="button"
      data-testid={p['data-testid']}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  ),
  IonIcon: () => <span />,
  IonSpinner: () => <span data-testid="spinner" />,
  IonList: ({ children, ...p }: any) => (
    <div data-testid={p['data-testid']}>{children}</div>
  ),
  IonItem: ({ children }: any) => <div>{children}</div>,
  IonLabel: ({ children }: any) => <div>{children}</div>,
  IonNote: ({ children, ...p }: any) => (
    <span data-testid={p['data-testid']}>{children}</span>
  ),
  IonInput: (p: any) => (
    <input
      aria-label={p['aria-label']}
      data-testid={p['data-testid']}
      data-label={p.label}
      className={p.className}
      value={p.value ?? ''}
      onChange={(e) => p.onIonInput?.({ detail: { value: e.target.value } })}
    />
  ),
  IonSelect: ({ children, onIonChange, value, ...p }: any) => (
    <select
      aria-label={p['aria-label']}
      data-testid={p['data-testid']}
      data-popover-class={p.interfaceOptions?.cssClass ?? ''}
      className={p.className}
      value={value ?? ''}
      onChange={(e) => onIonChange?.({ detail: { value: e.target.value } })}
    >
      {children}
    </select>
  ),
  IonSelectOption: ({ children, value }: any) => (
    <option value={value}>{children}</option>
  ),
}));
vi.mock('ionicons/icons', () => ({ cameraOutline: 'camera' }));

import ReceiptPackageCapture, {
  buildCapture,
  CAPTURE_HINT,
  CONFIRM_LEAD,
  CONFIRM_LEAD_SAVE,
  PACK_COUNT_MIN_MESSAGE,
  PACK_COUNT_NUMBER_MESSAGE,
  packageCountLabel,
  SCAN_TICK_MS,
  SIZE_QUANTITY_NUMBER_MESSAGE,
  UNIT_POPOVER_CLASS,
  type CapturedPackage,
} from './ReceiptPackageCapture';
import {
  PRODUCT_NAME_SIZE_MESSAGE,
  PRODUCT_SIZE_PAIR_MESSAGE,
} from '@my-eb-app/shared/schemas/budget-tracker';

/** A photograph the shared schema accepts (its base64 floor is 100 chars). */
const STILL = { base64: 'S'.repeat(120), mimeType: 'image/jpeg' } as const;
const READ_ID = '4d1a2f7c-6d0e-4b0e-9a1a-2f6f1e0c9b11';
const READ = {
  readId: READ_ID,
  facts: { nm: 'Coke Zero', sizeQuantity: 12, sizeUnit: 'floz', packCount: 12 },
  expiresAt: '2026-08-16T12:00:00.000Z',
};
/** Two DIFFERENT trade items (the same symbols the e2e paints). */
const BARCODE_A = {
  gtin: '00012345000065',
  format: 'ean_13' as const,
  rawValue: '0012345000065',
};
const BARCODE_B = {
  gtin: '00087654000037',
  format: 'upc_a' as const,
  rawValue: '087654000037',
};

const takeStill = vi.fn();
const decodeFrame = vi.fn();
const onRetryDecoder = vi.fn();
const onPackage = vi.fn();
const onDone = vi.fn();

function renderCapture(
  overrides: Partial<React.ComponentProps<typeof ReceiptPackageCapture>> = {},
) {
  const props: React.ComponentProps<typeof ReceiptPackageCapture> = {
    budgetId: 'budget-1',
    ready: true,
    decoderStatus: 'ready',
    onRetryDecoder,
    takeStill,
    decodeFrame,
    packageCount: 0,
    onPackage,
    onDone,
    ...overrides,
  };
  const view = render(<ReceiptPackageCapture {...props} />);
  return {
    ...view,
    rerender: (next: Partial<typeof props>) =>
      view.rerender(<ReceiptPackageCapture {...props} {...next} />),
  };
}

const step = () =>
  screen.getByTestId('camera-scan-capture').getAttribute('data-step');
const hint = () => screen.getByTestId('camera-hint').textContent;

async function click(testId: string) {
  await act(async () => {
    fireEvent.click(screen.getByTestId(testId));
  });
}

async function type(testId: string, value: string) {
  await act(async () => {
    fireEvent.change(screen.getByTestId(testId), { target: { value } });
  });
}

/** Shutter, Use photo, and the read answering: lands on the confirm panel. */
async function photographAndRead() {
  await click('camera-scan-shutter');
  expect(step()).toBe('review');
  await click('camera-scan-use-photo');
  await waitFor(() => expect(step()).toBe('confirm'));
}

/** Let the decode tick fire a few times. */
async function ticks(n = 3) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, SCAN_TICK_MS * n + 50));
  });
}

beforeEach(() => {
  takeStill.mockReset().mockResolvedValue(STILL);
  decodeFrame.mockReset().mockResolvedValue([]);
  onRetryDecoder.mockReset();
  onPackage.mockReset();
  onDone.mockReset();
  mockReadPackageFront.mockReset().mockResolvedValue(READ);
});

// ---------------------------------------------------------------------------
// The order of the steps (P8), and what each one hands on
// ---------------------------------------------------------------------------

describe('the photo-first pass', () => {
  it('goes front -> review -> reading -> confirm -> barcode -> handed, and hands up the capture with the barcode', async () => {
    decodeFrame.mockResolvedValue([BARCODE_A]);
    renderCapture();
    expect(step()).toBe('front');
    expect(hint()).toBe(CAPTURE_HINT.front);
    expect(screen.getByTestId('camera-scan-count').textContent).toBe(
      packageCountLabel(0),
    );

    // The shutter takes ONE still through the camera's own function.
    await click('camera-scan-shutter');
    expect(takeStill).toHaveBeenCalledTimes(1);
    expect(step()).toBe('review');
    expect(hint()).toBe(CAPTURE_HINT.review);
    expect(
      (screen.getByTestId('camera-scan-still') as HTMLImageElement).src,
    ).toBe(`data:${STILL.mimeType};base64,${STILL.base64}`);

    // Use photo sends THAT still to the read, in THIS budget.
    await click('camera-scan-use-photo');
    expect(mockReadPackageFront).toHaveBeenCalledWith('budget-1', STILL);
    await waitFor(() => expect(step()).toBe('confirm'));

    // Prefilled from the read: the name, the size (the unit by its TOKEN in
    // the select's value, shown by its label), and the pack.
    expect(
      (screen.getByTestId('camera-scan-name') as HTMLInputElement).value,
    ).toBe('Coke Zero');
    expect(
      (screen.getByTestId('camera-scan-size-quantity') as HTMLInputElement)
        .value,
    ).toBe('12');
    expect(
      (screen.getByTestId('camera-scan-size-unit') as HTMLSelectElement).value,
    ).toBe('floz');
    expect(
      (screen.getByTestId('camera-scan-pack') as HTMLInputElement).value,
    ).toBe('12');
    expect(screen.getByTestId('camera-scan-lead').textContent).toBe(
      CONFIRM_LEAD.read,
    );
    // Nothing was decoded on the way here.
    expect(decodeFrame).not.toHaveBeenCalled();

    // Next moves to the barcode step, where the decoder is finally asked.
    await click('camera-scan-next');
    expect(step()).toBe('barcode');
    expect(hint()).toBe(CAPTURE_HINT.barcode);
    await waitFor(() => expect(onPackage).toHaveBeenCalledTimes(1), {
      timeout: 4000,
    });

    // THE HAND-OFF: the barcode, and the capture exactly as the request
    // states it: the photograph, the held read's id, the confirmed values,
    // and no provenance of any kind.
    const handed = onPackage.mock.calls[0][0] as CapturedPackage;
    expect(handed).toEqual({
      ...BARCODE_A,
      capture: {
        photoData: STILL,
        readId: READ_ID,
        nm: 'Coke Zero',
        sizeQuantity: 12,
        sizeUnit: 'floz',
        packCount: 12,
      },
    });
    expect(JSON.stringify(handed)).not.toContain('Src');
    expect(step()).toBe('handed');
    expect(hint()).toBe(CAPTURE_HINT.handed);

    // Next package starts over, clean.
    await click('camera-scan-next-package');
    expect(step()).toBe('front');
    expect(screen.queryByTestId('camera-scan-still')).toBeNull();
  }, 15000);

  it('carries an EDITED value as the person typed it, so the server can tell it from the read', async () => {
    decodeFrame.mockResolvedValue([BARCODE_A]);
    renderCapture();
    await photographAndRead();

    await type('camera-scan-name', 'Coca-Cola Zero Sugar');
    await type('camera-scan-pack', '');
    await click('camera-scan-next');
    await waitFor(() => expect(onPackage).toHaveBeenCalledTimes(1), {
      timeout: 4000,
    });
    const { capture } = onPackage.mock.calls[0][0] as CapturedPackage;
    // The typed name replaces the read's; a blanked field is ABSENT (the
    // record keeps what it holds), never null and never ''.
    expect(capture?.nm).toBe('Coca-Cola Zero Sugar');
    expect(capture).not.toHaveProperty('packCount');
    expect(capture?.readId).toBe(READ_ID);
  }, 15000);

  it('never asks the decoder for a frame before the barcode step (P8)', async () => {
    renderCapture();
    // On the shutter, in the review, during the read and on the confirm
    // panel: the tick does not exist, so a frame CANNOT be decoded.
    await ticks();
    await click('camera-scan-shutter');
    await ticks();
    let answerRead: (value: typeof READ) => void = () => {};
    mockReadPackageFront.mockImplementation(
      () =>
        new Promise((resolve) => {
          answerRead = resolve;
        }),
    );
    await click('camera-scan-use-photo');
    expect(step()).toBe('reading');
    await ticks();
    await act(async () => {
      answerRead(READ);
    });
    await waitFor(() => expect(step()).toBe('confirm'));
    await ticks();
    expect(decodeFrame).not.toHaveBeenCalled();

    // And in the barcode step it is asked.
    await click('camera-scan-next');
    await waitFor(() => expect(decodeFrame).toHaveBeenCalled(), {
      timeout: 4000,
    });
  }, 15000);

  it('Retake from the review and from the confirm panel returns to the shutter with nothing kept', async () => {
    renderCapture();
    await click('camera-scan-shutter');
    await click('camera-scan-retake');
    expect(step()).toBe('front');
    expect(mockReadPackageFront).not.toHaveBeenCalled();

    await photographAndRead();
    await click('camera-scan-retake');
    expect(step()).toBe('front');
    // A fresh pass reads again rather than reusing the dropped read.
    await photographAndRead();
    expect(mockReadPackageFront).toHaveBeenCalledTimes(2);
    expect(
      (screen.getByTestId('camera-scan-name') as HTMLInputElement).value,
    ).toBe('Coke Zero');
  }, 15000);

  it('a shutter that fails to capture stays on the shutter', async () => {
    takeStill.mockRejectedValue(new Error('no frame'));
    renderCapture();
    await click('camera-scan-shutter');
    expect(step()).toBe('front');
    expect(mockReadPackageFront).not.toHaveBeenCalled();
  });

  it('is unusable until the preview is up', () => {
    renderCapture({ ready: false });
    expect(hint()).toBe(CAPTURE_HINT.starting);
    expect(
      (screen.getByTestId('camera-scan-shutter') as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(
      (screen.getByTestId('camera-scan-barcode-only') as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Barcode only (D2)
// ---------------------------------------------------------------------------

describe('Barcode only', () => {
  it('reaches the decoder with no photograph and no read, and hands up the bare barcode', async () => {
    decodeFrame.mockResolvedValue([BARCODE_B]);
    renderCapture();
    await click('camera-scan-barcode-only');
    expect(step()).toBe('barcode');
    expect(takeStill).not.toHaveBeenCalled();
    expect(mockReadPackageFront).not.toHaveBeenCalled();

    await waitFor(() => expect(onPackage).toHaveBeenCalledTimes(1), {
      timeout: 4000,
    });
    expect(onPackage).toHaveBeenCalledWith(BARCODE_B);
    expect(onPackage.mock.calls[0][0]).not.toHaveProperty('capture');
    expect(step()).toBe('handed');
  }, 15000);

  it('Back returns to the shutter', async () => {
    renderCapture();
    await click('camera-scan-barcode-only');
    expect(screen.getByTestId('camera-scan-retake').textContent).toBe('Back');
    await click('camera-scan-retake');
    expect(step()).toBe('front');
  });
});

// ---------------------------------------------------------------------------
// The barcode step's decoder (P8) and its one refusal (P14)
// ---------------------------------------------------------------------------

describe('the barcode step', () => {
  it('accepts the first barcode and stops asking for frames', async () => {
    decodeFrame.mockResolvedValue([BARCODE_A]);
    renderCapture();
    await click('camera-scan-barcode-only');
    await waitFor(() => expect(onPackage).toHaveBeenCalledTimes(1), {
      timeout: 4000,
    });
    const decodesAtHandOff = decodeFrame.mock.calls.length;
    await ticks();
    // One package is ONE hand-off, however many frames it stays in front of
    // the lens for: the step has moved on and the tick with it.
    expect(decodeFrame.mock.calls.length).toBe(decodesAtHandOff);
    expect(onPackage).toHaveBeenCalledTimes(1);
  }, 15000);

  it('a decode that fails, or a frame with nothing on it, costs one tick and not the step', async () => {
    decodeFrame
      .mockRejectedValueOnce(new Error('detect failed'))
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce([])
      .mockResolvedValue([BARCODE_A]);
    renderCapture();
    await click('camera-scan-barcode-only');
    await waitFor(() => expect(onPackage).toHaveBeenCalledWith(BARCODE_A), {
      timeout: 6000,
    });
  }, 15000);

  it('Scan again (P14 as amended): photograph, confirm, SAVE - no barcode step, nothing decoded', async () => {
    // The session was opened for ONE known product: the barcode is the row's
    // own. So there is no Barcode only, no package count, and after the
    // confirm panel the button is Save: it hands the row's key up with the
    // capture and ends the session in the one tap.
    mockReadPackageFront.mockResolvedValue(READ);
    decodeFrame.mockResolvedValue([BARCODE_B]);
    renderCapture({ expectedGtin: BARCODE_A.gtin });
    expect(screen.queryByTestId('camera-scan-barcode-only')).toBeNull();
    expect(screen.queryByTestId('camera-scan-count')).toBeNull();

    await click('camera-scan-shutter');
    await click('camera-scan-use-photo');
    await waitFor(() => expect(step()).toBe('confirm'));
    expect(screen.getByTestId('camera-scan-lead').textContent).toBe(
      CONFIRM_LEAD_SAVE.read,
    );
    expect(screen.getByTestId('camera-scan-next').textContent).toBe('Save');

    await click('camera-scan-next');
    // Handed up: the ROW's barcode (never a decoded one), with the capture
    // exactly as the request states it; then Done, in the same tap.
    expect(onPackage).toHaveBeenCalledTimes(1);
    expect(onPackage.mock.calls[0][0]).toEqual({
      gtin: BARCODE_A.gtin,
      capture: {
        photoData: STILL,
        readId: READ_ID,
        nm: 'Coke Zero',
        sizeQuantity: 12,
        sizeUnit: 'floz',
        packCount: 12,
      },
    });
    expect(onDone).toHaveBeenCalledTimes(1);
    // The decoder was never asked: a frame with another product's barcode in
    // it (the one on the canvas) could not have changed anything.
    await ticks();
    expect(decodeFrame).not.toHaveBeenCalled();
  }, 15000);

  it('Scan again: a failed read still saves the photograph with typed values, and the leads say save', async () => {
    mockReadPackageFront.mockRejectedValue(new Error('offline'));
    renderCapture({ expectedGtin: BARCODE_A.gtin });
    await click('camera-scan-shutter');
    await click('camera-scan-use-photo');
    await waitFor(() => expect(step()).toBe('read-failed'));
    await click('camera-scan-continue');
    expect(screen.getByTestId('camera-scan-lead').textContent).toBe(
      CONFIRM_LEAD_SAVE.noRead,
    );
    await type('camera-scan-name', 'Mystery cereal');
    await click('camera-scan-next');
    expect(onPackage.mock.calls[0][0]).toEqual({
      gtin: BARCODE_A.gtin,
      capture: { photoData: STILL, nm: 'Mystery cereal' },
    });
    expect(onDone).toHaveBeenCalledTimes(1);
  }, 15000);

  it('Scan again: a value the schema refuses stays on the panel, and nothing is saved', async () => {
    mockReadPackageFront.mockResolvedValue(READ);
    renderCapture({ expectedGtin: BARCODE_A.gtin });
    await click('camera-scan-shutter');
    await click('camera-scan-use-photo');
    await waitFor(() => expect(step()).toBe('confirm'));
    await type('camera-scan-name', 'Coke Zero 12 fl oz');
    await click('camera-scan-next');
    expect(step()).toBe('confirm');
    expect(screen.getByTestId('camera-scan-validation').textContent).toBe(
      PRODUCT_NAME_SIZE_MESSAGE,
    );
    expect(onPackage).not.toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();
  }, 15000);

  it('shows the decoder’s own state and offers Try again when it could not load', async () => {
    const view = renderCapture({ decoderStatus: 'loading' });
    await click('camera-scan-barcode-only');
    expect(hint()).toBe(CAPTURE_HINT.decoderLoading);
    // Not asked a frame while loading.
    await ticks();
    expect(decodeFrame).not.toHaveBeenCalled();

    view.rerender({ decoderStatus: 'error' });
    expect(hint()).toBe(CAPTURE_HINT.decoderError);
    await click('camera-scan-retry');
    expect(onRetryDecoder).toHaveBeenCalledTimes(1);

    view.rerender({ decoderStatus: 'ready' });
    await waitFor(() => expect(decodeFrame).toHaveBeenCalled(), {
      timeout: 4000,
    });
  }, 15000);

  it('clears its tick when it unmounts, rather than decoding on for the life of the provider', async () => {
    decodeFrame.mockResolvedValue([]);
    const view = renderCapture();
    await click('camera-scan-barcode-only');
    await waitFor(() => expect(decodeFrame).toHaveBeenCalled(), {
      timeout: 4000,
    });
    view.unmount();
    const decodesAtUnmount = decodeFrame.mock.calls.length;
    await new Promise((r) => setTimeout(r, SCAN_TICK_MS * 3 + 50));
    expect(decodeFrame.mock.calls.length).toBe(decodesAtUnmount);
  }, 15000);
});

// ---------------------------------------------------------------------------
// A failed read (P8): Try again, or Continue without details
// ---------------------------------------------------------------------------

describe('a failed read', () => {
  it('offers Try again, which reads the same photograph again', async () => {
    mockReadPackageFront
      .mockRejectedValueOnce(new Error('Server error. Please try again later.'))
      .mockResolvedValue(READ);
    renderCapture();
    await click('camera-scan-shutter');
    await click('camera-scan-use-photo');
    await waitFor(() => expect(step()).toBe('read-failed'));
    // A generic failure is "could not be read", not the transport's words.
    expect(hint()).toBe(CAPTURE_HINT.readFailed);
    // The photograph is still there to be read again.
    expect(screen.getByTestId('camera-scan-still')).toBeTruthy();

    await click('camera-scan-try-again');
    await waitFor(() => expect(step()).toBe('confirm'));
    expect(mockReadPackageFront).toHaveBeenCalledTimes(2);
    expect(mockReadPackageFront.mock.calls[1]).toEqual(['budget-1', STILL]);
    expect(
      (screen.getByTestId('camera-scan-name') as HTMLInputElement).value,
    ).toBe('Coke Zero');
  }, 15000);

  it('Continue without details keeps the photograph, drops the read, and hands off a capture with no readId', async () => {
    mockReadPackageFront.mockRejectedValue(new Error('offline'));
    decodeFrame.mockResolvedValue([BARCODE_A]);
    renderCapture();
    await click('camera-scan-shutter');
    await click('camera-scan-use-photo');
    await waitFor(() => expect(step()).toBe('read-failed'));

    await click('camera-scan-continue');
    expect(step()).toBe('confirm');
    // Empty fields: nothing was read, so nothing is prefilled, and the panel
    // says so rather than introducing an empty form as "what was read".
    expect(
      (screen.getByTestId('camera-scan-name') as HTMLInputElement).value,
    ).toBe('');
    expect(screen.getByTestId('camera-scan-lead').textContent).toBe(
      CONFIRM_LEAD.noRead,
    );
    await type('camera-scan-name', 'Mystery cereal');
    await click('camera-scan-next');
    await waitFor(() => expect(onPackage).toHaveBeenCalledTimes(1), {
      timeout: 4000,
    });
    // The photograph rides (it replaces, D3) and the name is typed; with no
    // read id, the server can only ever call it `typed`.
    expect(onPackage.mock.calls[0][0].capture).toEqual({
      photoData: STILL,
      nm: 'Mystery cereal',
    });
  }, 15000);

  it('offers Retake, which goes back to the shutter without reading again', async () => {
    // A front too blurry to read is retaken, not retried: the shutter is one
    // tap away from the failed read, not two through Continue without details.
    mockReadPackageFront.mockRejectedValue(new Error('offline'));
    renderCapture();
    await click('camera-scan-shutter');
    await click('camera-scan-use-photo');
    await waitFor(() => expect(step()).toBe('read-failed'));

    await click('camera-scan-failed-retake');
    expect(step()).toBe('front');
    expect(screen.getByTestId('camera-scan-shutter')).toBeTruthy();
    expect(screen.queryByTestId('camera-scan-still')).toBeNull();
    expect(mockReadPackageFront).toHaveBeenCalledTimes(1);
  });

  it('shows a rate limit in the server’s own words (the daily cap, or a spent AI budget)', async () => {
    const limited = Object.assign(
      new Error('Too many package photos today. Please try again tomorrow.'),
      { code: 'RATE_LIMITED' },
    );
    mockReadPackageFront.mockRejectedValue(limited);
    renderCapture();
    await click('camera-scan-shutter');
    await click('camera-scan-use-photo');
    await waitFor(() => expect(step()).toBe('read-failed'));
    expect(hint()).toBe(
      'Too many package photos today. Please try again tomorrow.',
    );
  });

  it('drops a read that answers after the session closed under it', async () => {
    // The X above this component is the one way out of `reading`; the
    // provider then renders the camera closed and this component unmounts. A
    // read answering into that must set nothing and prefill nothing.
    let answerRead: (value: typeof READ) => void = () => {};
    mockReadPackageFront.mockImplementation(
      () =>
        new Promise((resolve) => {
          answerRead = resolve;
        }),
    );
    const view = renderCapture();
    await click('camera-scan-shutter');
    await click('camera-scan-use-photo');
    expect(step()).toBe('reading');
    view.unmount();
    await act(async () => {
      answerRead(READ);
      await Promise.resolve();
    });
    // Nothing to see, and nothing thrown: the answer was dropped.
    expect(screen.queryByTestId('camera-scan-capture')).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// The confirm panel (D13, D14): labels, the unit picker, validation
// ---------------------------------------------------------------------------

describe('the confirm panel', () => {
  it('labels the facts Name / Size / Pack, and shows units by their human labels, never their tokens', async () => {
    renderCapture();
    await photographAndRead();
    expect(
      screen.getByTestId('camera-scan-name').getAttribute('data-label'),
    ).toBe('Name');
    expect(
      screen
        .getByTestId('camera-scan-size-quantity')
        .getAttribute('data-label'),
    ).toBe('Size');
    expect(
      screen.getByTestId('camera-scan-pack').getAttribute('data-label'),
    ).toBe('Pack');
    const options = Array.from(
      (screen.getByTestId('camera-scan-size-unit') as HTMLSelectElement)
        .options,
    );
    const texts = options.map((o) => o.textContent);
    expect(texts).toContain('fl oz');
    expect(texts).not.toContain('floz');
    // Every measure token is offered, and the count class is not: a count is
    // the pack.
    expect(options.map((o) => o.value)).toEqual(
      expect.arrayContaining([
        'oz',
        'lb',
        'g',
        'kg',
        'floz',
        'pt',
        'qt',
        'gal',
        'ml',
        'l',
      ]),
    );
    expect(options.map((o) => o.value)).not.toContain('ea');
    // Its popover is named, so the stylesheet can lift it above the camera
    // (Ionic sets overlay z-index inline, below the camera's 100000).
    expect(
      screen
        .getByTestId('camera-scan-size-unit')
        .getAttribute('data-popover-class'),
    ).toBe(UNIT_POPOVER_CLASS);
  }, 15000);

  it('refuses a name carrying a size before Next, inline, and lets a fixed one through', async () => {
    decodeFrame.mockResolvedValue([BARCODE_A]);
    renderCapture();
    await photographAndRead();
    await type('camera-scan-name', 'Coke Zero 12 oz');
    await click('camera-scan-next');
    expect(step()).toBe('confirm');
    expect(screen.getByTestId('camera-scan-validation').textContent).toBe(
      PRODUCT_NAME_SIZE_MESSAGE,
    );
    expect(screen.getByTestId('camera-scan-name').className).toContain(
      'ion-invalid',
    );
    expect(onPackage).not.toHaveBeenCalled();

    // Typing in the field clears its message; a good name goes through.
    await type('camera-scan-name', 'Coke Zero');
    expect(screen.queryByTestId('camera-scan-validation')).toBeNull();
    await click('camera-scan-next');
    expect(step()).toBe('barcode');
  }, 15000);

  it('refuses a quantity without a unit, a unit without a quantity, and a pack of one', async () => {
    renderCapture();
    await photographAndRead();
    // Quantity, no unit.
    await type('camera-scan-size-unit', '');
    await click('camera-scan-next');
    expect(screen.getByTestId('camera-scan-validation').textContent).toBe(
      PRODUCT_SIZE_PAIR_MESSAGE,
    );
    expect(step()).toBe('confirm');
    // Unit, no quantity.
    await type('camera-scan-size-unit', 'floz');
    await type('camera-scan-size-quantity', '');
    await click('camera-scan-next');
    expect(screen.getByTestId('camera-scan-validation').textContent).toBe(
      PRODUCT_SIZE_PAIR_MESSAGE,
    );
    // Neither is fine; a pack of one is not.
    await type('camera-scan-size-unit', '');
    await type('camera-scan-pack', '1');
    await click('camera-scan-next');
    expect(step()).toBe('confirm');
    expect(screen.getByTestId('camera-scan-pack').className).toContain(
      'ion-invalid',
    );
    await type('camera-scan-pack', '');
    await click('camera-scan-next');
    expect(step()).toBe('barcode');
  }, 15000);

  it('says so plainly when a size or a pack is not a number', async () => {
    renderCapture();
    await photographAndRead();
    await type('camera-scan-size-quantity', 'twelve');
    await click('camera-scan-next');
    expect(screen.getByTestId('camera-scan-validation').textContent).toBe(
      SIZE_QUANTITY_NUMBER_MESSAGE,
    );
    await type('camera-scan-size-quantity', '12');
    await type('camera-scan-pack', '2.5');
    await click('camera-scan-next');
    expect(screen.getByTestId('camera-scan-validation').textContent).toBe(
      PACK_COUNT_NUMBER_MESSAGE,
    );
  }, 15000);

  it('says when the read found nothing, rather than introducing an empty form as "what was read"', async () => {
    // The parse stub, and any plain or unreadable front, answers a held read
    // with every fact null; the read id is still there for the write.
    mockReadPackageFront.mockResolvedValue({
      ...READ,
      facts: { nm: null, sizeQuantity: null, sizeUnit: null, packCount: null },
    });
    decodeFrame.mockResolvedValue([BARCODE_A]);
    renderCapture();
    await photographAndRead();
    expect(screen.getByTestId('camera-scan-lead').textContent).toBe(
      CONFIRM_LEAD.nothingRead,
    );
    expect(
      (screen.getByTestId('camera-scan-name') as HTMLInputElement).value,
    ).toBe('');
    await click('camera-scan-next');
    await waitFor(() => expect(onPackage).toHaveBeenCalledTimes(1), {
      timeout: 4000,
    });
    // The read id rides even though nothing was read: the server compares
    // and finds every typed value differs from null, so `typed`, itself.
    expect(onPackage.mock.calls[0][0].capture).toEqual({
      photoData: STILL,
      readId: READ_ID,
    });
  }, 15000);

  it('has no count chip: it is a page of its own over the preview (D10)', async () => {
    renderCapture();
    await photographAndRead();
    expect(screen.getByTestId('camera-scan-confirm')).toBeTruthy();
    expect(screen.queryByTestId('camera-scan-count')).toBeNull();
    expect(screen.queryByTestId('camera-hint')).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// The session's enders and the chip
// ---------------------------------------------------------------------------

describe('Done and the chip', () => {
  it('reads Cancel until a package is captured, then Done, and both call onDone', async () => {
    const view = renderCapture();
    expect(screen.getByTestId('camera-scan-done').textContent).toBe('Cancel');
    await click('camera-scan-done');
    expect(onDone).toHaveBeenCalledTimes(1);

    view.rerender({ packageCount: 2 });
    expect(screen.getByTestId('camera-scan-count').textContent).toBe(
      '2 packages captured',
    );
    expect(screen.getByTestId('camera-scan-done').textContent).toBe('Done');
  });

  it('after a hand-off offers Next package and Done', async () => {
    decodeFrame.mockResolvedValue([BARCODE_A]);
    renderCapture();
    await click('camera-scan-barcode-only');
    await waitFor(() => expect(step()).toBe('handed'), { timeout: 4000 });
    expect(screen.getByTestId('camera-scan-next-package')).toBeTruthy();
    await click('camera-scan-done');
    expect(onDone).toHaveBeenCalledTimes(1);
  }, 15000);
});

// ---------------------------------------------------------------------------
// buildCapture: the typed fields to the request (D14)
// ---------------------------------------------------------------------------

describe('buildCapture', () => {
  const form = { nm: '', sizeQuantity: '', sizeUnit: '', packCount: '' };

  it('omits every blank field and keeps the read id', () => {
    expect(buildCapture(form, STILL, READ_ID)).toEqual({
      capture: { photoData: STILL, readId: READ_ID },
    });
    expect(buildCapture(form, STILL, undefined)).toEqual({
      capture: { photoData: STILL },
    });
  });

  it('trims the name and parses the numbers', () => {
    expect(
      buildCapture(
        {
          nm: '  Coke Zero ',
          sizeQuantity: '12.5',
          sizeUnit: 'floz',
          packCount: '6',
        },
        STILL,
        undefined,
      ),
    ).toEqual({
      capture: {
        photoData: STILL,
        nm: 'Coke Zero',
        sizeQuantity: 12.5,
        sizeUnit: 'floz',
        packCount: 6,
      },
    });
  });

  it('names the field its message is about', () => {
    expect(
      buildCapture({ ...form, nm: 'Coke 12 oz' }, STILL, undefined),
    ).toEqual({ message: PRODUCT_NAME_SIZE_MESSAGE, field: 'nm' });
    expect(
      buildCapture({ ...form, sizeQuantity: '12' }, STILL, undefined),
    ).toEqual({ message: PRODUCT_SIZE_PAIR_MESSAGE, field: 'sizeUnit' });
    expect(buildCapture({ ...form, sizeUnit: 'oz' }, STILL, undefined)).toEqual(
      { message: PRODUCT_SIZE_PAIR_MESSAGE, field: 'sizeQuantity' },
    );
    expect(
      buildCapture(
        { ...form, sizeQuantity: 'x', sizeUnit: 'oz' },
        STILL,
        undefined,
      ),
    ).toEqual({ message: SIZE_QUANTITY_NUMBER_MESSAGE, field: 'sizeQuantity' });
    expect(
      buildCapture({ ...form, packCount: '1.5' }, STILL, undefined),
    ).toEqual({ message: PACK_COUNT_NUMBER_MESSAGE, field: 'packCount' });
    // A single item is no pack, and the person is told so in words rather
    // than the schema's own ("expected number to be >=2").
    expect(buildCapture({ ...form, packCount: '1' }, STILL, undefined)).toEqual(
      { message: PACK_COUNT_MIN_MESSAGE, field: 'packCount' },
    );
    expect(buildCapture({ ...form, packCount: '0' }, STILL, undefined)).toEqual(
      { message: PACK_COUNT_MIN_MESSAGE, field: 'packCount' },
    );
  });

  it('carries only the four confirmed fields, never a provenance', () => {
    // The one value that decides what may leave a budget: even a form that
    // somehow grew an `nmSrc` reaches the request without it, because only
    // the four known fields are read and the schema behind them is strict.
    const withProvenance = { ...form, nm: 'Coke Zero', nmSrc: 'camera_read' };
    const built = buildCapture(withProvenance as typeof form, STILL, undefined);
    expect(built).toEqual({
      capture: { photoData: STILL, nm: 'Coke Zero' },
    });
    expect(JSON.stringify(built)).not.toContain('nmSrc');
  });
});
