import {
  useState,
  useEffect,
  useImperativeHandle,
  forwardRef,
  useMemo,
} from 'react';
import {
  IonPopover,
  IonList,
  IonItem,
  IonLabel,
  IonButton,
} from '@ionic/react';
import {
  addOutline,
  checkmarkOutline,
  shuffleOutline,
  calendarOutline,
  eyeOutline,
  settingsOutline,
} from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import { IconButton } from '@/core/components/IconButton';
import { ForecastPeriodButton } from '@/core/components/ForecastPeriodButton';
import { EBToolbar, type EBToolbarItem } from '@/core/components/EBToolbar';
import { useAppToast } from '@/core/hooks/useAppToast';
import { useApiRequest } from '@/core/hooks/useApiRequest';
import ExportMenu from './ExportMenu';
import CalendarDateRangeNavigator from './CalendarDateRangeNavigator';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { useDateFormatContext } from '@/core/contexts/DateFormatContext';
import {
  ItemEvent,
  GridItemEvent,
  Account,
  Category,
  Item,
  ItemEventStatus,
} from '@my-eb-app/shared/types/budget-tracker';
import ItemEventEditModal from './ItemEventEditModal';
import ItemEditModal from '@/features/budget-tracker/items-mgmt/components/ItemEditModal';
import { DataGridColumn } from '@/core/components/DataGrid';
import { columnStateService } from '@/core/services/ColumnStateService';
import { setToastHandler } from '@/utils/fileSaver';
import { useBudgetPermission } from '@/features/budget-tracker/hooks';
import StandardModalLayout from '@/core/components/StandardModalLayout';

interface PlannerToolbarProps {
  selectedItemEvent?: ItemEvent;
  onEditItem?: (item: Item) => void;
  itemEvents?: GridItemEvent[];
  accounts?: Account[];
  allColumns?: DataGridColumn[];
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
  onOpenGridSettings?: () => void;
}

export interface PlannerToolbarRef {
  handleEdit: (itemEvent?: ItemEvent) => void;
}

const PlannerToolbar = forwardRef<PlannerToolbarRef, PlannerToolbarProps>(
  (
    {
      selectedItemEvent,
      onEditItem,
      itemEvents,
      accounts: propsAccounts,
      allColumns,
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
      onOpenGridSettings,
    },
    ref,
  ) => {
    const { budgetTrackerService, currency, canAccessPremiumFeatures } =
      useApp();
    const { dateFormat } = useDateFormatContext();
    const { permission, canEditContent } = useBudgetPermission();
    const [isModalOpen, setIsModalOpen] = useState(false);
    // Snapshot of the event the edit modal is acting on (see handleEdit)
    const [actionItemEvent, setActionItemEvent] = useState<
      ItemEvent | undefined
    >(undefined);
    const [isAddItemModalOpen, setIsAddItemModalOpen] = useState(false);
    const [downloadMenuOpen, setDownloadMenuOpen] = useState(false);
    const [accounts, setAccounts] = useState<Account[]>([]);
    const [categories, setCategories] = useState<Category[]>([]);
    const [budget, setBudget] = useState<any>(null);
    const { present, presentApiError } = useAppToast();
    const { request } = useApiRequest();
    const [isResolveConfirmOpen, setIsResolveConfirmOpen] = useState(false);

    // Set up toast handler
    useEffect(() => {
      setToastHandler((message: string, color?: string) => {
        present({
          message,
          duration: 3000,
          color: color || 'success',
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

    /**
     * Gets visible columns for export by filtering allColumns based on
     * the column visibility state from ColumnStateService.
     */
    const getVisibleColumnsForExport = async (): Promise<DataGridColumn[]> => {
      if (!allColumns) return [];

      const visibleIds =
        await columnStateService.getVisibleColumnIds('planner');
      if (visibleIds.length === 0) {
        // No saved state - return all columns (default for new users)
        return allColumns;
      }

      // Build columns in saved order, only including visible ones
      const columnMap = new Map(allColumns.map((col) => [col.key, col]));
      const orderedVisibleColumns: DataGridColumn[] = [];
      for (const colId of visibleIds) {
        const column = columnMap.get(colId);
        if (column) {
          orderedVisibleColumns.push(column);
        }
      }

      return orderedVisibleColumns;
    };

    const handleExcelExport = async () => {
      try {
        if (!itemEvents || !allColumns || !budget || !accountsToUse) {
          throw new Error('Missing required data for export');
        }

        const visibleColumns = await getVisibleColumnsForExport();

        // Lazy load ExportService only when user triggers export (saves ~940 kB initial bundle)
        const { ExportService } = await import('@/services/ExportService');
        const exportService = ExportService.getInstance();
        await exportService.exportPlannerToExcel(
          itemEvents,
          accountsToUse,
          budget.nm || 'Budget',
          visibleColumns,
          currency,
          dateFormat,
        );
      } catch (error) {
        console.error('[PlannerToolbar] Excel export failed:', error);
        presentApiError(error, 'export to Excel');
      }
    };

    const handleCSVExport = async () => {
      try {
        if (!itemEvents || !allColumns || !budget || !accountsToUse) {
          throw new Error('Missing required data for export');
        }

        const visibleColumns = await getVisibleColumnsForExport();

        // Lazy load ExportService only when user triggers export
        const { ExportService } = await import('@/services/ExportService');
        const exportService = ExportService.getInstance();
        await exportService.exportPlannerToCSV(
          itemEvents,
          accountsToUse,
          budget.nm || 'Budget',
          visibleColumns,
          currency,
          dateFormat,
        );
      } catch (error) {
        console.error('[PlannerToolbar] CSV export failed:', error);
        presentApiError(error, 'export to CSV');
      }
    };

    const handleEdit = (itemEvent?: ItemEvent) => {
      // Use passed itemEvent (from iOS double-tap) or fall back to selectedItemEvent
      const eventToEdit = itemEvent || selectedItemEvent;
      if (eventToEdit) {
        // Select the item so the modal shows the correct data
        if (itemEvent && itemEvent.id !== selectedItemEvent?.id) {
          budgetTrackerService.selectItemEvent(itemEvent);
        }
        // Snapshot the event for the modal: the live selectedItemEvent prop
        // can become undefined while the modal is open (the grid drops its
        // selection when row data re-emits, e.g. on an SSE update), which
        // made the modal's save silently no-op.
        setActionItemEvent(eventToEdit);
        setIsModalOpen(true);
      }
    };

    const handleAddItem = () => {
      budgetTrackerService.selectItem(null);
      setIsAddItemModalOpen(true);
    };

    useImperativeHandle(ref, () => ({
      handleEdit,
    }));

    // Build left toolbar items
    const leftItems = useMemo((): EBToolbarItem[] => {
      const items: EBToolbarItem[] = [];

      // Calendar-specific items
      if (viewMode === 'calendar') {
        items.push({
          id: 'max-events',
          icon: eyeOutline,
          label: 'Max Events Per Day',
          onClick: () => {
            // Popover is triggered by id
            document.getElementById('max-events-selector')?.click();
          },
          testId: 'max-events-btn',
        });
      }

      // Grid-specific items
      if (viewMode === 'grid') {
        const hasRows = itemEvents && itemEvents.length > 0;
        items.push({
          id: 'download',
          icon: '/assets/icons/file-down.svg',
          label: 'Export to Excel or CSV',
          onClick: () => setDownloadMenuOpen(true),
          disabled: !hasRows,
        });
        items.push({
          id: 'grid-settings',
          icon: settingsOutline,
          label: 'Grid Settings',
          onClick: () => onOpenGridSettings?.(),
          disabled: !hasRows,
        });
      }

      return items;
    }, [viewMode, onOpenGridSettings, itemEvents]);

    // Calendar view options for popover - only dayGrid views are available
    // Week/Day views require @fullcalendar/timegrid plugin which is not installed
    const calendarViewOptions = useMemo(
      () => [
        { view: 'dayGridMonth', label: 'Month' },
        { view: 'dayGridWeek', label: 'Week' },
        { view: 'dayGridDay', label: 'Day' },
      ],
      [],
    );

    // Build right toolbar items
    const rightItems = useMemo((): EBToolbarItem[] => {
      const items: EBToolbarItem[] = [];
      const hasRows = itemEvents && itemEvents.length > 0;

      // Add Item
      items.push({
        id: 'add-item',
        icon: addOutline,
        label: 'Add Item',
        onClick: handleAddItem,
        disabled: !canEditContent,
      });

      // Match Transactions (Premium feature; owners or premium editors).
      // Internal id remains 'reconcile' for backwards-compat with any
      // analytics/preferences keyed on it; the user-visible label is
      // "Match Transactions" because it opens that dialog.
      if (onImportTransactions) {
        const canMatch =
          permission === 'owner' ||
          (canEditContent && canAccessPremiumFeatures);
        items.push({
          id: 'reconcile',
          icon: shuffleOutline,
          label: canMatch
            ? 'Match Transactions'
            : 'Requires premium or owner access',
          onClick: () => onImportTransactions('easiest'),
          disabled: !canEditContent || !hasRows || !canMatch,
        });
      }

      // Toggle Paid status
      const payActionLabel =
        selectedItemEvent?.sts === ItemEventStatus.Paid
          ? 'Mark Event as Unpaid'
          : 'Mark Event as Paid';

      items.push({
        id: 'pay',
        icon: checkmarkOutline,
        label: payActionLabel,
        onClick: async () => {
          if (selectedItemEvent) {
            budgetTrackerService.selectItemEvent(selectedItemEvent);
            await request((opts) => budgetTrackerService.payItemEvent(opts), {
              context:
                selectedItemEvent.sts === ItemEventStatus.Paid
                  ? 'mark as unpaid'
                  : 'mark as paid',
              awaitSSEConfirmation: true,
            });
          }
        },
        disabled: !selectedItemEvent || !canEditContent,
      });

      // Resolve Event
      items.push({
        id: 'resolve',
        icon: '/assets/icons/circle-check-big.svg',
        label: !canEditContent
          ? 'Read-only access - cannot modify'
          : 'Resolve Event',
        onClick: async () => {
          if (selectedItemEvent) {
            if (
              budgetTrackerService.needsBalanceConfirmation(selectedItemEvent)
            ) {
              setIsResolveConfirmOpen(true);
            } else {
              budgetTrackerService.selectItemEvent(selectedItemEvent);
              await new Promise((resolve) => setTimeout(resolve, 50));
              await request(
                (opts) => budgetTrackerService.resolveItemEvent(opts),
                {
                  context: 'resolve',
                  optimistic: true,
                  awaitSSEConfirmation: true,
                },
              );
            }
          }
        },
        disabled: !canEditContent || !selectedItemEvent,
      });

      // Edit
      items.push({
        id: 'edit',
        icon: '/assets/icons/pencil.svg',
        label: 'Edit Event',
        onClick: () => handleEdit(),
        disabled: !selectedItemEvent || !canEditContent,
      });

      // Delete
      items.push({
        id: 'delete',
        icon: 'Trash',
        isLucideIcon: true,
        label: 'Delete Event',
        onClick: async () => {
          if (!selectedItemEvent) return;
          await request(
            (opts) =>
              budgetTrackerService.deleteItemEvent(selectedItemEvent, opts),
            {
              context: 'delete event',
              optimistic: true,
              awaitSSEConfirmation: true,
            },
          );
        },
        disabled: !selectedItemEvent || !canEditContent,
      });

      return items;
    }, [
      selectedItemEvent,
      canEditContent,
      canAccessPremiumFeatures,
      handleAddItem,
      onImportTransactions,
      budgetTrackerService,
      handleEdit,
      itemEvents,
      permission,
      request,
    ]);

    return (
      <>
        {/* Main toolbar with overflow support */}
        <EBToolbar
          leftContent={
            <>
              {/* View Mode Toggle - switches between grid and calendar view */}
              <IconButton
                ionIcon={
                  viewMode === 'grid'
                    ? calendarOutline
                    : '/assets/icons/grid-2x2.svg'
                }
                ariaLabel={
                  viewMode === 'grid'
                    ? 'Switch to Calendar View'
                    : 'Switch to Grid View'
                }
                onClick={() =>
                  onViewModeChange?.(viewMode === 'grid' ? 'calendar' : 'grid')
                }
              />
              {/* Forecast Period Selector - self-contained component */}
              <ForecastPeriodButton testId="forecast-period-btn" />
            </>
          }
          leftItems={leftItems}
          rightItems={rightItems}
          centerContent={
            viewMode === 'calendar' ? (
              <CalendarDateRangeNavigator
                title={calendarTitle || ''}
                currentView={currentCalendarView}
                viewOptions={calendarViewOptions}
                onPrevious={onCalendarPrev}
                onNext={onCalendarNext}
                onToday={onCalendarToday}
                onViewChange={onCalendarViewChange}
              />
            ) : undefined
          }
          absoluteCenter={true}
          overflowPosition="right"
        />

        {/* Hidden trigger buttons for popovers */}
        <button
          id="max-events-selector"
          style={{ display: 'none' }}
          aria-hidden="true"
        />

        <ItemEventEditModal
          isOpen={isModalOpen}
          onClose={() => setIsModalOpen(false)}
          itemEvent={actionItemEvent}
          accounts={accounts}
          categories={categories}
          onEditItem={onEditItem}
        />

        <ItemEditModal
          isOpen={isAddItemModalOpen}
          onClose={() => setIsAddItemModalOpen(false)}
          item={undefined}
          accounts={accounts}
          categories={categories}
        />

        <StandardModalLayout
          isOpen={isResolveConfirmOpen}
          onClose={() => setIsResolveConfirmOpen(false)}
          title="No Transactions Recorded"
          hideSave
        >
          <div style={{ padding: '16px' }}>
            <p style={{ marginBottom: '24px' }}>
              This item has transaction tracking enabled but no transactions
              have been recorded. Would you like to add a transaction before
              resolving?
            </p>
            <div
              style={{
                display: 'flex',
                justifyContent: 'center',
                gap: '12px',
              }}
            >
              <IonButton
                onClick={() => {
                  setIsResolveConfirmOpen(false);
                  if (selectedItemEvent) {
                    handleEdit(selectedItemEvent);
                  }
                }}
              >
                Add Transaction
              </IonButton>
              <IonButton
                color="medium"
                onClick={async () => {
                  setIsResolveConfirmOpen(false);
                  if (selectedItemEvent) {
                    budgetTrackerService.selectItemEvent(selectedItemEvent);
                    await new Promise((resolve) => setTimeout(resolve, 50));
                    await request(
                      (opts) => budgetTrackerService.resolveItemEvent(opts),
                      {
                        context: 'resolve',
                        optimistic: true,
                        awaitSSEConfirmation: true,
                      },
                    );
                  }
                }}
              >
                Resolve Anyway
              </IonButton>
            </div>
          </div>
        </StandardModalLayout>

        {/* Export menu */}
        {viewMode === 'grid' && (
          <ExportMenu
            isOpen={downloadMenuOpen}
            onClose={() => setDownloadMenuOpen(false)}
            onExcelExport={handleExcelExport}
            onCSVExport={handleCSVExport}
          />
        )}

        {/* Max Events Per Day Popover - render when in calendar view */}
        {viewMode === 'calendar' && (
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
                    <Icon ionIcon={checkmarkOutline} slot="end" />
                  )}
                </IonItem>
                <IonItem button onClick={() => onMaxEventsPerDayChange?.(5)}>
                  <IonLabel>5 events</IonLabel>
                  {maxEventsPerDay === 5 && (
                    <Icon ionIcon={checkmarkOutline} slot="end" />
                  )}
                </IonItem>
                <IonItem button onClick={() => onMaxEventsPerDayChange?.(10)}>
                  <IonLabel>10 events</IonLabel>
                  {maxEventsPerDay === 10 && (
                    <Icon ionIcon={checkmarkOutline} slot="end" />
                  )}
                </IonItem>
                <IonItem button onClick={() => onMaxEventsPerDayChange?.(20)}>
                  <IonLabel>20 events</IonLabel>
                  {maxEventsPerDay === 20 && (
                    <Icon ionIcon={checkmarkOutline} slot="end" />
                  )}
                </IonItem>
                <IonItem button onClick={() => onMaxEventsPerDayChange?.(30)}>
                  <IonLabel>30 events</IonLabel>
                  {maxEventsPerDay === 30 && (
                    <Icon ionIcon={checkmarkOutline} slot="end" />
                  )}
                </IonItem>
                <IonItem button onClick={() => onMaxEventsPerDayChange?.(null)}>
                  <IonLabel>All</IonLabel>
                  {maxEventsPerDay === null && (
                    <Icon ionIcon={checkmarkOutline} slot="end" />
                  )}
                </IonItem>
              </IonList>
            </div>
          </IonPopover>
        )}
      </>
    );
  },
);

PlannerToolbar.displayName = 'PlannerToolbar';

export default PlannerToolbar;
