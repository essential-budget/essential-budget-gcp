import {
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
  FlowEvent,
  GridFlowEvent,
  Account,
  Category,
  Flow,
  FlowEventStatus,
} from '@my-eb-app/shared/types/budget-tracker';
import FlowEventEditModal, {
  type FlowEventEditIntent,
  type FlowEventEditOptions,
} from './FlowEventEditModal';
import FlowEditModal from '@/features/budget-tracker/items-mgmt/components/FlowEditModal';
import { DataGridColumn } from '@/core/components/DataGrid';
import { columnStateService } from '@/core/services/ColumnStateService';
import { setToastHandler } from '@/utils/fileSaver';
import { useBudgetPermission } from '@/features/budget-tracker/hooks';
import ResolveConfirmDialog from '@/features/budget-tracker/components/ResolveConfirmDialog';

interface PlannerToolbarProps {
  selectedFlowEvent?: FlowEvent;
  onEditFlow?: (flow: Flow) => void;
  flowEvents?: GridFlowEvent[];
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
  handleEdit: (flowEvent?: FlowEvent, opts?: FlowEventEditOptions) => void;
}

const PlannerToolbar = forwardRef<PlannerToolbarRef, PlannerToolbarProps>(
  (
    {
      selectedFlowEvent,
      onEditFlow,
      flowEvents,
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
    const { permission, canEditContent } = useBudgetPermission();
    const [isModalOpen, setIsModalOpen] = useState(false);
    // Snapshot of the event the edit modal is acting on (see handleEdit)
    const [actionFlowEvent, setActionFlowEvent] = useState<
      FlowEvent | undefined
    >(undefined);
    // Why the edit modal was opened (see handleEdit); set on every open.
    const [actionIntent, setActionIntent] = useState<
      FlowEventEditIntent | undefined
    >(undefined);
    const [isAddFlowModalOpen, setIsAddFlowModalOpen] = useState(false);
    const [downloadMenuOpen, setDownloadMenuOpen] = useState(false);
    const [accounts, setAccounts] = useState<Account[]>([]);
    const [categories, setCategories] = useState<Category[]>([]);
    const [budget, setBudget] = useState<any>(null);
    const { present, presentApiError } = useAppToast();
    const { request } = useApiRequest();
    // The event the "No Transactions Recorded" prompt is about. Snapshotted
    // when the prompt opens (like ChartsPage's resolveConfirmEvent), because
    // the grid can drop selectedFlowEvent while the prompt is showing.
    const [resolveConfirmEvent, setResolveConfirmEvent] =
      useState<FlowEvent | null>(null);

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
        if (!flowEvents || !allColumns || !budget || !accountsToUse) {
          throw new Error('Missing required data for export');
        }

        const visibleColumns = await getVisibleColumnsForExport();

        // Lazy load ExportService only when user triggers export (saves ~940 kB initial bundle)
        const { ExportService } = await import('@/services/ExportService');
        const exportService = ExportService.getInstance();
        await exportService.exportPlannerToExcel(
          flowEvents,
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
        if (!flowEvents || !allColumns || !budget || !accountsToUse) {
          throw new Error('Missing required data for export');
        }

        const visibleColumns = await getVisibleColumnsForExport();

        // Lazy load ExportService only when user triggers export
        const { ExportService } = await import('@/services/ExportService');
        const exportService = ExportService.getInstance();
        await exportService.exportPlannerToCSV(
          flowEvents,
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

    const handleEdit = (flowEvent?: FlowEvent, opts?: FlowEventEditOptions) => {
      // Use passed flowEvent (from iOS double-tap) or fall back to selectedFlowEvent
      const eventToEdit = flowEvent || selectedFlowEvent;
      if (eventToEdit) {
        // Select the flow so the modal shows the correct data
        if (flowEvent && flowEvent.id !== selectedFlowEvent?.id) {
          budgetTrackerService.selectFlowEvent(flowEvent);
        }
        // Snapshot the event for the modal: the live selectedFlowEvent prop
        // can become undefined while the modal is open (the grid drops its
        // selection when row data re-emits, e.g. on an SSE update), which
        // made the modal's save silently no-op.
        setActionFlowEvent(eventToEdit);
        // Reset on every call, so a plain Edit after an Add Transaction
        // opens the editor without the transaction form.
        setActionIntent(opts?.intent);
        setIsModalOpen(true);
      }
    };

    const handleAddFlow = () => {
      budgetTrackerService.selectFlow(null);
      setIsAddFlowModalOpen(true);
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
        const hasRows = flowEvents && flowEvents.length > 0;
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
    }, [viewMode, onOpenGridSettings, flowEvents]);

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
      const hasRows = flowEvents && flowEvents.length > 0;

      // Add Flow
      items.push({
        id: 'add-item',
        icon: addOutline,
        label: 'Add Flow',
        onClick: handleAddFlow,
        disabled: !canEditContent,
      });

      // Match Transactions. Matching runs deterministically on our own
      // servers and calls no AI provider, so it carries no premium
      // requirement: edit access is the only entitlement it needs. A
      // read-only collaborator never sees the button (the caller withholds
      // the handler), matching every other mutating toolbar action.
      // Internal id remains 'reconcile' for backwards-compat with any
      // analytics/preferences keyed on it; the user-visible label is
      // "Match Transactions" because it opens that dialog.
      if (onImportTransactions && canEditContent) {
        items.push({
          id: 'reconcile',
          icon: shuffleOutline,
          label: 'Match Transactions',
          onClick: () => onImportTransactions('easiest'),
          disabled: !hasRows,
        });
      }

      // Toggle Paid status
      const payActionLabel =
        selectedFlowEvent?.sts === FlowEventStatus.Paid
          ? 'Mark Event as Unpaid'
          : 'Mark Event as Paid';

      items.push({
        id: 'pay',
        icon: checkmarkOutline,
        label: payActionLabel,
        onClick: async () => {
          if (selectedFlowEvent) {
            budgetTrackerService.selectFlowEvent(selectedFlowEvent);
            await request((opts) => budgetTrackerService.payFlowEvent(opts), {
              context:
                selectedFlowEvent.sts === FlowEventStatus.Paid
                  ? 'mark as unpaid'
                  : 'mark as paid',
              awaitSSEConfirmation: true,
            });
          }
        },
        disabled: !selectedFlowEvent || !canEditContent,
      });

      // Resolve Event
      items.push({
        id: 'resolve',
        icon: '/assets/icons/circle-check-big.svg',
        label: !canEditContent
          ? 'Read-only access - cannot modify'
          : 'Resolve Event',
        onClick: async () => {
          if (selectedFlowEvent) {
            if (
              budgetTrackerService.needsBalanceConfirmation(selectedFlowEvent)
            ) {
              setResolveConfirmEvent(selectedFlowEvent);
            } else {
              budgetTrackerService.selectFlowEvent(selectedFlowEvent);
              await new Promise((resolve) => setTimeout(resolve, 50));
              await request(
                (opts) => budgetTrackerService.resolveFlowEvent(opts),
                {
                  context: 'resolve',
                  optimistic: true,
                  awaitSSEConfirmation: true,
                },
              );
            }
          }
        },
        disabled: !canEditContent || !selectedFlowEvent,
      });

      // Edit
      items.push({
        id: 'edit',
        icon: '/assets/icons/pencil.svg',
        label: 'Edit Event',
        onClick: () => handleEdit(),
        disabled: !selectedFlowEvent || !canEditContent,
      });

      // Delete
      items.push({
        id: 'delete',
        icon: 'Trash',
        isLucideIcon: true,
        label: 'Delete Event',
        onClick: async () => {
          if (!selectedFlowEvent) return;
          await request(
            (opts) =>
              budgetTrackerService.deleteFlowEvent(selectedFlowEvent, opts),
            {
              context: 'delete event',
              optimistic: true,
              awaitSSEConfirmation: true,
            },
          );
        },
        disabled: !selectedFlowEvent || !canEditContent,
      });

      return items;
    }, [
      selectedFlowEvent,
      canEditContent,
      handleAddFlow,
      onImportTransactions,
      budgetTrackerService,
      handleEdit,
      flowEvents,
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

        <FlowEventEditModal
          isOpen={isModalOpen}
          onClose={() => setIsModalOpen(false)}
          flowEvent={actionFlowEvent}
          accounts={accounts}
          categories={categories}
          onEditFlow={onEditFlow}
          initialAction={actionIntent}
        />

        <FlowEditModal
          isOpen={isAddFlowModalOpen}
          onClose={() => setIsAddFlowModalOpen(false)}
          flow={undefined}
          accounts={accounts}
          categories={categories}
        />

        <ResolveConfirmDialog
          isOpen={!!resolveConfirmEvent}
          onClose={() => setResolveConfirmEvent(null)}
          onAddTransaction={() => {
            const event = resolveConfirmEvent;
            setResolveConfirmEvent(null);
            if (event) {
              // Opens the editor with the transaction form expanded and
              // prefilled. Nothing is saved or resolved until the user saves.
              handleEdit(event, { intent: 'addTransaction' });
            }
          }}
          onResolveAnyway={async () => {
            const event = resolveConfirmEvent;
            setResolveConfirmEvent(null);
            if (event) {
              budgetTrackerService.selectFlowEvent(event);
              await new Promise((resolve) => setTimeout(resolve, 50));
              await request(
                (opts) => budgetTrackerService.resolveFlowEvent(opts),
                {
                  context: 'resolve',
                  optimistic: true,
                  awaitSSEConfirmation: true,
                },
              );
            }
          }}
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
      </>
    );
  },
);

PlannerToolbar.displayName = 'PlannerToolbar';

export default PlannerToolbar;
