import React, { ReactNode } from 'react';
import {
  IonPopover,
  IonModal,
  IonContent,
  IonList,
} from '@ionic/react';
import { close } from 'ionicons/icons';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { EBToolbar } from '@/core/components/EBToolbar';
import { IconButton } from '@/core/components/IconButton';

interface ResponsiveMenuProps {
  /** Whether the menu is open */
  isOpen: boolean;
  /** Called when the menu should close */
  onClose: () => void;
  /** Title shown in the modal header (mobile only) */
  title: string;
  /** Click event for popover positioning (desktop only) - preferred over triggerId */
  event?: React.MouseEvent | MouseEvent;
  /** @deprecated Use event prop instead. ID of the trigger element for popover positioning (desktop only) */
  triggerId?: string;
  /** Menu content - typically IonItems */
  children: ReactNode;
  /** Additional class name for the modal */
  className?: string;
}

/**
 * ResponsiveMenu - Shows a modal on mobile, popover on desktop
 *
 * On mobile: Full-screen modal with EBToolbar header (left-aligned title, X close button)
 * On desktop: Popover positioned near the trigger element
 */
const ResponsiveMenu: React.FC<ResponsiveMenuProps> = ({
  isOpen,
  onClose,
  title,
  event,
  triggerId,
  children,
  className,
}) => {
  const { isMobile } = useApp();

  if (isMobile) {
    return (
      <IonModal
        isOpen={isOpen}
        onDidDismiss={onClose}
        className={className || 'eb-toolbar-overflow-modal'}
      >
        <EBToolbar
          title={title}
          titleAlign="left"
          rightContent={
            <IconButton
              ionIcon={close}
              ariaLabel="Close"
              onClick={onClose}
            />
          }
        />
        <IonContent>
          <IonList>{children}</IonList>
        </IonContent>
      </IonModal>
    );
  }

  // Prefer event prop for positioning (avoids timing issues with trigger elements)
  // Fall back to triggerId for backwards compatibility
  return (
    <IonPopover
      event={event}
      trigger={event ? undefined : triggerId}
      isOpen={isOpen}
      onDidDismiss={onClose}
    >
      <IonList>{children}</IonList>
    </IonPopover>
  );
};

export default ResponsiveMenu;
