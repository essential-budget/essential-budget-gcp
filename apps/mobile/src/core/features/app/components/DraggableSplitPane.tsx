import React, { useState, useRef, useEffect } from 'react';
import { IonSplitPane, IonPage } from '@ionic/react';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { useLocation } from 'react-router-dom';
import { ROUTES } from '@/core/features/app/Routes';

// ============================================================================
// SPLIT PANE WIDTH CONFIGURATION
// ============================================================================
// Change these values to adjust the resizable panel dimensions:

/**
 * MAX_MENU_WIDTH: The maximum width the panel can be resized to
 * Users cannot drag the panel wider than this width
 */
const MAX_MENU_WIDTH = 350;

/**
 * DEFAULT_MENU_WIDTH: The initial width of the side panel when first loaded
 * This is the starting width users will see when opening the app
 */
const DEFAULT_MENU_WIDTH = 250;

/**
 * MIN_MENU_WIDTH: The minimum width the panel can be resized to
 * Users cannot drag the panel narrower than this width
 */
const MIN_MENU_WIDTH = 10;

// ============================================================================

interface DraggableSplitPaneProps {
  contentId: string;
  when: boolean;
  menu?: React.ReactNode;
  children: React.ReactNode;
  minWidth?: number;
  maxWidth?: number;
}

const DraggableSplitPane: React.FC<DraggableSplitPaneProps> = ({
  contentId,
  menu,
  children,
  minWidth = MIN_MENU_WIDTH,
  maxWidth = MAX_MENU_WIDTH,
}) => {
  const { preferences, isMobile } = useApp();
  const [menuWidth, setMenuWidth] = useState(() => DEFAULT_MENU_WIDTH);
  const [isDragging, setIsDragging] = useState(false);
  const [handlePosition, setHandlePosition] = useState(
    () => DEFAULT_MENU_WIDTH,
  );
  const dragHandleRef = useRef<HTMLDivElement>(null);
  const startXRef = useRef<number>(0);
  const startWidthRef = useRef<number>(DEFAULT_MENU_WIDTH);
  const location = useLocation();

  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (!isDragging || !dragHandleRef.current) return;

      const deltaX = e.clientX - startXRef.current;
      const unconstrained = startWidthRef.current + deltaX;
      const newWidth = Math.min(Math.max(unconstrained, minWidth), maxWidth);

      // Update width for panel
      setMenuWidth(newWidth);

      // Directly update handle position in DOM to avoid React state delays
      const handleElement = dragHandleRef.current;
      const newLeft = newWidth - 6;
      handleElement.style.left = `${newLeft}px`;

      e.preventDefault();
    };

    const handleMouseUp = () => {
      setIsDragging(false);
      // Sync handlePosition state with the actual menu width
      setHandlePosition(menuWidth);
      document.body.style.userSelect = '';
      document.body.style.cursor = '';
    };

    if (isDragging) {
      document.addEventListener('mousemove', handleMouseMove);
      document.addEventListener('mouseup', handleMouseUp);
    }

    return () => {
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
    };
  }, [isDragging, maxWidth, minWidth]);

  // Keep handle position in sync with menu width when not dragging
  useEffect(() => {
    if (!isDragging) {
      setHandlePosition(menuWidth);
    }
  }, [menuWidth, isDragging]);

  const handleMouseDown = (e: React.MouseEvent) => {
    setIsDragging(true);
    startXRef.current = e.clientX;
    startWidthRef.current = menuWidth;
    setHandlePosition(menuWidth);
    document.body.style.userSelect = 'none';
    document.body.style.cursor = 'col-resize';
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    const step = 10;
    if (e.key === 'ArrowLeft') {
      const newWidth = Math.max(menuWidth - step, minWidth);
      setMenuWidth(newWidth);
      setHandlePosition(newWidth);
    } else if (e.key === 'ArrowRight') {
      const newWidth = Math.min(menuWidth + step, maxWidth);
      setMenuWidth(newWidth);
      setHandlePosition(newWidth);
    }
  };

  // Never show split pane on mobile devices or login page
  if (!preferences.isMenuOpen || location.pathname === ROUTES.LOGIN || isMobile) {
    return <>{children}</>;
  }

  return (
    <IonPage>
      <IonSplitPane
        contentId={contentId}
        when={preferences.isMenuOpen && !isMobile}
        style={{
          '--side-width': `${menuWidth}px`,
          '--side-max-width': `${menuWidth}px`,
          '--side-min-width': `${menuWidth}px`,
        }}
      >
        {menu}
        {children}
      </IonSplitPane>
      {preferences.isMenuOpen && (
        <div
          ref={dragHandleRef}
          role="separator"
          aria-label="Resize split pane"
          aria-valuemin={minWidth}
          aria-valuemax={maxWidth}
          aria-valuenow={menuWidth}
          tabIndex={0}
          onMouseDown={handleMouseDown}
          onKeyDown={handleKeyDown}
          style={{
            position: 'fixed',
            left: `${handlePosition - 6}px`, // Position at edge without transform
            top: 0,
            bottom: 0,
            width: '12px',
            cursor: 'col-resize',
            zIndex: 9999,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: 'rgba(var(--ion-color-step-100-rgb), 0.2)',
          }}
          className="ion-hide-md-down"
        >
          <div
            style={{
              width: '4px',
              height: '40px',
              borderRadius: '2px',
              backgroundColor: isDragging
                ? 'var(--ion-color-medium)'
                : 'var(--ion-color-medium-shade)',
              opacity: isDragging ? 1 : 0.6,
              transition: 'opacity 0.2s ease',
            }}
          />
        </div>
      )}
    </IonPage>
  );
};

export default DraggableSplitPane;
