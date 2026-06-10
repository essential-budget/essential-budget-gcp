import { useState, useRef, useCallback, useEffect, RefObject } from 'react';
import type { EBToolbarItem } from './EBToolbar';

interface UseToolbarOverflowOptions {
  leftItems: EBToolbarItem[];
  rightItems: EBToolbarItem[];
  toolbarRef: RefObject<HTMLDivElement | null>;
  /** Ref to container holding left buttons for measurement */
  leftButtonsRef: RefObject<HTMLDivElement | null>;
  /** Ref to container holding right buttons for measurement */
  rightButtonsRef: RefObject<HTMLDivElement | null>;
  /** Ref to fixed left content (not part of overflow) */
  leftContentRef: RefObject<HTMLDivElement | null>;
  /** Ref to center content */
  centerContentRef: RefObject<HTMLDivElement | null>;
  /** Ref to fixed right content (not part of overflow) */
  rightContentRef: RefObject<HTMLDivElement | null>;
  /** When true, left items overflow first instead of right items */
  reverseOverflow?: boolean;
  /** When true, center is positioned absolutely at 50% - affects available space calculation */
  absoluteCenter?: boolean;
}

interface UseToolbarOverflowResult {
  leftVisibleCount: number;
  rightVisibleCount: number;
  measurementReady: boolean;
}

/** Read a CSS variable value in pixels */
function getCSSVarPx(name: string, fallback: number): number {
  const value = getComputedStyle(document.documentElement)
    .getPropertyValue(name)
    .trim();
  if (!value) return fallback;
  // Convert rem to px if needed
  if (value.endsWith('rem')) {
    const rem = parseFloat(value);
    const rootFontSize = parseFloat(
      getComputedStyle(document.documentElement).fontSize,
    );
    return rem * rootFontSize;
  }
  return parseFloat(value) || fallback;
}

/**
 * Hook for calculating toolbar overflow based on actual DOM measurements.
 *
 * Measures real button widths instead of estimating, ensuring accurate overflow
 * behavior regardless of font size, icon size, or button text content.
 *
 * Priority: Left items are preserved first, right items overflow first.
 */
export function useToolbarOverflow({
  leftItems,
  rightItems,
  toolbarRef,
  leftButtonsRef,
  rightButtonsRef,
  leftContentRef,
  centerContentRef,
  rightContentRef,
  reverseOverflow = false,
  absoluteCenter = false,
}: UseToolbarOverflowOptions): UseToolbarOverflowResult {
  const [leftVisibleCount, setLeftVisibleCount] = useState(leftItems.length);
  const [rightVisibleCount, setRightVisibleCount] = useState(rightItems.length);
  const [measurementReady, setMeasurementReady] = useState(false);

  // Store items in refs to always access latest values in callbacks
  const leftItemsRef = useRef(leftItems);
  const rightItemsRef = useRef(rightItems);
  leftItemsRef.current = leftItems;
  rightItemsRef.current = rightItems;

  const calculateVisibleCounts = useCallback(() => {
    const toolbar = toolbarRef.current;
    const leftButtonsContainer = leftButtonsRef.current;
    const rightButtonsContainer = rightButtonsRef.current;

    if (!toolbar) return;

    // Read CSS variables for dynamic sizing (single source of truth)
    const buttonGap = getCSSVarPx('--eb-toolbar-button-gap', 3.2);
    const overflowButtonSize = getCSSVarPx('--eb-icon-button-size', 48);

    const toolbarStyle = getComputedStyle(toolbar);
    const toolbarPadding =
      parseFloat(toolbarStyle.paddingLeft) +
      parseFloat(toolbarStyle.paddingRight);
    const toolbarWidth = toolbar.offsetWidth - toolbarPadding;

    // Skip if toolbar hasn't been laid out yet
    if (toolbarWidth < 50) return;

    // Measure fixed content widths (these don't participate in overflow)
    const leftContentWidth = leftContentRef.current?.offsetWidth || 0;
    // Use scrollWidth for center content to get natural width even if parent clips it
    const centerContentWidth = centerContentRef.current?.scrollWidth || 0;
    const rightContentWidth = rightContentRef.current?.offsetWidth || 0;

    // Calculate available space for buttons
    // With absoluteCenter, center is positioned at 50%, so left/right have separate zones
    let availableForLeftButtons: number;
    let availableForRightButtons: number;

    if (absoluteCenter && centerContentWidth > 0) {
      // Absolute center: left and right have separate available zones
      // Left zone: from left edge to center's left edge
      // Right zone: from center's right edge to right edge
      const halfToolbar = toolbarWidth / 2;
      const halfCenter = centerContentWidth / 2;
      const gapFromCenter = buttonGap;

      availableForLeftButtons =
        halfToolbar - halfCenter - gapFromCenter - leftContentWidth;
      availableForRightButtons =
        halfToolbar - halfCenter - gapFromCenter - rightContentWidth;

      // Account for gaps between fixed content and buttons
      if (leftContentWidth > 0) availableForLeftButtons -= buttonGap;
      if (rightContentWidth > 0) availableForRightButtons -= buttonGap;
    } else {
      // Flow layout: all content shares the same space linearly
      const sectionCount = [
        leftContentWidth,
        centerContentWidth,
        rightContentWidth,
      ].filter((w) => w > 0).length;
      const fixedGaps = sectionCount > 0 ? sectionCount * buttonGap : 0;
      const fixedContentTotal =
        leftContentWidth + centerContentWidth + rightContentWidth + fixedGaps;
      const availableForButtons = toolbarWidth - fixedContentTotal;

      // Split available space (will be refined below based on actual needs)
      availableForLeftButtons = availableForButtons;
      availableForRightButtons = availableForButtons;
    }

    // Measure actual button widths from DOM
    // Measures all direct children to support custom render items
    const measureButtonWidths = (
      container: HTMLDivElement | null,
    ): number[] => {
      if (!container) return [];
      return Array.from(container.children).map(
        (child) => (child as HTMLElement).offsetWidth,
      );
    };

    const leftWidths = measureButtonWidths(leftButtonsContainer);
    const rightWidths = measureButtonWidths(rightButtonsContainer);

    // Total width needed for all buttons (with gaps between them)
    const sumWithGaps = (widths: number[]) =>
      widths.reduce((sum, w, i) => sum + w + (i > 0 ? buttonGap : 0), 0);

    const totalLeftWidth = sumWithGaps(leftWidths);
    const totalRightWidth = sumWithGaps(rightWidths);

    // Check if everything fits
    // For absolute center: check each zone independently
    // For flow layout: check combined total
    const isAbsoluteCenterMode = absoluteCenter && centerContentWidth > 0;
    let everythingFits: boolean;

    if (isAbsoluteCenterMode) {
      // Each zone is independent
      everythingFits =
        totalLeftWidth <= availableForLeftButtons &&
        totalRightWidth <= availableForRightButtons;
    } else {
      // Flow layout: check combined total fits in shared space
      const totalNeeded =
        totalLeftWidth +
        totalRightWidth +
        (totalLeftWidth > 0 && totalRightWidth > 0 ? buttonGap : 0);
      everythingFits = totalNeeded <= availableForLeftButtons; // availableForLeftButtons === availableForRightButtons in flow mode
    }

    // Everything fits - no overflow needed
    if (everythingFits) {
      const newLeftCount = leftItemsRef.current.length;
      const newRightCount = rightItemsRef.current.length;
      // Use functional updates to prevent unnecessary re-renders
      setLeftVisibleCount((prev) =>
        prev === newLeftCount ? prev : newLeftCount,
      );
      setRightVisibleCount((prev) =>
        prev === newRightCount ? prev : newRightCount,
      );
      setMeasurementReady(true);
      return;
    }

    // Calculate how many items fit by accumulating actual widths
    const countFitting = (widths: number[], maxWidth: number): number => {
      let usedWidth = 0;
      let count = 0;
      for (const width of widths) {
        const widthWithGap = count > 0 ? width + buttonGap : width;
        if (usedWidth + widthWithGap <= maxWidth) {
          usedWidth += widthWithGap;
          count++;
        } else {
          break;
        }
      }
      return count;
    };

    if (isAbsoluteCenterMode) {
      // Absolute center mode: left and right zones are independent
      const overflowOnLeft = reverseOverflow;
      const leftAvailableWithOverflow = overflowOnLeft
        ? availableForLeftButtons - overflowButtonSize - buttonGap
        : availableForLeftButtons;
      const rightAvailableWithOverflow = overflowOnLeft
        ? availableForRightButtons
        : availableForRightButtons - overflowButtonSize - buttonGap;

      const leftFitting = countFitting(leftWidths, leftAvailableWithOverflow);
      const rightFitting = countFitting(
        rightWidths,
        rightAvailableWithOverflow,
      );
      setLeftVisibleCount((prev) =>
        prev === leftFitting ? prev : leftFitting,
      );
      setRightVisibleCount((prev) =>
        prev === rightFitting ? prev : rightFitting,
      );
    } else {
      // Flow layout: shared space, one side gets priority
      const availableWidth =
        availableForLeftButtons - overflowButtonSize - buttonGap;

      if (reverseOverflow) {
        // Reverse priority: right items stay visible, left items overflow first
        if (totalRightWidth <= availableWidth) {
          // All right items fit, see how many left items fit in remaining space
          const remainingWidth =
            availableWidth -
            totalRightWidth -
            (totalRightWidth > 0 ? buttonGap : 0);
          const leftFitting = countFitting(leftWidths, remainingWidth);
          const newRightCount = rightItemsRef.current.length;
          setLeftVisibleCount((prev) =>
            prev === leftFitting ? prev : leftFitting,
          );
          setRightVisibleCount((prev) =>
            prev === newRightCount ? prev : newRightCount,
          );
        } else {
          // Not all right items fit - no left items, fit as many right as possible
          const rightFitting = countFitting(rightWidths, availableWidth);
          setLeftVisibleCount((prev) => (prev === 0 ? prev : 0));
          setRightVisibleCount((prev) =>
            prev === rightFitting ? prev : rightFitting,
          );
        }
      } else {
        // Default priority: left items stay visible, right items overflow first
        if (totalLeftWidth <= availableWidth) {
          // All left items fit, see how many right items fit in remaining space
          const remainingWidth =
            availableWidth -
            totalLeftWidth -
            (totalLeftWidth > 0 ? buttonGap : 0);
          const rightFitting = countFitting(rightWidths, remainingWidth);
          const newLeftCount = leftItemsRef.current.length;
          setLeftVisibleCount((prev) =>
            prev === newLeftCount ? prev : newLeftCount,
          );
          setRightVisibleCount((prev) =>
            prev === rightFitting ? prev : rightFitting,
          );
        } else {
          // Not all left items fit - no right items, fit as many left as possible
          const leftFitting = countFitting(leftWidths, availableWidth);
          setLeftVisibleCount((prev) =>
            prev === leftFitting ? prev : leftFitting,
          );
          setRightVisibleCount((prev) => (prev === 0 ? prev : 0));
        }
      }
    }

    setMeasurementReady((prev) => (prev ? prev : true));
  }, [
    toolbarRef,
    leftButtonsRef,
    rightButtonsRef,
    leftContentRef,
    centerContentRef,
    rightContentRef,
    reverseOverflow,
    absoluteCenter,
  ]);

  // Set up ResizeObserver for responsive recalculation
  useEffect(() => {
    const toolbar = toolbarRef.current;
    if (!toolbar) return;

    let rafId: number;
    const resizeObserver = new ResizeObserver(() => {
      // Debounce using requestAnimationFrame
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(calculateVisibleCounts);
    });

    resizeObserver.observe(toolbar);
    calculateVisibleCounts();

    return () => {
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
    };
  }, [calculateVisibleCounts]);

  // Recalculate when items arrays change
  useEffect(() => {
    calculateVisibleCounts();
  }, [leftItems, rightItems, calculateVisibleCounts]);

  return {
    leftVisibleCount,
    rightVisibleCount,
    measurementReady,
  };
}
