/**
 * ReceiptImageViewer: the placeholder (no images), the single-image + fullscreen
 * path, and the long-receipt carousel (per-segment images/expand, the position
 * counter, and dot navigation).
 */

import React from 'react';
import { it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const { mockShowFullscreen, mockHideFullscreen } = vi.hoisted(() => ({
  mockShowFullscreen: vi.fn(),
  mockHideFullscreen: vi.fn(),
}));

vi.mock('@/core/contexts/FullscreenOverlayContext', () => ({
  useFullscreenOverlay: () => ({
    showFullscreen: mockShowFullscreen,
    hideFullscreen: mockHideFullscreen,
    isVisible: false,
  }),
}));
vi.mock('@/core/components/IconButton', () => ({
  IconButton: ({ onClick, ariaLabel, testId }: any) => (
    <button onClick={onClick} aria-label={ariaLabel} data-testid={testId}>
      {ariaLabel}
    </button>
  ),
}));
// Passed to showFullscreen (which is mocked), never actually rendered; stub it
// so a test can read the src it was handed.
vi.mock('@/core/components/ZoomableImage', () => ({
  default: ({ src, testId }: any) => (
    <div data-testid={testId} data-src={src} />
  ),
}));

import ReceiptImageViewer from './ReceiptImageViewer';

beforeEach(() => {
  vi.clearAllMocks();
});

it('renders the placeholder when there are no images', () => {
  render(<ReceiptImageViewer urls={[]} />);
  expect(screen.getByTestId('image-placeholder')).toBeTruthy();
  expect(screen.queryByTestId('receipt-image-carousel')).toBeNull();
  expect(screen.queryByTestId('receipt-image-expand')).toBeNull();
});

it('renders a single image (no carousel) and expands it to fullscreen', () => {
  render(<ReceiptImageViewer urls={['blob:one']} />);
  expect(screen.queryByTestId('receipt-image-carousel')).toBeNull();
  const img = screen.getByAltText('Receipt') as HTMLImageElement;
  expect(img.src).toContain('blob:one');

  fireEvent.click(screen.getByTestId('receipt-image-expand'));
  expect(mockShowFullscreen).toHaveBeenCalledTimes(1);
  const el = mockShowFullscreen.mock.calls[0][0] as React.ReactElement<{
    src: string;
    onSwipeDown?: () => void;
  }>;
  expect(el.props.src).toBe('blob:one');
  // The fullscreen viewer gets hideFullscreen as its swipe-down-to-close, so a
  // downward flick dismisses it (D5).
  expect(el.props.onSwipeDown).toBe(mockHideFullscreen);
});

it('renders a swipeable carousel for a long receipt (one image + expand per segment)', () => {
  render(<ReceiptImageViewer urls={['blob:1', 'blob:2', 'blob:3']} />);
  expect(screen.getByTestId('receipt-image-carousel')).toBeTruthy();
  expect(screen.queryByTestId('image-placeholder')).toBeNull();
  expect(screen.getAllByRole('img')).toHaveLength(3);
  expect(screen.getByTestId('receipt-image-expand-0')).toBeTruthy();
  expect(screen.getByTestId('receipt-image-expand-2')).toBeTruthy();
  // The counter starts on the first photo (scroll position drives it).
  expect(screen.getByTestId('carousel-counter').textContent).toBe('1 / 3');
});

it('expands the tapped segment (not always the first) to fullscreen', () => {
  render(<ReceiptImageViewer urls={['blob:1', 'blob:2', 'blob:3']} />);
  fireEvent.click(screen.getByTestId('receipt-image-expand-1'));
  expect(mockShowFullscreen).toHaveBeenCalledTimes(1);
  const el = mockShowFullscreen.mock.calls[0][0] as React.ReactElement<{
    src: string;
  }>;
  expect(el.props.src).toBe('blob:2');
});

it('renders a dot per segment and scrolls the track to the tapped one', () => {
  render(<ReceiptImageViewer urls={['blob:1', 'blob:2', 'blob:3']} />);
  expect(screen.getByLabelText('Go to receipt photo 1')).toBeTruthy();
  expect(screen.getByLabelText('Go to receipt photo 3')).toBeTruthy();

  // jsdom has no layout: stub the track's width + scrollTo so goTo is observable.
  const track = document.querySelector(
    '.receipt-carousel__track',
  ) as HTMLElement;
  const scrollTo = vi.fn();
  track.scrollTo = scrollTo as unknown as typeof track.scrollTo;
  Object.defineProperty(track, 'clientWidth', {
    value: 200,
    configurable: true,
  });

  fireEvent.click(screen.getByLabelText('Go to receipt photo 3'));
  expect(scrollTo).toHaveBeenCalledWith({ left: 400, behavior: 'smooth' });
});
