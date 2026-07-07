/**
 * Receipt image viewer. A single-photo receipt renders one image with a
 * fullscreen (pinch-zoom) affordance. A long receipt captured as several
 * overlapping photos (`receipt.segs > 1`, each stored as its own object and
 * fetched per segment) renders a dependency-free scroll-snap carousel - the
 * same swipe pattern the recap deck uses - with tappable dot indicators and an
 * "N / total" counter; any segment expands to the same fullscreen viewer. No
 * URLs (image unavailable) falls back to the quiet placeholder.
 *
 * Extracted from ReceiptReviewContent so the single-vs-many image logic and the
 * fullscreen wiring live in one focused, testable place.
 */

import React, { useRef, useState } from 'react';
import { expandOutline } from 'ionicons/icons';
import { IconButton } from '@/core/components/IconButton';
import ZoomableImage from '@/core/components/ZoomableImage';
import { useFullscreenOverlay } from '@/core/contexts/FullscreenOverlayContext';
import '../receipts.scss';

interface ReceiptImageViewerProps {
  /** One object URL per receipt image segment (index 0 is the primary photo). */
  urls: string[];
}

const ReceiptImageViewer: React.FC<ReceiptImageViewerProps> = ({ urls }) => {
  const { showFullscreen, hideFullscreen } = useFullscreenOverlay();
  const wrapRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  // The segment currently snapped into view (drives the dots + counter),
  // derived from scroll position - the same signal the recap deck reads.
  const [active, setActive] = useState(0);

  if (urls.length === 0) {
    return (
      <div
        className="receipt-review-image-placeholder"
        data-testid="image-placeholder"
      >
        Image unavailable
      </div>
    );
  }

  const openFullscreen = (url: string) =>
    showFullscreen(
      <ZoomableImage
        src={url}
        alt="Receipt"
        testId="receipt-fullscreen-zoom"
        onSwipeDown={hideFullscreen}
      />,
      wrapRef.current,
    );

  // Single photo: the original standalone image with its expand affordance.
  if (urls.length === 1) {
    return (
      <div className="receipt-review-image-wrap" ref={wrapRef}>
        <img src={urls[0]} alt="Receipt" className="receipt-review-image" />
        <IconButton
          ionIcon={expandOutline}
          onClick={() => openFullscreen(urls[0])}
          ariaLabel="View receipt fullscreen"
          className="receipt-review-image-expand"
          testId="receipt-image-expand"
        />
      </div>
    );
  }

  // Long receipt: a swipeable scroll-snap deck over the segments.
  const onScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    if (el.clientWidth > 0) {
      setActive(Math.round(el.scrollLeft / el.clientWidth));
    }
  };

  const goTo = (i: number) => {
    const el = trackRef.current;
    if (el) el.scrollTo({ left: i * el.clientWidth, behavior: 'smooth' });
  };

  return (
    <div
      className="receipt-carousel"
      ref={wrapRef}
      data-testid="receipt-image-carousel"
    >
      <div
        className="receipt-carousel__track"
        ref={trackRef}
        onScroll={onScroll}
      >
        {urls.map((url, i) => (
          <div className="receipt-carousel__slide" key={i}>
            <img
              src={url}
              alt={`Receipt photo ${i + 1} of ${urls.length}`}
              className="receipt-review-image"
            />
            <IconButton
              ionIcon={expandOutline}
              onClick={() => openFullscreen(url)}
              ariaLabel={`View receipt photo ${i + 1} fullscreen`}
              className="receipt-review-image-expand"
              testId={`receipt-image-expand-${i}`}
            />
          </div>
        ))}
      </div>
      <div className="receipt-carousel__nav">
        <div className="receipt-carousel__dots">
          {urls.map((_, i) => (
            <button
              key={i}
              type="button"
              className={`receipt-carousel__dot${i === active ? ' is-active' : ''}`}
              aria-label={`Go to receipt photo ${i + 1}`}
              aria-current={i === active}
              onClick={() => goTo(i)}
            />
          ))}
        </div>
        <span
          className="receipt-carousel__counter"
          data-testid="carousel-counter"
        >
          {active + 1} / {urls.length}
        </span>
      </div>
    </div>
  );
};

export default ReceiptImageViewer;
