import React, { useState, useRef, useEffect } from 'react';
import { IonSplitPane, IonPage } from '@ionic/react';
import { useApp } from '@/contexts/AppContext';
import { useLocation } from 'react-router-dom';
import { ROUTES } from '@/types/Routes';

const DEFAULT_MENU_WIDTH = 304;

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
  minWidth = 10,
  maxWidth = DEFAULT_MENU_WIDTH + 100,
}) => {
  const { preferences } = useApp();
  const [menuWidth, setMenuWidth] = useState(() => DEFAULT_MENU_WIDTH);
  const [isDragging, setIsDragging] = useState(false);
  const dragHandleRef = useRef<HTMLDivElement>(null);
  const startXRef = useRef<number>(0);
  const startWidthRef = useRef<number>(DEFAULT_MENU_WIDTH);
  const location = useLocation();

  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (!isDragging) return;

      const deltaX = e.clientX - startXRef.current;
      const newWidth = Math.min(
        Math.max(startWidthRef.current + deltaX, minWidth),
        maxWidth,
      );
      setMenuWidth(newWidth);
      e.preventDefault();
    };

    const handleMouseUp = () => {
      setIsDragging(false);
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

  const handleMouseDown = (e: React.MouseEvent) => {
    setIsDragging(true);
    startXRef.current = e.clientX;
    startWidthRef.current = menuWidth;
    document.body.style.userSelect = 'none';
    document.body.style.cursor = 'col-resize';
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    const step = 10;
    if (e.key === 'ArrowLeft') {
      setMenuWidth((prev) => Math.max(prev - step, minWidth));
    } else if (e.key === 'ArrowRight') {
      setMenuWidth((prev) => Math.min(prev + step, maxWidth));
    }
  };

  if (!preferences.isMenuOpen || location.pathname === ROUTES.LOGIN) {
    return <>{children}</>;
  }

  return (
    <IonPage>
      <IonSplitPane
        contentId={contentId}
        when={preferences.isMenuOpen}
        style={{
          '--side-width': `${menuWidth}px`,
          '--side-max-width': `${menuWidth}px`,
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
            left: preferences.isMenuOpen ? `${menuWidth}px` : 0,
            top: 0,
            bottom: 0,
            width: '12px',
            cursor: 'col-resize',
            zIndex: 9999,
            transform: 'translateX(-50%)',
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
