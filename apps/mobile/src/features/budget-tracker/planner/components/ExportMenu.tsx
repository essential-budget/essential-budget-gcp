import React from 'react';
import { IonItem, IonLabel, IonList } from '@ionic/react';
import { Icon } from '@/core/components/Icon';
import StandardModalLayout from '@/core/components/StandardModalLayout';

interface ExportMenuProps {
  /** Whether the menu is open */
  isOpen: boolean;
  /** Called when the menu should close */
  onClose: () => void;
  /** Called when Excel export is selected */
  onExcelExport: () => void;
  /** Called when CSV export is selected */
  onCSVExport: () => void;
}

/**
 * ExportMenu - Dialog for exporting planner data to Excel or CSV
 */
const ExportMenu: React.FC<ExportMenuProps> = ({
  isOpen,
  onClose,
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
    <StandardModalLayout isOpen={isOpen} onClose={onClose} title="Export">
      <IonList>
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
      </IonList>
    </StandardModalLayout>
  );
};

export default ExportMenu;
