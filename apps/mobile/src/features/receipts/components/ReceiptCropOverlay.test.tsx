import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  render,
  screen,
  fireEvent,
  act,
  waitFor,
} from '@testing-library/react';
import ReceiptCropOverlay from './ReceiptCropOverlay';
import { FULL_CROP, type CropRect } from '../utils/cropImage';

// jsdom has no PointerEvent, so testing-library falls back to a generic Event
// that drops clientX/clientY (and pointerId). Extend MouseEvent, which carries
// coordinates, so drag math sees real deltas.
class FakePointerEvent extends MouseEvent {
  pointerId: number;
  constructor(type: string, props: PointerEventInit = {}) {
    super(type, props);
    this.pointerId = props.pointerId ?? 0;
  }
}

beforeEach(() => {
  (
    globalThis as unknown as { PointerEvent: typeof PointerEvent }
  ).PointerEvent = FakePointerEvent as unknown as typeof PointerEvent;
  // jsdom's setPointerCapture throws for an inactive pointer id; the component
  // guards with optional chaining, so a no-op stub keeps the drag path clean.
  Element.prototype.setPointerCapture = vi.fn();
  Element.prototype.releasePointerCapture = vi.fn();
  // jsdom gives every element a zero-size box; pin the frame to a real 200x400 so
  // pixel drag deltas convert to normalized crop units.
  Element.prototype.getBoundingClientRect = vi.fn(
    () =>
      ({
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: 200,
        bottom: 400,
        width: 200,
        height: 400,
        toJSON: () => ({}),
      }) as DOMRect,
  );
});

function lastRect(fn: ReturnType<typeof vi.fn>): CropRect {
  return fn.mock.calls.at(-1)?.[0] as CropRect;
}

describe('ReceiptCropOverlay', () => {
  it('renders the image, the crop box, and four corner handles', () => {
    render(
      <ReceiptCropOverlay
        src="blob:x"
        alt="crop"
        rect={FULL_CROP}
        onRectChange={vi.fn()}
        testId="crop"
      />,
    );
    expect(screen.getByTestId('crop-image')).toBeTruthy();
    expect(screen.getByTestId('crop-rect')).toBeTruthy();
    for (const corner of ['nw', 'ne', 'sw', 'se']) {
      expect(screen.getByTestId(`crop-handle-${corner}`)).toBeTruthy();
    }
  });

  it('shrinks the box when a corner is dragged inward', () => {
    const onRectChange = vi.fn();
    render(
      <ReceiptCropOverlay
        src="blob:x"
        alt="crop"
        rect={FULL_CROP}
        onRectChange={onRectChange}
        testId="crop"
      />,
    );
    const se = screen.getByTestId('crop-handle-se');
    // Drag the SE corner from the bottom-right (200,400) halfway in.
    fireEvent.pointerDown(se, { pointerId: 1, clientX: 200, clientY: 400 });
    fireEvent.pointerMove(se, { pointerId: 1, clientX: 100, clientY: 200 });

    const r = lastRect(onRectChange);
    expect(r.x).toBeCloseTo(0); // NW corner pinned
    expect(r.y).toBeCloseTo(0);
    expect(r.w).toBeCloseTo(0.5);
    expect(r.h).toBeCloseTo(0.5);
  });

  it('moves the box when its body is dragged', () => {
    const onRectChange = vi.fn();
    render(
      <ReceiptCropOverlay
        src="blob:x"
        alt="crop"
        rect={{ x: 0.2, y: 0.2, w: 0.4, h: 0.4 }}
        onRectChange={onRectChange}
        testId="crop"
      />,
    );
    const rect = screen.getByTestId('crop-rect');
    // Drag the body +40px right (=0.2) and +80px down (=0.2).
    fireEvent.pointerDown(rect, { pointerId: 2, clientX: 50, clientY: 50 });
    fireEvent.pointerMove(rect, { pointerId: 2, clientX: 90, clientY: 130 });

    const r = lastRect(onRectChange);
    expect(r.x).toBeCloseTo(0.4);
    expect(r.y).toBeCloseTo(0.4);
    expect(r.w).toBeCloseTo(0.4); // size preserved on a move
    expect(r.h).toBeCloseTo(0.4);
  });

  it('sizes the frame to the image contain-fit box so a tall image stays matched', async () => {
    render(
      <ReceiptCropOverlay
        src="blob:x"
        alt="crop"
        rect={FULL_CROP}
        onRectChange={vi.fn()}
        testId="crop"
      />,
    );
    const container = screen.getByTestId('crop');
    const img = screen.getByTestId('crop-image') as HTMLImageElement;
    // A short/wide viewport with a tall portrait capture: without JS sizing the
    // frame would keep the width-fit height and clip the image.
    Object.defineProperty(container, 'clientWidth', {
      configurable: true,
      value: 200,
    });
    Object.defineProperty(container, 'clientHeight', {
      configurable: true,
      value: 400,
    });
    Object.defineProperty(img, 'naturalWidth', {
      configurable: true,
      value: 1000,
    });
    Object.defineProperty(img, 'naturalHeight', {
      configurable: true,
      value: 4000,
    });
    await act(async () => {
      fireEvent.load(img);
    });
    const frame = container.querySelector(
      '.receipt-crop__frame',
    ) as HTMLElement;
    // contain fit: scale = min(200/1000, 400/4000) = 0.1 -> 100 x 400
    await waitFor(() => expect(frame.style.width).toBe('100px'));
    expect(frame.style.height).toBe('400px');
  });

  it('ignores pointer moves once the drag has ended', () => {
    const onRectChange = vi.fn();
    render(
      <ReceiptCropOverlay
        src="blob:x"
        alt="crop"
        rect={FULL_CROP}
        onRectChange={onRectChange}
        testId="crop"
      />,
    );
    const se = screen.getByTestId('crop-handle-se');
    fireEvent.pointerDown(se, { pointerId: 1, clientX: 200, clientY: 400 });
    fireEvent.pointerUp(se, { pointerId: 1, clientX: 200, clientY: 400 });
    onRectChange.mockClear();
    fireEvent.pointerMove(se, { pointerId: 1, clientX: 100, clientY: 200 });
    expect(onRectChange).not.toHaveBeenCalled();
  });
});
