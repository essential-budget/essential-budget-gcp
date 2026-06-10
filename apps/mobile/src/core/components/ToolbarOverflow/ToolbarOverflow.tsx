import React, { useState, useRef, useEffect, useCallback, useId } from 'react';
import { IonPopover, IonList, IonItem, IonLabel } from '@ionic/react';
import { Icon } from '@/core/components/Icon';
import { IconButton } from '@/core/components/IconButton';
import { ellipsisHorizontalOutline } from 'ionicons/icons';
import './ToolbarOverflow.scss';

export interface ToolbarItem {
  id: string;
  /** Icon source - either ionicons icon or path to SVG */
  icon: string;
  /** Accessible label for the button */
  label: string;
  /** Click handler */
  onClick: () => void;
  /** Whether the button is disabled */
  disabled?: boolean;
  /** Optional test ID */
  testId?: string;
  /** Whether this is a Lucide icon (needs scaling class) */
  isLucideIcon?: boolean;
}

interface ToolbarOverflowProps {
  /** Array of toolbar items to display */
  items: ToolbarItem[];
  /**
   * Maximum number of items to show before overflow.
   * If not specified, auto-calculates based on container width.
   */
  maxVisible?: number;
  /** Slot position in IonToolbar */
  slot?: 'start' | 'end';
  /** Optional class name */
  className?: string;
}

/** Size of each button including gap (44px button + 4px gap) */
const BUTTON_SIZE = 48;
/** Minimum width needed for overflow button */
const OVERFLOW_BUTTON_WIDTH = 48;

/**
 * ToolbarOverflow - Displays toolbar buttons with overflow menu
 *
 * When there are more items than can fit, excess items collapse into
 * a "..." overflow menu. Uses fixed 44px touch targets for WCAG compliance.
 *
 * @example
 * <ToolbarOverflow
 *   items={[
 *     { id: 'add', icon: add, label: 'Add', onClick: handleAdd },
 *     { id: 'edit', icon: '/assets/icons/pencil.svg', label: 'Edit', onClick: handleEdit, isLucideIcon: true },
 *   ]}
 *   maxVisible={3}
 * />
 */
const ToolbarOverflow: React.FC<ToolbarOverflowProps> = ({
  items,
  maxVisible,
  slot = 'end',
  className,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [visibleCount, setVisibleCount] = useState(maxVisible ?? items.length);
  const [popoverOpen, setPopoverOpen] = useState(false);
  // Generate unique ID for trigger-based popover
  const triggerId = useId().replace(/:/g, '-');

  // Calculate how many items can fit based on container width
  const calculateVisibleCount = useCallback(() => {
    if (maxVisible !== undefined) {
      setVisibleCount(Math.min(maxVisible, items.length));
      return;
    }

    const container = containerRef.current;
    if (!container) return;

    const containerWidth = container.offsetWidth;
    const totalItemsWidth = items.length * BUTTON_SIZE;

    if (totalItemsWidth <= containerWidth) {
      // All items fit
      setVisibleCount(items.length);
    } else {
      // Calculate how many fit with overflow button
      const availableWidth = containerWidth - OVERFLOW_BUTTON_WIDTH;
      const fittingCount = Math.floor(availableWidth / BUTTON_SIZE);
      setVisibleCount(Math.max(0, fittingCount));
    }
  }, [items.length, maxVisible]);

  // Observe container resize
  useEffect(() => {
    const container = containerRef.current;
    if (!container || maxVisible !== undefined) {
      calculateVisibleCount();
      return;
    }

    let rafId: number;
    const resizeObserver = new ResizeObserver(() => {
      // Debounce using requestAnimationFrame
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        calculateVisibleCount();
      });
    });

    resizeObserver.observe(container);
    calculateVisibleCount();

    return () => {
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
    };
  }, [calculateVisibleCount, maxVisible]);

  const visibleItems = items.slice(0, visibleCount);
  const overflowItems = items.slice(visibleCount);
  const hasOverflow = overflowItems.length > 0;

  const handleItemClick = (item: ToolbarItem) => {
    setPopoverOpen(false);
    item.onClick();
  };

  const renderButton = (item: ToolbarItem) => {
    const isIoniconOrSvg =
      item.icon.startsWith('/') || item.icon.includes('.svg');

    return (
      <IconButton
        key={item.id}
        onClick={item.onClick}
        disabled={item.disabled}
        title={item.label}
        ariaLabel={item.label}
        testId={item.testId}
        className="toolbar-overflow-button"
        ionIcon={isIoniconOrSvg ? undefined : item.icon}
        src={isIoniconOrSvg ? item.icon : undefined}
      />
    );
  };

  return (
    <div
      ref={containerRef}
      className={`toolbar-overflow ${className ?? ''}`}
      data-slot={slot}
    >
      {visibleItems.map(renderButton)}

      {hasOverflow && (
        <>
          <IconButton
            id={`toolbar-overflow-trigger-${triggerId}`}
            onClick={() => setPopoverOpen(true)}
            title="More options"
            ariaLabel="More options"
            className="toolbar-overflow-button toolbar-overflow-trigger"
            testId="toolbar-overflow-menu"
            ionIcon={ellipsisHorizontalOutline}
          />

          <IonPopover
            isOpen={popoverOpen}
            onDidDismiss={() => setPopoverOpen(false)}
            trigger={`toolbar-overflow-trigger-${triggerId}`}
            triggerAction="click"
            className="toolbar-overflow-popover"
            dismissOnSelect
          >
            <IonList>
              {overflowItems.map((item) => {
                const isIoniconOrSvg =
                  item.icon.startsWith('/') || item.icon.includes('.svg');

                return (
                  <IonItem
                    key={item.id}
                    button
                    onClick={() => handleItemClick(item)}
                    disabled={item.disabled}
                    data-testid={
                      item.testId ? `${item.testId}-overflow` : undefined
                    }
                  >
                    <Icon
                      slot="start"
                      ionIcon={isIoniconOrSvg ? undefined : item.icon}
                      src={isIoniconOrSvg ? item.icon : undefined}
                    />
                    <IonLabel>{item.label}</IonLabel>
                  </IonItem>
                );
              })}
            </IonList>
          </IonPopover>
        </>
      )}
    </div>
  );
};

export default ToolbarOverflow;
