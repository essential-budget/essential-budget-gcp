import React from 'react';
import { IonItem, IonLabel } from '@ionic/react';
import { Icon } from '@/core/components/Icon';
import { ResponsiveMenu } from '@/core/components/ResponsiveMenu';

interface ExportMenuProps {
  /** Whether the menu is open */
  isOpen: boolean;
  /** Called when the menu should close */
  onClose: () => void;
  /** Click event for popover positioning - preferred over triggerId */
  event?: React.MouseEvent | MouseEvent;
  /** @deprecated Use event prop instead. ID of the trigger element for popover positioning */
  triggerId?: string;
  /** Called when Excel export is selected */
  onExcelExport: () => void;
  /** Called when CSV export is selected */
  onCSVExport: () => void;
}

/**
 * ExportMenu - Menu for exporting planner data to Excel or CSV
 */
const ExportMenu: React.FC<ExportMenuProps> = ({
  isOpen,
  onClose,
  event,
  triggerId,
  onExcelExport,
  onCSVExport,
}) => {
  const handleExcelExport = () => {
    onClose();
    onExcelExport();
  };

  const handleCSVExport = () => {
    onClose();
    onCSVExport();
  };

  return (
    <ResponsiveMenu
      isOpen={isOpen}
      onClose={onClose}
      title="Export"
      event={event}
      triggerId={triggerId}
    >
      <IonItem button onClick={handleExcelExport}>
        <Icon
          src="/assets/icons/file-spreadsheet.svg"
          style={{ marginRight: '12px' }}
          size="1.25rem"
        />
        <IonLabel>Export to Excel</IonLabel>
      </IonItem>
      <IonItem button onClick={handleCSVExport}>
        <Icon
          src="/assets/icons/file-text.svg"
          style={{ marginRight: '12px' }}
          size="1.25rem"
        />
        <IonLabel>Export to CSV</IonLabel>
      </IonItem>
    </ResponsiveMenu>
  );
};

export default ExportMenu;
