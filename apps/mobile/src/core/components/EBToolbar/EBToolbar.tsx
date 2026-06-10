/**
 * EBToolbar - Responsive toolbar with automatic overflow handling
 *
 * @see /docs/core-platform/features/ui/eb-toolbar.md for full documentation
 */
import React, { useState, useRef, ReactNode } from 'react';
import { IonList, IonItem, IonLabel } from '@ionic/react';
import { ellipsisHorizontalOutline } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import { IconButton } from '@/core/components/IconButton';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import { useToolbarOverflow } from './useToolbarOverflow';
import './EBToolbar.scss';

export interface EBToolbarItem {
  id: string;
  /** Icon - ionicons icon object or path to SVG (not needed if using render) */
  icon?: string;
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
  /** Custom render function - when provided, replaces the default icon button rendering */
  render?: () => React.ReactNode;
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
  /** Expand center content to fill available space (use for searchbars) */
  expandCenterContent?: boolean;
  /** Center content absolutely on full toolbar width (ignores left/right item widths) */
  absoluteCenter?: boolean;
  /** Custom right content (rendered after rightItems) - for buttons, settings, etc. */
  rightContent?: ReactNode;
  /** Completely custom content (overrides all other props) */
  children?: ReactNode;
  /** Disable overflow - always show all items (useful for modal headers) */
  disableOverflow?: boolean;
  /** Position of overflow menu - 'right' (default) or 'left'. When 'left', left items overflow first */
  overflowPosition?: 'left' | 'right';
  /** Test ID for the toolbar */
  testId?: string;
  /** Additional CSS class */
  className?: string;
}

/**
 * EBToolbar - Custom toolbar with dynamic overflow
 *
 * Fixed 64px height, doesn't scale with font preference.
 * Automatically collapses items into a single overflow menu on the right.
 *
 * Priority: Left items are shown first, right items overflow first.
 */
const EBToolbar: React.FC<EBToolbarProps> = ({
  leftItems = [],
  rightItems = [],
  title,
  titleAlign = 'center',
  leftContent,
  centerContent,
  expandCenterContent = false,
  absoluteCenter = false,
  rightContent,
  children,
  disableOverflow = false,
  overflowPosition = 'right',
  testId,
  className,
}) => {
  const toolbarRef = useRef<HTMLDivElement>(null);
  const leftContentRef = useRef<HTMLDivElement>(null);
  const centerContentRef = useRef<HTMLDivElement>(null);
  const rightContentRef = useRef<HTMLDivElement>(null);
  const leftButtonsRef = useRef<HTMLDivElement>(null);
  const rightButtonsRef = useRef<HTMLDivElement>(null);
  const [modalOpen, setModalOpen] = useState(false);

  // Skip overflow calculation when disabled
  const overflowResult = useToolbarOverflow({
    leftItems: disableOverflow ? [] : leftItems,
    rightItems: disableOverflow ? [] : rightItems,
    toolbarRef,
    leftButtonsRef,
    rightButtonsRef,
    leftContentRef,
    centerContentRef,
    rightContentRef,
    reverseOverflow: overflowPosition === 'left',
    absoluteCenter,
  });

  // When overflow is disabled, show all items
  const leftVisibleCount = disableOverflow
    ? leftItems.length
    : overflowResult.leftVisibleCount;
  const rightVisibleCount = disableOverflow
    ? rightItems.length
    : overflowResult.rightVisibleCount;
  const measurementReady = disableOverflow
    ? true
    : overflowResult.measurementReady;

  const renderButton = (item: EBToolbarItem) => {
    // Custom render function takes precedence
    // Wrap in span to ensure single DOM element for measurement
    if (item.render) {
      return (
        <span key={item.id} className="eb-toolbar-render-item">
          {item.render()}
        </span>
      );
    }

    // Default rendering requires an icon
    if (!item.icon) {
      console.warn(
        `EBToolbarItem "${item.id}" has no icon and no render function`,
      );
      return null;
    }

    const isPath = item.icon.startsWith('/') || item.icon.includes('.svg');
    const isLucide = item.isLucideIcon === true;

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
            icon={isLucide ? item.icon : undefined}
            ionIcon={!isLucide && !isPath ? item.icon : undefined}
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
        icon={isLucide ? item.icon : undefined}
        ionIcon={!isLucide && !isPath ? item.icon : undefined}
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

  // Overflow items order depends on overflow position
  const leftOverflow = leftItems.slice(leftVisibleCount);
  const rightOverflow = rightItems.slice(rightVisibleCount);
  const overflowItems =
    overflowPosition === 'left'
      ? [...leftOverflow, ...rightOverflow] // Left items overflow first
      : [...rightOverflow, ...leftOverflow]; // Right items overflow first (default)

  const hasOverflow = measurementReady && overflowItems.length > 0;

  const renderOverflowMenu = () => {
    if (!hasOverflow) return null;

    return (
      <>
        <IconButton
          ionIcon={ellipsisHorizontalOutline}
          onClick={() => setModalOpen(true)}
          ariaLabel="More options"
          className="eb-overflow-trigger"
        />
        <StandardModalLayout
          isOpen={modalOpen}
          onClose={() => setModalOpen(false)}
          title="More Options"
          className="eb-toolbar-overflow-modal"
        >
          <IonList>
            {overflowItems.map((item) => {
              // Items with render function - show rendered component with label
              // Clicking anywhere on the item triggers a click on the inner button
              if (item.render) {
                const handleItemClick = (e: React.MouseEvent) => {
                  const button = (e.currentTarget as HTMLElement).querySelector(
                    'button',
                  );
                  button?.click();
                };
                return (
                  <IonItem
                    key={item.id}
                    button
                    detail={false}
                    onClick={handleItemClick}
                  >
                    <div
                      style={{
                        marginRight: '12px',
                        display: 'flex',
                        alignItems: 'center',
                      }}
                      onClick={(e) => e.stopPropagation()}
                    >
                      {item.render()}
                    </div>
                    <IonLabel>{item.label}</IonLabel>
                  </IonItem>
                );
              }

              const isPath =
                item.icon?.startsWith('/') || item.icon?.includes('.svg');
              const isLucide = item.isLucideIcon === true;
              return (
                <IonItem
                  key={item.id}
                  button
                  onClick={(e) => {
                    setModalOpen(false);
                    item.onClick?.(e);
                  }}
                  disabled={item.disabled}
                  data-testid={
                    item.testId ? `${item.testId}-overflow` : undefined
                  }
                >
                  {item.icon && (
                    <Icon
                      icon={isLucide ? item.icon : undefined}
                      ionIcon={!isLucide && !isPath ? item.icon : undefined}
                      src={isPath ? item.icon : undefined}
                      size="1.25rem"
                      style={{ marginRight: '12px', ...item.iconStyle }}
                    />
                  )}
                  <IonLabel>{item.label}</IonLabel>
                </IonItem>
              );
            })}
          </IonList>
        </StandardModalLayout>
      </>
    );
  };

  const hasCenter = (title && titleAlign === 'center') || centerContent;
  const hasLeftTitle = title && titleAlign === 'left';
  // Only use absolute center when there's no overflow - prevents overlap when items collapse
  const useAbsoluteCenter = absoluteCenter && !hasOverflow;
  const toolbarClasses = [
    'eb-toolbar',
    hasCenter && 'eb-toolbar--with-center',
    useAbsoluteCenter && 'eb-toolbar--absolute-center',
    className,
  ]
    .filter(Boolean)
    .join(' ');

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
      {/* Hidden measurement container - only needed when overflow is enabled */}
      {!disableOverflow && (
        <div className="eb-toolbar-measure" aria-hidden="true">
          <div ref={leftButtonsRef} className="eb-toolbar-measure-group">
            {leftItems.map(renderButton)}
          </div>
          <div ref={rightButtonsRef} className="eb-toolbar-measure-group">
            {rightItems.map(renderButton)}
          </div>
        </div>
      )}

      {/* Visible toolbar content */}
      <div className="eb-toolbar-left">
        {leftContent && (
          <div ref={leftContentRef} className="eb-toolbar-custom-content">
            {leftContent}
          </div>
        )}
        {hasLeftTitle && <span className="eb-toolbar-title">{title}</span>}
        {leftVisible.map(renderButton)}
        {overflowPosition === 'left' && renderOverflowMenu()}
      </div>

      {hasCenter && (
        <div className="eb-toolbar-center">
          <div
            ref={centerContentRef}
            className={`eb-toolbar-center-content${expandCenterContent ? ' eb-toolbar-center-content--expand' : ''}`}
          >
            {centerContent || <span className="eb-toolbar-title">{title}</span>}
          </div>
        </div>
      )}

      <div className="eb-toolbar-right">
        {rightVisible.map(renderButton)}
        {overflowPosition === 'right' && renderOverflowMenu()}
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
