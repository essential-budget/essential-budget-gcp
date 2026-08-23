import React, { useState } from 'react';
import { informationCircleOutline, closeOutline } from 'ionicons/icons';
import { IconButton } from '@/core/components/IconButton';
import {
  useFloating,
  autoUpdate,
  offset,
  flip,
  shift,
  useClick,
  useDismiss,
  useRole,
  useInteractions,
  FloatingPortal,
  size,
} from '@floating-ui/react';
import './InfoPopover.css';

interface InfoPopoverProps {
  content: string | React.ReactNode;
  triggerId?: string;
  iconSize?: number;
  style?: React.CSSProperties;
}

const InfoPopover: React.FC<InfoPopoverProps> = ({
  content,
  triggerId,
  iconSize = 25,
  style = {},
}) => {
  const [isOpen, setIsOpen] = useState(false);

  // Get the font scale factor from CSS variable (defaults to 1)
  const getFontScaleFactor = () => {
    const value = getComputedStyle(document.documentElement)
      .getPropertyValue('--user-font-scale-factor')
      .trim();
    return value ? parseFloat(value) : 1;
  };

  const { refs, floatingStyles, context } = useFloating({
    open: isOpen,
    onOpenChange: setIsOpen,
    placement: 'top',
    middleware: [
      offset(10 * getFontScaleFactor()),
      flip({
        fallbackAxisSideDirection: 'start',
        padding: 8 * getFontScaleFactor(),
      }),
      shift({ padding: 8 * getFontScaleFactor() }),
      size({
        padding: 8 * getFontScaleFactor(),
        apply({ availableWidth, availableHeight, elements }) {
          const scaleFactor = getFontScaleFactor();
          Object.assign(elements.floating.style, {
            maxWidth: `${Math.min(availableWidth, 400 * scaleFactor)}px`,
            maxHeight: `${availableHeight}px`,
          });
        },
      }),
    ],
    whileElementsMounted: autoUpdate,
  });

  const click = useClick(context, {
    event: 'mousedown',
  });
  const dismiss = useDismiss(context, {
    outsidePressEvent: 'mousedown',
    bubbles: false,
  });
  const role = useRole(context);

  const { getReferenceProps, getFloatingProps } = useInteractions([
    click,
    dismiss,
    role,
  ]);

  // Scale iconSize with font scale factor
  const scaledIconSize = iconSize * getFontScaleFactor();
  const scaledButtonSize = scaledIconSize + 16 * getFontScaleFactor();

  return (
    <>
      <div
        id={triggerId}
        ref={refs.setReference}
        {...getReferenceProps()}
        style={{ display: 'inline-block' }}
      >
        <IconButton
          ionIcon={informationCircleOutline}
          ariaLabel="More information"
          className="info-popover-button"
          onMouseDown={(e) => e.preventDefault()}
          // Explicit accent, NOT inherited. This trigger is tappable, and the
          // accent is what says so. It used to inherit whatever its parent
          // painted, which meant moving FieldLabel's text off the accent (so
          // labels stopped reading as links) silently demoted every info
          // circle beside them to the same muted grey - taking the affordance
          // off a control while fixing the colour of static text next to it.
          iconStyle={{
            fontSize: `${scaledIconSize}px`,
            color: 'var(--ion-color-primary)',
          }}
          style={{
            height: `${scaledButtonSize}px`,
            width: `${scaledButtonSize}px`,
            minHeight: `${scaledButtonSize}px`,
            minWidth: `${scaledButtonSize}px`,
            margin: '0',
            ...style,
          }}
        />
      </div>
      {isOpen && (
        <FloatingPortal>
          <div className="info-popover-backdrop" />
          <div
            ref={refs.setFloating}
            className="info-popover-floating"
            style={floatingStyles}
            {...getFloatingProps()}
          >
            <IconButton
              ionIcon={closeOutline}
              ariaLabel="Close"
              className="info-popover-close-button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => {
                e?.stopPropagation();
                setIsOpen(false);
              }}
            />
            <div className="info-popover-text">
              {typeof content === 'string' ? (
                <p style={{ margin: 0 }}>{content}</p>
              ) : (
                content
              )}
            </div>
          </div>
        </FloatingPortal>
      )}
    </>
  );
};

export default InfoPopover;
