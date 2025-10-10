import React, {
  useState,
  useEffect,
  useImperativeHandle,
  forwardRef,
} from 'react';
import {
  IonToolbar,
  IonButtons,
  IonButton,
  IonIcon,
  IonPopover,
  IonList,
  IonItem,
  IonLabel,
  IonSelect,
  IonSelectOption,
  useIonToast,
} from '@ionic/react';
import {
  checkmark,
  sparklesOutline,
  reorderFourSharp,
  calendarOutline,
  chevronBack,
  chevronForward,
  ellipsisVertical,
  eyeOutline,
} from 'ionicons/icons';
import {
  FileSpreadsheet,
  FileText,
  FileDown,
  Pencil,
  Trash,
  CircleCheckBig,
  Calendar1,
  Grid2x2,
} from 'lucide-react';
import { useApp } from '@/core/features/app/contexts/AppContext';
import {
  ItemEvent,
  GridItemEvent,
  Account,
  Category,
  Item,
} from '@my-eb-app/shared/types/budget-tracker';
import ItemEventEditModal from './ItemEventEditModal';
import { ExportService } from '@/services/ExportService';
import { DataGridColumn } from '@/core/components/DataGrid';
import { setToastHandler } from '@/utils/fileSaver';
import { useBudgetPermission } from '@/features/budget-tracker/hooks';

interface PlannerToolbarProps {
  selectedItemEvent?: ItemEvent;
  onEditItem?: (item: Item) => void;
  itemEvents?: GridItemEvent[];
  accounts?: Account[];
  activeColumns?: DataGridColumn[];
  viewMode?: 'grid' | 'calendar';
  onViewModeChange?: (mode: 'grid' | 'calendar') => void;
  onCalendarPrev?: () => void;
  onCalendarNext?: () => void;
  onCalendarToday?: () => void;
  onCalendarViewChange?: (view: string) => void;
  currentCalendarView?: string;
  calendarTitle?: string;
  maxEventsPerDay?: number | null;
  onMaxEventsPerDayChange?: (value: number | null) => void;
  onImportTransactions?: (method: 'easy' | 'easier' | 'easiest') => void;
}

export interface PlannerToolbarRef {
  handleEdit: () => void;
}

const PlannerToolbar = forwardRef<PlannerToolbarRef, PlannerToolbarProps>(
  (
    {
      selectedItemEvent,
      onEditItem,
      itemEvents,
      accounts: propsAccounts,
      activeColumns,
      viewMode = 'grid',
      onViewModeChange,
      onCalendarPrev,
      onCalendarNext,
      onCalendarToday,
      onCalendarViewChange,
      currentCalendarView = 'dayGridMonth',
      calendarTitle,
      maxEventsPerDay = 5,
      onMaxEventsPerDayChange,
      onImportTransactions,
    },
    ref,
  ) => {
    const { budgetTrackerService, currency } = useApp();
    const { canEdit } = useBudgetPermission();
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [accounts, setAccounts] = useState<Account[]>([]);
    const [categories, setCategories] = useState<Category[]>([]);
    const [budget, setBudget] = useState<any>(null);
    const [present] = useIonToast();
    const exportService = ExportService.getInstance();
    const [showActionsMenu, setShowActionsMenu] = useState<any>(null);

    // Set up toast handler
    useEffect(() => {
      setToastHandler((message: string, color?: string) => {
        present({
          message,
          duration: 3000,
          color: color || 'success',
          position: 'bottom',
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
          currency,
        );
      } catch (error: any) {
        present({
          message: `Export failed: ${error.message}`,
          duration: 3000,
          color: 'danger',
          position: 'bottom',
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
          currency,
        );
      } catch (error: any) {
        present({
          message: `Export failed: ${error.message}`,
          duration: 3000,
          color: 'danger',
          position: 'bottom',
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

    const [isMobile, setIsMobile] = useState(
      typeof window !== 'undefined' && window.innerWidth < 768,
    );

    useEffect(() => {
      const handleResize = () => {
        setIsMobile(window.innerWidth < 768);
      };
      window.addEventListener('resize', handleResize);
      return () => window.removeEventListener('resize', handleResize);
    }, []);

    return (
      <IonToolbar>
        <IonButtons slot="start">
          {/* View Mode Toggle - Single icon that switches between grid and calendar */}
          <IonButton
            onClick={() =>
              onViewModeChange?.(viewMode === 'grid' ? 'calendar' : 'grid')
            }
          >
            {viewMode === 'grid' ? (
              <IonIcon slot="icon-only" icon={calendarOutline} />
            ) : (
              <Grid2x2 size={24} />
            )}
          </IonButton>

          {/* Calendar View Selection - Only visible in calendar view */}
          {viewMode === 'calendar' && (
            <>
              {/* Calendar View Dropdown - Similar to PeriodSelector */}
              <IonSelect
                value={currentCalendarView}
                onIonChange={(e) => onCalendarViewChange?.(e.detail.value)}
                interface="popover"
                style={{
                  '--padding-start': '12px',
                  '--padding-end': '12px',
                  fontSize: isMobile ? '12px' : '14px',
                  '--border-style': 'none',
                  '--highlight-height': '0px',
                  '--ripple-color': 'transparent',
                  '--padding-top': '4px',
                  '--padding-bottom': '4px',
                  marginLeft: '0',
                  marginRight: '0',
                }}
              >
                <IonSelectOption value="dayGridMonth">Month</IonSelectOption>
                <IonSelectOption value="dayGridWeek">Week</IonSelectOption>
                <IonSelectOption value="dayGridDay">Day</IonSelectOption>
              </IonSelect>

              {/* Max Events Per Day Button - Only visible in month view */}
              {currentCalendarView === 'dayGridMonth' && (
                <IonButton id="max-events-selector">
                  <IonIcon slot="icon-only" icon={eyeOutline} />
                </IonButton>
              )}

              {/* Left chevron button */}
              <IonButton onClick={onCalendarPrev}>
                <IonIcon slot="icon-only" icon={chevronBack} />
              </IonButton>

              {/* Calendar1 button (today button) */}
              <IonButton onClick={onCalendarToday}>
                <Calendar1 size={24} />
              </IonButton>

              {/* Right chevron button */}
              <IonButton onClick={onCalendarNext}>
                <IonIcon slot="icon-only" icon={chevronForward} />
              </IonButton>
            </>
          )}

          {/* Grid View Controls - Only visible in grid view */}
          {viewMode === 'grid' && (
            <>
              {/* Select Header Type */}
              <IonButton id="header-select">
                <IonIcon slot="icon-only" icon={reorderFourSharp} />
              </IonButton>

              {/* Select Columns */}
              <IonButton id="column-select">
                <IonIcon
                  slot="icon-only"
                  icon={reorderFourSharp}
                  style={{ transform: 'rotate(90deg)' }}
                />
              </IonButton>

              {/* Download */}
              <IonButton id="download-select">
                <FileDown size={24} />
              </IonButton>
            </>
          )}
        </IonButtons>

        {/* Calendar Title - Centered on screen width */}
        {viewMode === 'calendar' && !isMobile && calendarTitle && (
          <div
            style={{
              position: 'absolute',
              left: '50%',
              top: '50%',
              transform: 'translate(-50%, -50%)',
              fontSize: '18px',
              fontWeight: '600',
              color: 'var(--ion-text-color)',
              pointerEvents: 'none',
              zIndex: 1,
            }}
          >
            {calendarTitle}
          </div>
        )}

        <IonButtons slot="end">
          {/* Import Transactions with AI (Premium feature) */}
          {onImportTransactions && (
            <IonButton
              onClick={() => onImportTransactions('easiest')}
              disabled={!canEdit}
              title="Import & Match Transactions with AI"
            >
              <IonIcon slot="icon-only" icon={sparklesOutline} />
            </IonButton>
          )}

          {/* Pay Item - Always visible as primary action */}
          <IonButton
            disabled={!selectedItemEvent || !canEdit}
            onClick={() => {
              // Ensure the service knows about the current selection before paying
              if (selectedItemEvent) {
                budgetTrackerService.selectItemEvent(selectedItemEvent);
                budgetTrackerService.payItemEvent();
              }
            }}
          >
            <IonIcon slot="icon-only" icon={checkmark} />
          </IonButton>

          {/* Resolve Item - Disabled for tracked items with insufficient transactions */}
          <IonButton
            disabled={
              !canEdit ||
              !selectedItemEvent ||
              (selectedItemEvent &&
                budgetTrackerService.needsBalanceConfirmation(
                  selectedItemEvent,
                ))
            }
            onClick={async () => {
              // Ensure the service knows about the current selection before resolving
              if (selectedItemEvent) {
                budgetTrackerService.selectItemEvent(selectedItemEvent);
                // Add a small delay to ensure the selection is set
                await new Promise((resolve) => setTimeout(resolve, 50));
                await budgetTrackerService.resolveItemEvent();
              }
            }}
            title={
              !canEdit
                ? 'Read-only access - cannot modify'
                : selectedItemEvent &&
                  budgetTrackerService.needsBalanceConfirmation(selectedItemEvent)
                ? 'Cannot resolve - no transactions recorded for tracked item'
                : 'Resolve item'
            }
          >
            <CircleCheckBig size={24} />
          </IonButton>

          {/* On Desktop: Show Edit and Delete buttons */}
          {!isMobile && (
            <>
              <IonButton
                disabled={!selectedItemEvent || !canEdit}
                onClick={handleEdit}
              >
                <Pencil size={24} />
              </IonButton>
              <IonButton
                disabled={!selectedItemEvent || !canEdit}
                onClick={() =>
                  budgetTrackerService.deleteItemEvent(selectedItemEvent!)
                }
              >
                <Trash size={24} />
              </IonButton>
            </>
          )}

          {/* On Mobile: Show Actions Menu - Always visible */}
          {isMobile && (
            <IonButton
              onClick={(e) => setShowActionsMenu(e.nativeEvent)}
              title="More Actions"
            >
              <IonIcon slot="icon-only" icon={ellipsisVertical} />
            </IonButton>
          )}
        </IonButtons>

        <ItemEventEditModal
          isOpen={isModalOpen}
          onClose={() => setIsModalOpen(false)}
          itemEvent={selectedItemEvent}
          accounts={accounts}
          categories={categories}
          onEditItem={onEditItem}
        />

        {/* Download popover - only render when in grid view */}
        {viewMode === 'grid' && (
          <IonPopover trigger="download-select">
            <IonList>
              <IonItem button onClick={handleExcelExport}>
                <FileSpreadsheet size={24} style={{ marginRight: '12px' }} />
                <IonLabel>Export to Excel</IonLabel>
              </IonItem>
              <IonItem button onClick={handleCSVExport}>
                <FileText size={24} style={{ marginRight: '12px' }} />
                <IonLabel>Export to CSV</IonLabel>
              </IonItem>
            </IonList>
          </IonPopover>
        )}

        {/* Max Events Per Day Popover - only render when in calendar month view */}
        {viewMode === 'calendar' && currentCalendarView === 'dayGridMonth' && (
          <IonPopover trigger="max-events-selector" dismissOnSelect={true}>
            <div style={{ padding: '8px 0' }}>
              <div
                style={{
                  padding: '8px 16px',
                  fontSize: '14px',
                  fontWeight: '600',
                  color: 'var(--ion-color-medium)',
                  borderBottom: '1px solid var(--ion-color-light)',
                }}
              >
                Max Events/Day
              </div>
              <IonList lines="none">
                <IonItem button onClick={() => onMaxEventsPerDayChange?.(3)}>
                  <IonLabel>3 events</IonLabel>
                  {maxEventsPerDay === 3 && (
                    <IonIcon slot="end" icon={checkmark} />
                  )}
                </IonItem>
                <IonItem button onClick={() => onMaxEventsPerDayChange?.(5)}>
                  <IonLabel>5 events</IonLabel>
                  {maxEventsPerDay === 5 && (
                    <IonIcon slot="end" icon={checkmark} />
                  )}
                </IonItem>
                <IonItem button onClick={() => onMaxEventsPerDayChange?.(10)}>
                  <IonLabel>10 events</IonLabel>
                  {maxEventsPerDay === 10 && (
                    <IonIcon slot="end" icon={checkmark} />
                  )}
                </IonItem>
                <IonItem button onClick={() => onMaxEventsPerDayChange?.(20)}>
                  <IonLabel>20 events</IonLabel>
                  {maxEventsPerDay === 20 && (
                    <IonIcon slot="end" icon={checkmark} />
                  )}
                </IonItem>
                <IonItem button onClick={() => onMaxEventsPerDayChange?.(30)}>
                  <IonLabel>30 events</IonLabel>
                  {maxEventsPerDay === 30 && (
                    <IonIcon slot="end" icon={checkmark} />
                  )}
                </IonItem>
                <IonItem button onClick={() => onMaxEventsPerDayChange?.(null)}>
                  <IonLabel>All</IonLabel>
                  {maxEventsPerDay === null && (
                    <IonIcon slot="end" icon={checkmark} />
                  )}
                </IonItem>
              </IonList>
            </div>
          </IonPopover>
        )}

        {/* Actions Menu Popover for Mobile */}
        {isMobile && (
          <IonPopover
            isOpen={!!showActionsMenu}
            event={showActionsMenu}
            onDidDismiss={() => setShowActionsMenu(null)}
            showBackdrop={true}
            dismissOnSelect={true}
            keepContentsMounted={true}
            side="bottom"
            alignment="end"
          >
            <IonList>
              <IonItem
                button={!!selectedItemEvent && canEdit}
                disabled={!selectedItemEvent || !canEdit}
                onClick={() => {
                  if (selectedItemEvent && canEdit) {
                    setShowActionsMenu(null);
                    handleEdit();
                  }
                }}
                lines="none"
              >
                <Pencil
                  size={24}
                  style={{
                    marginRight: '12px',
                    opacity: selectedItemEvent && canEdit ? 1 : 0.3,
                  }}
                />
                <IonLabel
                  style={{ opacity: selectedItemEvent && canEdit ? 1 : 0.5 }}
                >
                  Edit
                </IonLabel>
              </IonItem>
              <IonItem
                button={!!selectedItemEvent && canEdit}
                disabled={!selectedItemEvent || !canEdit}
                onClick={() => {
                  if (selectedItemEvent && canEdit) {
                    setShowActionsMenu(null);
                    budgetTrackerService.deleteItemEvent(selectedItemEvent);
                  }
                }}
                lines="none"
              >
                <Trash
                  size={24}
                  style={{
                    marginRight: '12px',
                    color:
                      selectedItemEvent && canEdit
                        ? 'var(--ion-color-danger)'
                        : 'var(--ion-color-medium)',
                    opacity: selectedItemEvent && canEdit ? 1 : 0.3,
                  }}
                />
                <IonLabel
                  color={selectedItemEvent && canEdit ? 'danger' : undefined}
                  style={{ opacity: selectedItemEvent && canEdit ? 1 : 0.5 }}
                >
                  Delete
                </IonLabel>
              </IonItem>
            </IonList>
          </IonPopover>
        )}
      </IonToolbar>
    );
  },
);

PlannerToolbar.displayName = 'PlannerToolbar';

export default PlannerToolbar;
