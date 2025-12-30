/**
 * EBToolbar - Responsive toolbar with automatic overflow handling
 *
 * @see /docs/core-platform/features/ui/eb-toolbar.md for full documentation
 */
import React, { useState, useRef, ReactNode } from 'react';
import { IonModal, IonContent, IonList, IonItem, IonLabel } from '@ionic/react';
import { ellipsisHorizontal, close } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import { IconButton } from '@/core/components/IconButton';
import { useToolbarOverflow } from './useToolbarOverflow';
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
  /** Disable overflow - always show all items (useful for modal headers) */
  disableOverflow?: boolean;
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
  rightContent,
  children,
  disableOverflow = false,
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
  });

  // When overflow is disabled, show all items
  const leftVisibleCount = disableOverflow ? leftItems.length : overflowResult.leftVisibleCount;
  const rightVisibleCount = disableOverflow ? rightItems.length : overflowResult.rightVisibleCount;
  const measurementReady = disableOverflow ? true : overflowResult.measurementReady;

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

  const hasOverflow = measurementReady && overflowItems.length > 0;

  const renderOverflowMenu = () => {
    if (!hasOverflow) return null;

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
              <IconButton ionIcon={close} ariaLabel="Close" onClick={() => setModalOpen(false)} />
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
  const toolbarClasses = ['eb-toolbar', hasCenter && 'eb-toolbar--with-center', className]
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
