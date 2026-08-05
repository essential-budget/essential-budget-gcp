/**
 * A dependency-free scroll-snap image deck: swipeable slides, tappable dot
 * indicators, an "N / total" counter, and an expand affordance per slide.
 *
 * Extracted from `ReceiptImageViewer` (recipe photos plan, slice P.8a) so
 * recipe photos reuse the deck rather than growing a second carousel that
 * drifts. The receipt coupling was never structural: it was alt text, class
 * names and testIds, so those are parameters now and the receipt consumer keeps
 * every name it had. The extraction is behaviour-preserving or it does not
 * merge, and the proof is that `ReceiptImageViewer.test.tsx` passes untouched.
 *
 * Optional overlay arrows are the one addition. They are real `<button>`s with
 * aria-labels, and each is present only when it can do something: no left arrow
 * on the first slide, no right arrow on the last, so the control never lies
 * about what it will do.
 */

import React, { useRef, useState } from 'react';
import {
  chevronBackOutline,
  chevronForwardOutline,
  expandOutline,
} from 'ionicons/icons';
import { IconButton } from '@/core/components/IconButton';

export interface ImageCarouselLabels {
  /** Alt text for slide `i` of `total`. */
  slideAlt: (index: number, total: number) => string;
  /** aria-label for the expand button on slide `i`. */
  expandLabel: (index: number) => string;
  /** aria-label for the dot that jumps to slide `i`. */
  dotLabel: (index: number) => string;
  previousLabel: string;
  nextLabel: string;
}

export interface ImageCarouselProps {
  urls: string[];
  labels: ImageCarouselLabels;
  /** Prefix for the deck's BEM class names, so each consumer keeps its own
   *  stylesheet rather than sharing one that has to satisfy both. */
  classPrefix: string;
  /** Class applied to each `<img>`. */
  imageClassName: string;
  /**
   * Test ids, given explicitly rather than derived from a prefix. The receipt
   * consumer's existing ids (`receipt-image-carousel`, `carousel-counter`,
   * `receipt-image-expand-N`) share no common stem, and the extraction is only
   * behaviour-preserving if every one of them is reproduced exactly.
   */
  testIds: {
    carousel: string;
    counter: string;
    expand: (index: number) => string;
    previous?: string;
    next?: string;
  };
  onExpand: (url: string, index: number) => void;
  /** Overlay arrows. Off by default so the receipt deck is unchanged. */
  showArrows?: boolean;
  /** Rendered over slide `i`, for per-photo controls such as a primary badge. */
  renderSlideOverlay?: (index: number) => React.ReactNode;
  wrapRef?: React.RefObject<HTMLDivElement | null>;
}

export const ImageCarousel: React.FC<ImageCarouselProps> = ({
  urls,
  labels,
  classPrefix,
  imageClassName,
  testIds,
  onExpand,
  showArrows = false,
  renderSlideOverlay,
  wrapRef,
}) => {
  const trackRef = useRef<HTMLDivElement>(null);
  // The slide currently snapped into view, derived from scroll position.
  const [active, setActive] = useState(0);

  const onScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    if (el.clientWidth > 0) {
      setActive(Math.round(el.scrollLeft / el.clientWidth));
    }
  };

  const goTo = (i: number) => {
    const el = trackRef.current;
    // Optional call: jsdom does not implement Element.scrollTo, and an
    // unguarded call throws before the state update below, which silently
    // breaks every arrow and dot under test while working in a browser.
    el?.scrollTo?.({ left: i * el.clientWidth, behavior: 'smooth' });
    // Track state directly too: jsdom and any browser mid-animation report the
    // old scrollLeft, so waiting for onScroll would leave the dots a step
    // behind the deck.
    setActive(i);
  };

  return (
    <div className={classPrefix} ref={wrapRef} data-testid={testIds.carousel}>
      <div
        className={`${classPrefix}__track`}
        ref={trackRef}
        onScroll={onScroll}
      >
        {urls.map((url, i) => (
          <div className={`${classPrefix}__slide`} key={i}>
            <img
              src={url}
              alt={labels.slideAlt(i, urls.length)}
              className={imageClassName}
            />
            <IconButton
              ionIcon={expandOutline}
              onClick={() => onExpand(url, i)}
              ariaLabel={labels.expandLabel(i)}
              className={`${imageClassName}-expand`}
              testId={testIds.expand(i)}
            />
            {renderSlideOverlay?.(i)}
          </div>
        ))}
      </div>

      {showArrows && active > 0 && (
        <IconButton
          ionIcon={chevronBackOutline}
          onClick={() => goTo(active - 1)}
          ariaLabel={labels.previousLabel}
          className={`${classPrefix}__arrow ${classPrefix}__arrow--prev`}
          testId={testIds.previous}
        />
      )}
      {showArrows && active < urls.length - 1 && (
        <IconButton
          ionIcon={chevronForwardOutline}
          onClick={() => goTo(active + 1)}
          ariaLabel={labels.nextLabel}
          className={`${classPrefix}__arrow ${classPrefix}__arrow--next`}
          testId={testIds.next}
        />
      )}

      <div className={`${classPrefix}__nav`}>
        <div className={`${classPrefix}__dots`}>
          {urls.map((_, i) => (
            <button
              key={i}
              type="button"
              className={`${classPrefix}__dot${i === active ? ' is-active' : ''}`}
              aria-label={labels.dotLabel(i)}
              aria-current={i === active}
              onClick={() => goTo(i)}
            />
          ))}
        </div>
        <span
          className={`${classPrefix}__counter`}
          data-testid={testIds.counter}
        >
          {active + 1} / {urls.length}
        </span>
      </div>
    </div>
  );
};

export default ImageCarousel;
