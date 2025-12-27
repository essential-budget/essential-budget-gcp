import React, { useState } from 'react';
import { IonButton, IonIcon } from '@ionic/react';
import { informationCircleOutline, closeOutline } from 'ionicons/icons';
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
  iconSize = 25,
  style = {},
}) => {
  const [isOpen, setIsOpen] = useState(false);

  const { refs, floatingStyles, context } = useFloating({
    open: isOpen,
    onOpenChange: setIsOpen,
    placement: 'top',
    middleware: [
      offset(10),
      flip({
        fallbackAxisSideDirection: 'start',
        padding: 8,
      }),
      shift({ padding: 8 }),
      size({
        padding: 8,
        apply({ availableWidth, availableHeight, elements }) {
          Object.assign(elements.floating.style, {
            maxWidth: `${Math.min(availableWidth, 400)}px`,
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

  return (
    <>
      <div
        ref={refs.setReference}
        {...getReferenceProps()}
        style={{ display: 'inline-block' }}
      >
        <IonButton
          fill="clear"
          className="info-popover-button"
          onMouseDown={(e) => e.preventDefault()}
          style={{
            '--padding-start': '4px',
            '--padding-end': '4px',
            '--padding-top': '4px',
            '--padding-bottom': '4px',
            '--ripple-color': 'transparent',
            '--border-radius': '50%',
            height: `${iconSize + 16}px`,
            width: `${iconSize + 16}px`,
            minHeight: `${iconSize + 16}px`,
            minWidth: `${iconSize + 16}px`,
            margin: '0',
            borderRadius: '50%',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            verticalAlign: 'middle',
            ...style,
          }}
        >
          <IonIcon
            icon={informationCircleOutline}
            slot="icon-only"
            className="info-popover-icon"
            style={{
              fontSize: `${iconSize}px`,
              width: `${iconSize}px`,
              height: `${iconSize}px`,
            }}
          />
        </IonButton>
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
            <IonButton
              fill="clear"
              className="info-popover-close-button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => {
                e.stopPropagation();
                setIsOpen(false);
              }}
              aria-label="Close"
            >
              <IonIcon icon={closeOutline} slot="icon-only" />
            </IonButton>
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
