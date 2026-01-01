import React, { useMemo } from 'react';
import { IonContent, IonModal } from '@ionic/react';
import { closeOutline, checkmarkOutline, arrowForwardOutline, arrowBackOutline, expandOutline } from 'ionicons/icons';
import { EBToolbar, type EBToolbarItem } from '@/core/components/EBToolbar';
import './StandardModalLayout.scss';

interface StandardModalLayoutProps {
  isOpen: boolean;
  onClose: () => void;
  title: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  breakpoints?: number[];
  initialBreakpoint?: number;
  canDismiss?: ((data?: any, role?: string) => Promise<boolean>) | boolean;
  onSave?: () => void | Promise<void>;
  saveDisabled?: boolean;
  hideSave?: boolean;
  onNext?: () => void | Promise<void>;
  nextDisabled?: boolean;
  onBack?: () => void | Promise<void>;
  /** Expand button handler - shows expand icon to the left of close button */
  onExpand?: () => void;
  highlightNext?: boolean;
  highlightSave?: boolean;
  /** Extra buttons to render before the standard header buttons */
  extraHeaderButtons?: React.ReactNode;
  /** Additional CSS class name for the modal */
  className?: string;
}

export default function StandardModalLayout({
  isOpen,
  onClose,
  title,
  children,
  footer,
  breakpoints = [0, 1],
  initialBreakpoint = 1,
  canDismiss = true,
  onSave,
  saveDisabled = false,
  hideSave = false,
  onNext,
  nextDisabled = false,
  onBack,
  onExpand,
  // These props are accepted for API compatibility but not currently used
  highlightNext: _highlightNext = false,
  highlightSave: _highlightSave = false,
  extraHeaderButtons: _extraHeaderButtons,
  className,
}: StandardModalLayoutProps) {
  const handleClose = async () => {
    const canClose =
      typeof canDismiss === 'function' ? await canDismiss() : canDismiss;
    if (canClose) {
      onClose();
    }
  };

  const rightItems = useMemo((): EBToolbarItem[] => {
    const items: EBToolbarItem[] = [];

    if (onBack) {
      items.push({
        id: 'back',
        icon: arrowBackOutline,
        label: 'Back',
        onClick: onBack,
      });
    }

    if (onNext) {
      items.push({
        id: 'next',
        icon: arrowForwardOutline,
        label: 'Next',
        onClick: onNext,
        disabled: nextDisabled,
      });
    }

    if (onSave && !hideSave) {
      items.push({
        id: 'save',
        icon: checkmarkOutline,
        label: 'Save',
        onClick: onSave,
        disabled: saveDisabled,
      });
    }

    if (onExpand) {
      items.push({
        id: 'expand',
        icon: expandOutline,
        label: 'Open in full page',
        onClick: onExpand,
      });
    }

    items.push({
      id: 'close',
      icon: closeOutline,
      label: 'Close',
      onClick: handleClose,
    });

    return items;
  }, [onBack, onNext, nextDisabled, onSave, hideSave, saveDisabled, onExpand]);

  return (
    <IonModal
      isOpen={isOpen}
      onDidDismiss={onClose}
      canDismiss={canDismiss}
      breakpoints={breakpoints}
      initialBreakpoint={initialBreakpoint}
      className={`standard-modal-layout ${className || ''}`}
    >
      <EBToolbar
        title={typeof title === 'string' ? title : undefined}
        titleAlign="left"
        leftContent={typeof title !== 'string' ? title : undefined}
        rightItems={rightItems}
        disableOverflow
      />
      <IonContent>{children}</IonContent>
      {footer}
    </IonModal>
  );
}
