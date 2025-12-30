/**
 * EBToolbar - Responsive toolbar with automatic overflow handling
 *
 * @see /docs/core-platform/features/ui/eb-toolbar.md for full documentation
 */
import React, { useState, useRef, useEffect, useCallback, ReactNode } from 'react';
import {
  IonModal,
  IonContent,
  IonList,
  IonItem,
  IonLabel,
} from '@ionic/react';
import { ellipsisHorizontal, close } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import { IconButton } from '@/core/components/IconButton';
import './EBToolbar.scss';

export interface EBToolbarItem {
  id: string;
  /** Icon - ionicons icon object or path to SVG */
  icon: string;
  /** Accessible label (used for aria-label) */
  label: string;
  /** Optional visible text displayed next to icon (e.g., "6M" for forecast period) */
  text?: string;
  /** Click handler (optional for disabled items) - event is passed for popover positioning */
  onClick?: (e: React.MouseEvent) => void;
  /** Whether disabled */
  disabled?: boolean;
  /** Test ID */
  testId?: string;
  /** Whether this is a Lucide icon (needs scaling) */
  isLucideIcon?: boolean;
  /** Custom style for the icon (e.g., rotation) */
  iconStyle?: React.CSSProperties;
  /** @deprecated Use onClick with event parameter for popover positioning. HTML id attribute for popover triggers */
  buttonId?: string;
}

interface EBToolbarProps {
  /** Items on the left side */
  leftItems?: EBToolbarItem[];
  /** Items on the right side */
  rightItems?: EBToolbarItem[];
  /** Title text (rendered in center by default) */
  title?: string;
  /** Title alignment - 'center' (default) or 'left' */
  titleAlign?: 'center' | 'left';
  /** Custom left content (rendered before leftItems) - for fixed buttons that shouldn't overflow */
  leftContent?: ReactNode;
  /** Custom center content (overrides title) - for search bars, selects, etc. */
  centerContent?: ReactNode;
  /** Custom right content (rendered after rightItems) - for buttons, settings, etc. */
  rightContent?: ReactNode;
  /** Completely custom content (overrides all other props) */
  children?: ReactNode;
  /** Test ID for the toolbar */
  testId?: string;
  /** Additional CSS class */
  className?: string;
}

// Base sizes in rem - must match IconButton.scss
const BUTTON_WIDTH_REM = 2.4;
const BUTTON_WITH_TEXT_WIDTH_REM = 4.5; // Icon + text buttons are wider
const BUTTON_GAP_REM = 0.2;
const TOOLBAR_PADDING_REM = 0.4;

/**
 * EBToolbar - Custom toolbar with dynamic overflow
 *
 * Fixed 48px height, doesn't scale with font preference.
 * Automatically collapses items into a single overflow menu on the right.
 *
 * Priority: Right items are shown first (left to right), then left items.
 * Overflow order: Left items overflow first, then right items from the right.
 */
const EBToolbar: React.FC<EBToolbarProps> = ({
  leftItems = [],
  rightItems = [],
  title,
  titleAlign = 'center',
  leftContent,
  centerContent,
  rightContent,
  children,
  testId,
  className,
}) => {
  const toolbarRef = useRef<HTMLDivElement>(null);
  const leftContentRef = useRef<HTMLDivElement>(null);
  const centerContentRef = useRef<HTMLDivElement>(null);
  const rightContentRef = useRef<HTMLDivElement>(null);
  const [leftVisibleCount, setLeftVisibleCount] = useState(leftItems.length);
  const [rightVisibleCount, setRightVisibleCount] = useState(rightItems.length);
  const [modalOpen, setModalOpen] = useState(false);
  // Track if initial measurement is complete - prevents flash of overflow button
  const [measurementReady, setMeasurementReady] = useState(false);

  // Store items in refs to always access latest values in callbacks
  const leftItemsRef = useRef(leftItems);
  const rightItemsRef = useRef(rightItems);
  leftItemsRef.current = leftItems;
  rightItemsRef.current = rightItems;

  const calculateVisibleCounts = useCallback(() => {
    const currentLeftItems = leftItemsRef.current;
    const currentRightItems = rightItemsRef.current;
    const toolbar = toolbarRef.current;
    if (!toolbar) return;

    // Get current root font size to convert rem to px
    const rootFontSize = parseFloat(getComputedStyle(document.documentElement).fontSize);
    const iconButtonWidth = (BUTTON_WIDTH_REM + BUTTON_GAP_REM) * rootFontSize;
    const textButtonWidth = (BUTTON_WITH_TEXT_WIDTH_REM + BUTTON_GAP_REM) * rootFontSize;
    const toolbarPadding = TOOLBAR_PADDING_REM * rootFontSize;
    const gap = BUTTON_GAP_REM * rootFontSize;

    const toolbarWidth = toolbar.offsetWidth - (toolbarPadding * 2);

    // Skip calculation if toolbar hasn't been laid out yet (width is 0 or too small)
    // This prevents flash of overflow button before proper measurement
    if (toolbarWidth < iconButtonWidth) {
      return;
    }

    // Measure custom content widths
    // These slots (leftContent, centerContent, rightContent) contain components
    // that have their natural width - the CSS ensures wrappers don't expand
    const leftContentWidth = leftContentRef.current?.offsetWidth || 0;
    const centerContentWidth = centerContentRef.current?.offsetWidth || 0;
    const rightContentWidth = rightContentRef.current?.offsetWidth || 0;

    // Calculate total fixed content and gaps
    const fixedContentWidth = leftContentWidth + centerContentWidth + rightContentWidth;
    const gapSpace = (leftContentWidth > 0 ? gap : 0) +
                     (centerContentWidth > 0 ? gap * 2 : 0) +
                     (rightContentWidth > 0 ? gap : 0);
    const availableForButtons = toolbarWidth - fixedContentWidth - gapSpace;

    // Calculate total width needed for all buttons (accounting for text buttons being wider)
    const calculateButtonsWidth = (items: EBToolbarItem[]) =>
      items.reduce((total, item) => total + (item.text ? textButtonWidth : iconButtonWidth), 0);

    const totalNeeded = calculateButtonsWidth(currentLeftItems) + calculateButtonsWidth(currentRightItems);

    if (totalNeeded <= availableForButtons) {
      // Everything fits - no overflow needed
      setLeftVisibleCount(currentLeftItems.length);
      setRightVisibleCount(currentRightItems.length);
      setMeasurementReady(true);
      return;
    }

    // Need overflow - reserve space for overflow button (same size as icon button)
    const overflowButtonWidth = BUTTON_WIDTH_REM * rootFontSize;
    const availableWidth = availableForButtons - overflowButtonWidth - gap;

    // Priority: left items stay visible longest, right items overflow first
    // Calculate how many items fit by iterating (needed because items have variable widths)
    const getButtonWidth = (item: EBToolbarItem) =>
      item.text ? textButtonWidth : iconButtonWidth;

    // First, try to fit all left items
    const leftItemsWidth = calculateButtonsWidth(currentLeftItems);
    if (leftItemsWidth <= availableWidth) {
      // All left items fit, see how many right items fit in remaining space
      let remainingWidth = availableWidth - leftItemsWidth;
      let rightFitting = 0;
      for (const item of currentRightItems) {
        const itemWidth = getButtonWidth(item);
        if (remainingWidth >= itemWidth) {
          remainingWidth -= itemWidth;
          rightFitting++;
        } else {
          break;
        }
      }
      setLeftVisibleCount(currentLeftItems.length);
      setRightVisibleCount(rightFitting);
    } else {
      // Not all left items fit - no right items, fit as many left as possible
      let remainingWidth = availableWidth;
      let leftFitting = 0;
      for (const item of currentLeftItems) {
        const itemWidth = getButtonWidth(item);
        if (remainingWidth >= itemWidth) {
          remainingWidth -= itemWidth;
          leftFitting++;
        } else {
          break;
        }
      }
      setLeftVisibleCount(leftFitting);
      setRightVisibleCount(0);
    }
    setMeasurementReady(true);
  }, []); // No dependencies - uses refs for latest values

  // Set up ResizeObserver for responsive recalculation
  useEffect(() => {
    const toolbar = toolbarRef.current;
    if (!toolbar) return;

    let rafId: number;
    const resizeObserver = new ResizeObserver(() => {
      // Debounce using requestAnimationFrame
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        calculateVisibleCounts();
      });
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


  const renderButton = (item: EBToolbarItem) => {
    const isPath = item.icon.startsWith('/') || item.icon.includes('.svg');

    // If item has visible text, render as a button with icon + text
    if (item.text) {
      return (
        <button
          key={item.id}
          id={item.buttonId}
          className="eb-toolbar-text-button"
          onClick={item.onClick}
          disabled={item.disabled}
          aria-label={item.label}
          data-testid={item.testId}
        >
          <Icon
            ionIcon={isPath ? undefined : item.icon}
            src={isPath ? item.icon : undefined}
            style={item.iconStyle}
          />
          <span>{item.text}</span>
        </button>
      );
    }

    return (
      <IconButton
        key={item.id}
        id={item.buttonId}
        ionIcon={isPath ? undefined : item.icon}
        src={isPath ? item.icon : undefined}
        onClick={item.onClick}
        disabled={item.disabled}
        ariaLabel={item.label}
        testId={item.testId}
        iconStyle={item.iconStyle}
      />
    );
  };

  // Visible items
  const leftVisible = leftItems.slice(0, leftVisibleCount);
  const rightVisible = rightItems.slice(0, rightVisibleCount);

  // Overflow items: right items first (they overflow first), then left items
  // Right items are reversed so rightmost appears first in menu
  const leftOverflow = leftItems.slice(leftVisibleCount);
  const rightOverflow = rightItems.slice(rightVisibleCount).reverse();
  const overflowItems = [...rightOverflow, ...leftOverflow];

  const renderOverflowMenu = () => {
    // Don't show overflow until measurement is complete to prevent flash
    if (!measurementReady || overflowItems.length === 0) return null;

    return (
      <>
        <IconButton
          ionIcon={ellipsisHorizontal}
          onClick={() => setModalOpen(true)}
          ariaLabel="More options"
          className="eb-overflow-trigger"
        />
        <IonModal
          isOpen={modalOpen}
          onDidDismiss={() => setModalOpen(false)}
          className="eb-toolbar-overflow-modal"
        >
          <EBToolbar
            title="More Options"
            titleAlign="left"
            rightContent={
              <IconButton
                ionIcon={close}
                ariaLabel="Close"
                onClick={() => setModalOpen(false)}
              />
            }
          />
          <IonContent>
            <IonList>
              {overflowItems.map((item) => {
                const isPath = item.icon.startsWith('/') || item.icon.includes('.svg');
                return (
                  <IonItem
                    key={item.id}
                    button
                    onClick={(e) => {
                      setModalOpen(false);
                      item.onClick?.(e);
                    }}
                    disabled={item.disabled}
                    data-testid={item.testId ? `${item.testId}-overflow` : undefined}
                  >
                    <Icon
                      ionIcon={isPath ? undefined : item.icon}
                      src={isPath ? item.icon : undefined}
                      size="1.25rem"
                      style={{ marginRight: '12px', ...item.iconStyle }}
                    />
                    <IonLabel>{item.label}</IonLabel>
                  </IonItem>
                );
              })}
            </IonList>
          </IonContent>
        </IonModal>
      </>
    );
  };

  const hasCenter = (title && titleAlign === 'center') || centerContent;
  const hasLeftTitle = title && titleAlign === 'left';
  const toolbarClasses = [
    'eb-toolbar',
    hasCenter && 'eb-toolbar--with-center',
    className,
  ].filter(Boolean).join(' ');

  // If children provided, render completely custom content
  if (children) {
    return (
      <div className={toolbarClasses} ref={toolbarRef} data-testid={testId}>
        {children}
      </div>
    );
  }

  return (
    <div className={toolbarClasses} ref={toolbarRef} data-testid={testId}>
      <div className="eb-toolbar-left">
        {leftContent && (
          <div ref={leftContentRef} className="eb-toolbar-custom-content">
            {leftContent}
          </div>
        )}
        {hasLeftTitle && <span className="eb-toolbar-title">{title}</span>}
        {leftVisible.map(renderButton)}
      </div>
      {hasCenter && (
        <div className="eb-toolbar-center">
          <div ref={centerContentRef} className="eb-toolbar-center-content">
            {centerContent || <span className="eb-toolbar-title">{title}</span>}
          </div>
        </div>
      )}
      <div className="eb-toolbar-right">
        {rightVisible.map(renderButton)}
        {renderOverflowMenu()}
        {rightContent && (
          <div ref={rightContentRef} className="eb-toolbar-custom-content">
            {rightContent}
          </div>
        )}
      </div>
    </div>
  );
};

export default EBToolbar;
