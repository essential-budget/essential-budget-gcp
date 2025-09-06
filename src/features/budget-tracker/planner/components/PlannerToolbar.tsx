import React, { useState, useEffect, useImperativeHandle, forwardRef } from 'react';
import { IonToolbar, IonButtons, IonButton, IonIcon, IonPopover, IonList, IonItem, IonLabel, useIonToast } from '@ionic/react';
import {
  pencil,
  trash,
  checkmark,
  checkmarkCircle,
  download,
  reorderFourSharp,
  calendarOutline,
  grid,
} from 'ionicons/icons';
import { FileSpreadsheet, FileText } from 'lucide-react';
import { useApp } from '@/core/features/app/contexts/AppContext';
import {
  ItemEvent,
  GridItemEvent,
  Account,
  Category,
  Item,
} from '@/features/budget-tracker/types';
import ItemEventEditModal from './ItemEventEditModal';
import { ExportService } from '@/services/ExportService';
import { DataGridColumn } from '@/core/components/DataGrid';
import { setToastHandler } from '@/utils/fileSaver';

interface PlannerToolbarProps {
  selectedItemEvent?: ItemEvent;
  onEditItem?: (item: Item) => void;
  itemEvents?: GridItemEvent[];
  accounts?: Account[];
  activeColumns?: DataGridColumn[];
  viewMode?: 'grid' | 'calendar';
  onViewModeChange?: (mode: 'grid' | 'calendar') => void;
}

export interface PlannerToolbarRef {
  handleEdit: () => void;
}

const PlannerToolbar = forwardRef<PlannerToolbarRef, PlannerToolbarProps>(
  ({
    selectedItemEvent,
    onEditItem,
    itemEvents,
    accounts: propsAccounts,
    activeColumns,
    viewMode = 'grid',
    onViewModeChange,
  }, ref) => {
  const { budgetTrackerService, currency } = useApp();
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [budget, setBudget] = useState<any>(null);
  const [present] = useIonToast();
  const exportService = ExportService.getInstance();

  // Set up toast handler
  useEffect(() => {
    setToastHandler((message: string, color?: string) => {
      present({
        message,
        duration: 3000,
        color: color || 'success',
        position: 'bottom'
      });
    });
  }, [present]);

  // Subscribe to accounts and categories
  useEffect(() => {
    const subscriptions = [
      budgetTrackerService.accounts$.subscribe((accounts) => {
        setAccounts(accounts || []);
      }),
      budgetTrackerService.categories$.subscribe((categories) => {
        setCategories(categories || []);
      }),
      budgetTrackerService.selectedBudget$.subscribe((budget) => {
        setBudget(budget);
      }),
    ];

    return () => subscriptions.forEach((sub) => sub.unsubscribe());
  }, [budgetTrackerService]);

  // Use props accounts if provided, otherwise use subscribed accounts
  const accountsToUse = propsAccounts || accounts;

  const handleExcelExport = async () => {
    try {
      if (!itemEvents || !activeColumns || !budget || !accountsToUse) {
        throw new Error('Missing required data for export');
      }
      await exportService.exportPlannerToExcel(
        itemEvents,
        accountsToUse,
        budget.nm || 'Budget',
        activeColumns,
        currency
      );
    } catch (error: any) {
      present({
        message: `Export failed: ${error.message}`,
        duration: 3000,
        color: 'danger',
        position: 'bottom'
      });
    }
  };

  const handleCSVExport = async () => {
    try {
      if (!itemEvents || !activeColumns || !budget || !accountsToUse) {
        throw new Error('Missing required data for export');
      }
      await exportService.exportPlannerToCSV(
        itemEvents,
        accountsToUse,
        budget.nm || 'Budget',
        activeColumns,
        currency
      );
    } catch (error: any) {
      present({
        message: `Export failed: ${error.message}`,
        duration: 3000,
        color: 'danger',
        position: 'bottom'
      });
    }
  };

  const handleEdit = () => {
    if (selectedItemEvent) {
      setIsModalOpen(true);
    }
  };

  useImperativeHandle(ref, () => ({
    handleEdit,
  }));

  return (
    <IonToolbar>
      <IonButtons slot="start">
        {/* View Mode Toggle */}
        <IonButton id="view-mode-select">
          <IonIcon slot="icon-only" icon={viewMode === 'grid' ? grid : calendarOutline} />
        </IonButton>

        {/* Select Header Type - Hidden in calendar view */}
        <IonButton 
          id="header-select"
          style={{ display: viewMode === 'calendar' ? 'none' : undefined }}
        >
          <IonIcon slot="icon-only" icon={reorderFourSharp} />
        </IonButton>

        {/* Select Columns - Hidden in calendar view */}
        <IonButton 
          id="column-select"
          style={{ display: viewMode === 'calendar' ? 'none' : undefined }}
        >
          <IonIcon
            slot="icon-only"
            icon={reorderFourSharp}
            style={{ transform: 'rotate(90deg)' }}
          />
        </IonButton>

        {/* Download - Hidden in calendar view */}
        <IonButton 
          id="download-select"
          style={{ display: viewMode === 'calendar' ? 'none' : undefined }}
        >
          <IonIcon slot="icon-only" icon={download} />
        </IonButton>
      </IonButtons>

      <IonButtons slot="end">
        {/* Pay Item */}
        <IonButton
          disabled={!selectedItemEvent}
          onClick={() => budgetTrackerService.payItemEvent()}
        >
          <IonIcon slot="icon-only" icon={checkmark} />
        </IonButton>

        {/* Resolve Item */}
        <IonButton
          disabled={!selectedItemEvent}
          onClick={() => budgetTrackerService.resolveItemEvent()}
        >
          <IonIcon slot="icon-only" icon={checkmarkCircle} />
        </IonButton>

        {/* Edit */}
        <IonButton
          disabled={!selectedItemEvent}
          onClick={handleEdit}
        >
          <IonIcon slot="icon-only" icon={pencil} />
        </IonButton>

        {/* Delete */}
        <IonButton
          disabled={!selectedItemEvent}
          onClick={() =>
            budgetTrackerService.deleteItemEvent(selectedItemEvent!)
          }
        >
          <IonIcon slot="icon-only" icon={trash} />
        </IonButton>
      </IonButtons>

      <ItemEventEditModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        itemEvent={selectedItemEvent}
        accounts={accounts}
        categories={categories}
        onEditItem={onEditItem}
      />

      <IonPopover
        trigger="view-mode-select"
        dismissOnSelect={true}
      >
        <IonList>
          <IonItem button onClick={() => onViewModeChange?.('grid')}>
            <IonIcon icon={grid} style={{ marginRight: '12px' }} />
            <IonLabel>Grid View</IonLabel>
            {viewMode === 'grid' && (
              <IonIcon slot="end" icon={checkmark} />
            )}
          </IonItem>
          <IonItem button onClick={() => onViewModeChange?.('calendar')}>
            <IonIcon icon={calendarOutline} style={{ marginRight: '12px' }} />
            <IonLabel>Calendar View</IonLabel>
            {viewMode === 'calendar' && (
              <IonIcon slot="end" icon={checkmark} />
            )}
          </IonItem>
        </IonList>
      </IonPopover>

      <IonPopover
        trigger="download-select"
      >
        <IonList>
          <IonItem button onClick={handleExcelExport}>
            <FileSpreadsheet size={20} style={{ marginRight: '12px' }} />
            <IonLabel>Export to Excel</IonLabel>
          </IonItem>
          <IonItem button onClick={handleCSVExport}>
            <FileText size={20} style={{ marginRight: '12px' }} />
            <IonLabel>Export to CSV</IonLabel>
          </IonItem>
        </IonList>
      </IonPopover>
    </IonToolbar>
  );
});

PlannerToolbar.displayName = 'PlannerToolbar';

export default PlannerToolbar;