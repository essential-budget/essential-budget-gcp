/**
 * FullscreenOverlayContext - App-level fullscreen overlay system
 *
 * Provides a way to render content in a true fullscreen overlay that escapes
 * Ionic modal containment by using a React Portal to render outside the modal DOM.
 *
 * Supports animated transitions from a source element to fullscreen.
 *
 * Usage:
 *   const { showFullscreen, hideFullscreen } = useFullscreenOverlay();
 *
 *   // Without animation:
 *   showFullscreen(<MyComponent />);
 *
 *   // With animation from source element:
 *   const buttonRef = useRef<HTMLElement>(null);
 *   showFullscreen(<MyComponent />, buttonRef.current);
 */

import {
  createContext,
  useContext,
  useState,
  useCallback,
  useEffect,
  useRef,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { IconButton } from '@/core/components/IconButton';
import { contractOutline } from 'ionicons/icons';
import './FullscreenOverlay.scss';

interface SourceRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface FullscreenOverlayContextValue {
  /** Show content in fullscreen. Optionally pass source element for animated transition. */
  showFullscreen: (
    content: ReactNode,
    sourceElement?: HTMLElement | null,
  ) => void;
  hideFullscreen: () => void;
  isVisible: boolean;
}

const FullscreenOverlayContext =
  createContext<FullscreenOverlayContextValue | null>(null);

export function FullscreenOverlayProvider({
  children,
}: {
  children: ReactNode;
}) {
  const [content, setContent] = useState<ReactNode>(null);
  const [isVisible, setIsVisible] = useState(false);
  const [isClosing, setIsClosing] = useState(false);
  const [sourceRect, setSourceRect] = useState<SourceRect | null>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  const showFullscreen = useCallback(
    (newContent: ReactNode, sourceElement?: HTMLElement | null) => {
      // Capture source element's position if provided
      if (sourceElement) {
        const rect = sourceElement.getBoundingClientRect();
        setSourceRect({
          x: rect.left + rect.width / 2,
          y: rect.top + rect.height / 2,
          width: rect.width,
          height: rect.height,
        });
      } else {
        setSourceRect(null);
      }

      setContent(newContent);
      setIsClosing(false);
      setIsVisible(true);
    },
    [],
  );

  const hideFullscreen = useCallback(() => {
    setIsClosing(true);
    // Wait for closing animation before hiding
    setTimeout(() => {
      setIsVisible(false);
      setIsClosing(false);
      setContent(null);
      setSourceRect(null);
    }, 250);
  }, []);

  // Handle escape key to close - capture phase to intercept before dialog
  useEffect(() => {
    if (!isVisible) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        // Stop propagation so the escape doesn't also close the dialog
        e.stopPropagation();
        e.preventDefault();
        hideFullscreen();
      }
    };

    // Use capture phase to intercept the event before it reaches the dialog
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isVisible, hideFullscreen]);

  // Calculate CSS custom properties for animation
  const getAnimationStyle = (): React.CSSProperties => {
    if (!sourceRect) return {};

    // Target is center of viewport
    const targetX = window.innerWidth / 2;
    const targetY = window.innerHeight / 2;

    // Calculate the target size (use smaller dimension for animation scale reference)
    const targetSize = Math.min(
      window.innerWidth - 32,
      window.innerHeight - 32,
    );

    // Scale factor from source to target
    const scale = sourceRect.width / targetSize;

    // Translation from target center to source center
    const translateX = sourceRect.x - targetX;
    const translateY = sourceRect.y - targetY;

    return {
      '--source-translate-x': `${translateX}px`,
      '--source-translate-y': `${translateY}px`,
      '--source-scale': scale,
    } as React.CSSProperties;
  };

  // Get portal root element
  const portalRoot = document.getElementById('portal-root');

  const overlayClasses = [
    'fullscreen-overlay-portal',
    sourceRect ? 'animated' : '',
    isClosing ? 'closing' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const contentClasses = [
    'fullscreen-overlay-content',
    sourceRect ? 'animated' : '',
    isClosing ? 'closing' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <FullscreenOverlayContext.Provider
      value={{ showFullscreen, hideFullscreen, isVisible }}
    >
      {children}
      {portalRoot &&
        isVisible &&
        createPortal(
          <div
            className={overlayClasses}
            onClick={hideFullscreen}
            style={getAnimationStyle()}
          >
            <IconButton
              ionIcon={contractOutline}
              onClick={(e) => {
                e.stopPropagation();
                hideFullscreen();
              }}
              ariaLabel="Exit fullscreen"
              className="fullscreen-overlay-close-button"
            />
            <div
              ref={contentRef}
              className={contentClasses}
              onClick={(e) => e.stopPropagation()}
            >
              {content}
            </div>
          </div>,
          portalRoot,
        )}
    </FullscreenOverlayContext.Provider>
  );
}

export function useFullscreenOverlay(): FullscreenOverlayContextValue {
  const context = useContext(FullscreenOverlayContext);
  if (!context) {
    throw new Error(
      'useFullscreenOverlay must be used within FullscreenOverlayProvider',
    );
  }
  return context;
}
