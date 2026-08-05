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

import React, { useRef } from 'react';
import { expandOutline } from 'ionicons/icons';
import { IconButton } from '@/core/components/IconButton';
import ZoomableImage from '@/core/components/ZoomableImage';
import { useFullscreenOverlay } from '@/core/contexts/FullscreenOverlayContext';
import { ImageCarousel } from '@/core/components/ImageCarousel';
import '../receipts.scss';

interface ReceiptImageViewerProps {
  /** One object URL per receipt image segment (index 0 is the primary photo). */
  urls: string[];
}

const ReceiptImageViewer: React.FC<ReceiptImageViewerProps> = ({ urls }) => {
  const { showFullscreen, hideFullscreen } = useFullscreenOverlay();
  const wrapRef = useRef<HTMLDivElement>(null);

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

  // Long receipt: the shared scroll-snap deck (core/components/ImageCarousel),
  // extracted in the recipe photos slice so photos reuse it rather than growing
  // a second carousel. Every class name, alt string and testId below is the one
  // this component already used, so the extraction changed nothing here.
  return (
    <ImageCarousel
      urls={urls}
      wrapRef={wrapRef}
      classPrefix="receipt-carousel"
      imageClassName="receipt-review-image"
      showArrows={false}
      labels={{
        slideAlt: (i, total) => `Receipt photo ${i + 1} of ${total}`,
        expandLabel: (i) => `View receipt photo ${i + 1} fullscreen`,
        dotLabel: (i) => `Go to receipt photo ${i + 1}`,
        previousLabel: 'Previous receipt photo',
        nextLabel: 'Next receipt photo',
      }}
      testIds={{
        carousel: 'receipt-image-carousel',
        counter: 'carousel-counter',
        expand: (i) => `receipt-image-expand-${i}`,
      }}
      onExpand={(url) => openFullscreen(url)}
    />
  );
};

export default ReceiptImageViewer;
