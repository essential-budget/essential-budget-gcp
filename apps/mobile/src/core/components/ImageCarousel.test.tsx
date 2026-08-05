/**
 * The shared scroll-snap image deck (recipe photos plan, slice P.8a).
 *
 * The deck itself came from `ReceiptImageViewer` and is proven unchanged by
 * that component's own suite passing untouched. What is NEW here is the
 * optional overlay arrows, so that is what these tests cover: each arrow exists
 * only when it can do something, and pressing one moves exactly one slide.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ImageCarousel } from './ImageCarousel';

const labels = {
  slideAlt: (i: number, total: number) => `Photo ${i + 1} of ${total}`,
  expandLabel: (i: number) => `View photo ${i + 1} fullscreen`,
  dotLabel: (i: number) => `Go to photo ${i + 1}`,
  previousLabel: 'Previous photo',
  nextLabel: 'Next photo',
};

const testIds = {
  carousel: 'deck',
  counter: 'deck-counter',
  expand: (i: number) => `deck-expand-${i}`,
  previous: 'deck-prev',
  next: 'deck-next',
};

function renderDeck(count = 3, showArrows = true) {
  const urls = Array.from({ length: count }, (_, i) => `/img/${i}.jpg`);
  const onExpand = vi.fn();
  const utils = render(
    <ImageCarousel
      urls={urls}
      labels={labels}
      classPrefix="deck"
      imageClassName="deck-image"
      testIds={testIds}
      onExpand={onExpand}
      showArrows={showArrows}
    />,
  );
  return { ...utils, onExpand };
}

describe('overlay arrows', () => {
  it('shows no previous arrow on the first slide', () => {
    // An arrow that cannot move anywhere is a control that lies about what it
    // will do, so it is absent rather than disabled.
    renderDeck();
    expect(screen.queryByTestId('deck-prev')).toBeNull();
    expect(screen.getByTestId('deck-next')).toBeTruthy();
  });

  it('reveals the previous arrow once past the first slide', () => {
    renderDeck();
    fireEvent.click(screen.getByTestId('deck-next'));
    expect(screen.queryByTestId('deck-prev')).not.toBeNull();
  });

  it('hides the next arrow on the last slide', () => {
    renderDeck(2);
    fireEvent.click(screen.getByTestId('deck-next'));
    expect(screen.queryByTestId('deck-next')).toBeNull();
    expect(screen.queryByTestId('deck-prev')).not.toBeNull();
  });

  it('advances exactly one slide per press', () => {
    renderDeck(3);
    expect(screen.getByTestId('deck-counter').textContent).toBe('1 / 3');
    fireEvent.click(screen.getByTestId('deck-next'));
    expect(screen.getByTestId('deck-counter').textContent).toBe('2 / 3');
    fireEvent.click(screen.getByTestId('deck-next'));
    expect(screen.getByTestId('deck-counter').textContent).toBe('3 / 3');
  });

  it('goes back exactly one slide', () => {
    renderDeck(3);
    fireEvent.click(screen.getByTestId('deck-next'));
    fireEvent.click(screen.getByTestId('deck-next'));
    fireEvent.click(screen.getByTestId('deck-prev'));
    expect(screen.getByTestId('deck-counter').textContent).toBe('2 / 3');
  });

  it('renders no arrows at all when they are not asked for', () => {
    // The receipt deck predates arrows and must keep its exact shape.
    renderDeck(3, false);
    expect(screen.queryByTestId('deck-next')).toBeNull();
    expect(screen.queryByTestId('deck-prev')).toBeNull();
  });

  it('gives each arrow a real button with an accessible name', () => {
    renderDeck();
    const next = screen.getByRole('button', { name: 'Next photo' });
    expect(next.tagName).toBe('BUTTON');
  });
});

describe('deck basics', () => {
  it('keeps the dots in step with the arrows', () => {
    // The dots read `active` too, so an arrow that moved the scroll container
    // without updating state would leave them pointing at the old slide.
    renderDeck(3);
    fireEvent.click(screen.getByTestId('deck-next'));
    const current = screen.getByRole('button', { name: 'Go to photo 2' });
    expect(current.getAttribute('aria-current')).toBe('true');
  });

  it('follows a swipe, not just the arrows', () => {
    // The deck is scroll-snap: a finger swipe moves the container and the
    // active slide is derived from scrollLeft. Without this the counter and
    // dots would only ever track button presses.
    renderDeck(3);
    const track = screen.getByTestId('deck').firstElementChild as HTMLElement;

    Object.defineProperty(track, 'clientWidth', {
      value: 100,
      configurable: true,
    });
    track.scrollLeft = 200;
    fireEvent.scroll(track);

    expect(screen.getByTestId('deck-counter').textContent).toBe('3 / 3');
  });

  it('ignores a scroll before the deck has been laid out', () => {
    // clientWidth is 0 until layout; dividing by it yields Infinity/NaN and
    // would push the active index to something nonsensical on first paint.
    renderDeck(3);
    const track = screen.getByTestId('deck').firstElementChild as HTMLElement;

    Object.defineProperty(track, 'clientWidth', {
      value: 0,
      configurable: true,
    });
    track.scrollLeft = 200;
    fireEvent.scroll(track);

    expect(screen.getByTestId('deck-counter').textContent).toBe('1 / 3');
  });

  it('expands the slide that was pressed', () => {
    const { onExpand } = renderDeck(3);
    fireEvent.click(screen.getByTestId('deck-expand-1'));
    expect(onExpand).toHaveBeenCalledWith('/img/1.jpg', 1);
  });

  it('renders a per-slide overlay when given one', () => {
    render(
      <ImageCarousel
        urls={['/a.jpg', '/b.jpg']}
        labels={labels}
        classPrefix="deck"
        imageClassName="deck-image"
        testIds={testIds}
        onExpand={vi.fn()}
        renderSlideOverlay={(i) => <span data-testid={`badge-${i}`}>P</span>}
      />,
    );
    expect(screen.getByTestId('badge-0')).toBeTruthy();
    expect(screen.getByTestId('badge-1')).toBeTruthy();
  });
});
