import React, {
  useState,
  useEffect,
  useImperativeHandle,
  forwardRef,
  useMemo,
} from 'react';
import { IonPopover, IonList, IonItem, IonLabel } from '@ionic/react';
import {
  addOutline,
  checkmarkOutline,
  shuffleOutline,
  calendarOutline,
  chevronBackOutline,
  chevronForwardOutline,
  chevronDownOutline,
  eyeOutline,
  settingsOutline,
} from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import { IconButton } from '@/core/components/IconButton';
import { ForecastPeriodButton } from '@/core/components/ForecastPeriodButton';
import { EBToolbar, type EBToolbarItem } from '@/core/components/EBToolbar';
import { useAppToast } from '@/core/hooks/useAppToast';
import ExportMenu from './ExportMenu';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { useDateFormatContext } from '@/core/contexts/DateFormatContext';
import { useFontSize } from '@/core/hooks/useFontSize';
import { getScaledChartFonts } from '@/core/utils/FontScaleUtils';
import {
  ItemEvent,
  GridItemEvent,
  Account,
  Category,
  Item,
} from '@my-eb-app/shared/types/budget-tracker';
import ItemEventEditModal from './ItemEventEditModal';
import ItemEditModal from '@/features/budget-tracker/items-mgmt/components/ItemEditModal';
import { DataGridColumn } from '@/core/components/DataGrid';
import { columnStateService } from '@/core/services/ColumnStateService';
import { setToastHandler } from '@/utils/fileSaver';
import { useBudgetPermission } from '@/features/budget-tracker/hooks';
import './PlannerToolbar.scss';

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
    const { budgetTrackerService, currency } = useApp();
    const { dateFormat } = useDateFormatContext();
    const { canEditContent } = useBudgetPermission();
    const { fontSize } = useFontSize();
    const scaledFontSizes = useMemo(() => getScaledChartFonts(), [fontSize]);
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [isAddItemModalOpen, setIsAddItemModalOpen] = useState(false);
    const [downloadMenuOpen, setDownloadMenuOpen] = useState(false);
    const [accounts, setAccounts] = useState<Account[]>([]);
    const [categories, setCategories] = useState<Category[]>([]);
    const [budget, setBudget] = useState<any>(null);
    const { present } = useAppToast();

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
        // No saved state - return all columns
        return allColumns;
      }

      // Create a map for ordering and filtering
      const visibleIdSet = new Set(visibleIds);
      const columnMap = new Map(allColumns.map((col) => [col.key, col]));

      // Build columns in saved order, only including visible ones
      const orderedVisibleColumns: DataGridColumn[] = [];
      for (const colId of visibleIds) {
        const column = columnMap.get(colId);
        if (column) {
          orderedVisibleColumns.push(column);
        }
      }

      // Add any new columns not in saved state (they should be visible by default)
      for (const col of allColumns) {
        if (
          !visibleIdSet.has(col.key) &&
          !orderedVisibleColumns.some((c) => c.key === col.key)
        ) {
          orderedVisibleColumns.push(col);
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
      } catch (error: any) {
        present({
          message: `Export failed: ${error.message}`,
          duration: 3000,
          color: 'danger',
        });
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
      } catch (error: any) {
        present({
          message: `Export failed: ${error.message}`,
          duration: 3000,
          color: 'danger',
        });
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
        items.push({
          id: 'calendar-today',
          icon: '/assets/icons/calendar-1.svg',
          label: 'Go to Today',
          onClick: () => onCalendarToday?.(),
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
    }, [viewMode, onCalendarToday, onOpenGridSettings, itemEvents]);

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

    const renderCalendarViewList = () => (
      <IonList>
        {calendarViewOptions.map((option) => (
          <IonItem
            key={option.view}
            button
            onClick={() => onCalendarViewChange?.(option.view)}
            detail={false}
          >
            <IonLabel>{option.label}</IonLabel>
            {currentCalendarView === option.view && (
              <Icon
                ionIcon={checkmarkOutline}
                slot="end"
                color="var(--ion-color-primary)"
              />
            )}
          </IonItem>
        ))}
      </IonList>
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

      // Import Transactions with AI (Premium feature)
      if (onImportTransactions) {
        items.push({
          id: 'import',
          icon: shuffleOutline,
          label: 'Reconcile Transactions and Events with AI',
          onClick: () => onImportTransactions('easiest'),
          disabled: !canEditContent || !hasRows,
        });
      }

      // Pay Item
      items.push({
        id: 'pay',
        icon: checkmarkOutline,
        label: 'Mark Event as Paid',
        onClick: () => {
          if (selectedItemEvent) {
            budgetTrackerService.selectItemEvent(selectedItemEvent);
            budgetTrackerService.payItemEvent();
          }
        },
        disabled: !selectedItemEvent || !canEditContent,
      });

      // Resolve Item
      items.push({
        id: 'resolve',
        icon: '/assets/icons/circle-check-big.svg',
        label: !canEditContent
          ? 'Read-only access - cannot modify'
          : selectedItemEvent &&
              budgetTrackerService.needsBalanceConfirmation(selectedItemEvent)
            ? 'Cannot resolve - no transactions recorded for tracked item'
            : 'Resolve item',
        onClick: async () => {
          if (selectedItemEvent) {
            budgetTrackerService.selectItemEvent(selectedItemEvent);
            await new Promise((resolve) => setTimeout(resolve, 50));
            await budgetTrackerService.resolveItemEvent();
          }
        },
        disabled:
          !canEditContent ||
          !selectedItemEvent ||
          (selectedItemEvent &&
            budgetTrackerService.needsBalanceConfirmation(selectedItemEvent)),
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
        onClick: () => budgetTrackerService.deleteItemEvent(selectedItemEvent!),
        disabled: !selectedItemEvent || !canEditContent,
      });

      return items;
    }, [
      selectedItemEvent,
      canEditContent,
      handleAddItem,
      onImportTransactions,
      budgetTrackerService,
      handleEdit,
      itemEvents,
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
            viewMode === 'calendar' && calendarTitle ? (
              <div className="calendar-navigation calendar-navigation-inline">
                <IconButton
                  ionIcon={chevronBackOutline}
                  onClick={onCalendarPrev}
                  ariaLabel="Previous Period"
                />
                <button
                  id="calendar-view-btn"
                  className="calendar-title-btn"
                  aria-label="Change calendar view"
                  style={{ fontSize: `${scaledFontSizes.legend}px` }}
                >
                  {calendarTitle}
                  <Icon
                    ionIcon={chevronDownOutline}
                    className="calendar-title-chevron"
                  />
                </button>
                <IconButton
                  ionIcon={chevronForwardOutline}
                  onClick={onCalendarNext}
                  ariaLabel="Next Period"
                />
              </div>
            ) : undefined
          }
        />

        {/* Hidden trigger buttons for popovers */}
        <button
          id="max-events-selector"
          style={{ display: 'none' }}
          aria-hidden="true"
        />

        {/* Calendar View Popover - Desktop (only render when trigger button exists) */}
        {viewMode === 'calendar' && calendarTitle && (
          <IonPopover
            trigger="calendar-view-btn"
            dismissOnSelect={true}
            side="bottom"
            alignment="center"
          >
            {renderCalendarViewList()}
          </IonPopover>
        )}

        <ItemEventEditModal
          isOpen={isModalOpen}
          onClose={() => setIsModalOpen(false)}
          itemEvent={selectedItemEvent}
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

        {/* Calendar Navigation - Mobile (below toolbar on small screens) */}
        {viewMode === 'calendar' && calendarTitle && (
          <div className="calendar-navigation calendar-navigation-mobile">
            <IconButton
              ionIcon={chevronBackOutline}
              onClick={onCalendarPrev}
              ariaLabel="Previous Period"
              title="Previous Period"
            />
            <button
              id="calendar-view-btn-mobile"
              className="calendar-title-btn"
              aria-label="Change calendar view"
              style={{ fontSize: `${scaledFontSizes.legend}px` }}
            >
              {calendarTitle}
              <Icon
                ionIcon={chevronDownOutline}
                className="calendar-title-chevron"
              />
            </button>
            <IconButton
              ionIcon={chevronForwardOutline}
              onClick={onCalendarNext}
              ariaLabel="Next Period"
              title="Next Period"
            />
          </div>
        )}

        {/* Calendar View Popover - Mobile (only render when trigger button exists) */}
        {viewMode === 'calendar' && calendarTitle && (
          <IonPopover
            trigger="calendar-view-btn-mobile"
            dismissOnSelect={true}
            side="bottom"
            alignment="center"
          >
            {renderCalendarViewList()}
          </IonPopover>
        )}
      </>
    );
  },
);

PlannerToolbar.displayName = 'PlannerToolbar';

export default PlannerToolbar;
