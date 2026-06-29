import React, { useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  useFloating,
  autoUpdate,
  offset,
  flip,
  shift,
  size,
} from '@floating-ui/react-dom';
import clsx from 'clsx';
import './Popover.scss';

interface PopoverProps {
  isOpen: boolean;
  onClose: () => void;
  triggerRef: React.RefObject<HTMLElement | null>;
  children: React.ReactNode;
  className?: string;
  width?: number;
  maxHeight?: number;
  placement?:
    | 'top'
    | 'top-start'
    | 'top-end'
    | 'bottom'
    | 'bottom-start'
    | 'bottom-end';
}

const Popover: React.FC<PopoverProps> = ({
  isOpen,
  onClose,
  triggerRef,
  children,
  className,
  width = 280,
  maxHeight = 400,
  placement = 'bottom-start',
}) => {
  const popoverRef = useRef<HTMLDivElement>(null);
  const portalRoot = document.getElementById('portal-root');

  const { x, y, strategy, update, refs } = useFloating({
    open: isOpen,
    placement,
    middleware: [
      offset(8),
      flip({
        fallbackPlacements: [
          'top-start',
          'bottom-start',
          'top-end',
          'bottom-end',
        ],
        padding: 8,
      }),
      shift({ padding: 8 }),
      size({
        apply({ availableHeight, elements, rects }) {
          // Get the viewport height
          const viewportHeight = window.innerHeight;
          // Account for the element's distance from the top of the viewport
          const elementTop = rects.floating.y;
          // Calculate the actual available height from the element's position to the bottom of the viewport
          const availableSpaceBelow = viewportHeight - elementTop;

          // Use the minimum of:
          // 1. maxHeight prop
          // 2. Available space in the viewport from the element's position
          // 3. Available height from floating-ui calculations
          const finalHeight = Math.min(
            maxHeight,
            Math.max(100, availableSpaceBelow - 16), // Ensure minimum height of 100px, subtract padding
            availableHeight,
          );

          Object.assign(elements.floating.style, {
            maxHeight: `${finalHeight}px`,
            overflowY: 'auto',
          });
        },
        padding: 8,
      }),
    ],
    whileElementsMounted: (reference, floating, update) =>
      autoUpdate(reference, floating, update, {
        ancestorScroll: true,
        ancestorResize: true,
        elementResize: true,
      }),
  });

  const isPositioned = x !== null && y !== null;

  useEffect(() => {
    if (!isOpen || !triggerRef.current || !popoverRef.current) return;

    refs.setReference(triggerRef.current);
    refs.setFloating(popoverRef.current);

    requestAnimationFrame(() => {
      update();
    });
  }, [isOpen, triggerRef, refs, update]);

  useEffect(() => {
    if (!isOpen) return;

    const handleClickOutside = (event: MouseEvent) => {
      if (
        popoverRef.current &&
        !popoverRef.current.contains(event.target as Node) &&
        !triggerRef.current?.contains(event.target as Node)
      ) {
        onClose();
      }
    };

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [isOpen, onClose, triggerRef]);

  if (!isOpen || !portalRoot) return null;

  return createPortal(
    <div
      ref={popoverRef}
      className={clsx('popover-container', className)}
      style={{
        position: strategy,
        top: 0,
        left: 0,
        width: `${width}px`,
        transform: `translate3d(${Math.round(x ?? 0)}px, ${Math.round(y ?? 0)}px, 0)`,
        zIndex: 99999,
        opacity: isPositioned ? 1 : 0,
        transition: 'opacity 0.15s ease-in-out',
      }}
    >
      <div className="popover-content">{children}</div>
    </div>,
    portalRoot,
  );
};

export default Popover;
