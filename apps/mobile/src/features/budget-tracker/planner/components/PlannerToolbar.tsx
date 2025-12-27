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
} from '@ionic/react';
import { useAppToast } from '@/core/hooks/useAppToast';
import {
  checkmark,
  shuffleOutline,
  reorderFourSharp,
  calendarOutline,
  chevronBack,
  chevronForward,
  ellipsisVertical,
  eyeOutline,
} from 'ionicons/icons';
import { FORECAST_OPTIONS } from '@/features/budget-tracker/services/state';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { useDateFormatContext } from '@/core/contexts/DateFormatContext';
import {
  ItemEvent,
  GridItemEvent,
  Account,
  Category,
  Item,
} from '@my-eb-app/shared/types/budget-tracker';
import ItemEventEditModal from './ItemEventEditModal';
import { DataGridColumn } from '@/core/components/DataGrid';
import { setToastHandler } from '@/utils/fileSaver';
import { useBudgetPermission } from '@/features/budget-tracker/hooks';
import './PlannerToolbar.scss';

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
  forecastMonths?: number;
  onForecastMonthsChange?: (months: number) => void;
  onImportTransactions?: (method: 'easy' | 'easier' | 'easiest') => void;
  onOpenGridSettings?: () => void;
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
      forecastMonths = 6,
      onForecastMonthsChange,
      onImportTransactions,
      onOpenGridSettings,
    },
    ref,
  ) => {
    const { budgetTrackerService, currency } = useApp();
    const { dateFormat } = useDateFormatContext();
    const { canEdit } = useBudgetPermission();
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [accounts, setAccounts] = useState<Account[]>([]);
    const [categories, setCategories] = useState<Category[]>([]);
    const [budget, setBudget] = useState<any>(null);
    const { present } = useAppToast();
    const [showActionsMenu, setShowActionsMenu] = useState<any>(null);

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

    const handleExcelExport = async () => {
      try {
        if (!itemEvents || !activeColumns || !budget || !accountsToUse) {
          throw new Error('Missing required data for export');
        }
        // Lazy load ExportService only when user triggers export (saves ~940 kB initial bundle)
        const { ExportService } = await import('@/services/ExportService');
        const exportService = ExportService.getInstance();
        await exportService.exportPlannerToExcel(
          itemEvents,
          accountsToUse,
          budget.nm || 'Budget',
          activeColumns,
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
        if (!itemEvents || !activeColumns || !budget || !accountsToUse) {
          throw new Error('Missing required data for export');
        }
        // Lazy load ExportService only when user triggers export
        const { ExportService } = await import('@/services/ExportService');
        const exportService = ExportService.getInstance();
        await exportService.exportPlannerToCSV(
          itemEvents,
          accountsToUse,
          budget.nm || 'Budget',
          activeColumns,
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
      <>
        <IonToolbar>
          <IonButtons slot="start">
            {/* View Mode Toggle - Single icon that switches between grid and calendar */}
            <IonButton
              onClick={() =>
                onViewModeChange?.(viewMode === 'grid' ? 'calendar' : 'grid')
              }
              shape="round"
              title={
                viewMode === 'grid'
                  ? 'Switch to Calendar View'
                  : 'Switch to Grid View'
              }
              aria-label={
                viewMode === 'grid'
                  ? 'Switch to Calendar View'
                  : 'Switch to Grid View'
              }
            >
              {viewMode === 'grid' ? (
                <IonIcon slot="icon-only" icon={calendarOutline} />
              ) : (
                <IonIcon
                  className="lucide-icon"
                  slot="icon-only"
                  src="/assets/icons/grid-2x2.svg"
                />
              )}
            </IonButton>

            {/* Select Forecast Period */}
            <IonButton
              id="forecast-period-btn"
              fill="clear"
              size="small"
              style={{ textTransform: 'none', minWidth: 'calc(55px * var(--user-font-scale-factor, 1))' }}
            >
              <span
                style={{
                  fontSize: isMobile ? '0.75rem' : '0.875rem',
                  color: 'var(--ion-color-primary)',
                }}
              >
                {FORECAST_OPTIONS.find((o) => o.months === forecastMonths)
                  ?.label || '6 Months'}
              </span>
            </IonButton>
            <IonPopover
              trigger="forecast-period-btn"
              dismissOnSelect={true}
              side="bottom"
              alignment="start"
            >
              <IonList lines="none">
                {FORECAST_OPTIONS.map((option) => (
                  <IonItem
                    key={option.months}
                    button
                    onClick={() => onForecastMonthsChange?.(option.months)}
                    detail={false}
                  >
                    <IonLabel>{option.label}</IonLabel>
                    {forecastMonths === option.months && (
                      <IonIcon slot="end" icon={checkmark} color="primary" />
                    )}
                  </IonItem>
                ))}
              </IonList>
            </IonPopover>

            {/* Calendar View Selection - Only visible in calendar view */}
            {viewMode === 'calendar' && (
              <>
                {/* Calendar View Dropdown - Similar to PeriodSelector */}
                <IonSelect
                  value={currentCalendarView}
                  onIonChange={(e) => onCalendarViewChange?.(e.detail.value)}
                  interface="alert"
                  interfaceOptions={{
                    header: 'Calendar View',
                  }}
                  style={{
                    '--padding-start': '12px',
                    '--padding-end': '12px',
                    fontSize: isMobile ? '0.75rem' : '0.875rem',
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
                  <IonButton
                    id="max-events-selector"
                    title="Max Events Per Day"
                    aria-label="Max Events Per Day"
                  >
                    <IonIcon slot="icon-only" icon={eyeOutline} />
                  </IonButton>
                )}

                {/* Calendar1 button (today button) */}
                <IonButton
                  onClick={onCalendarToday}
                  shape="round"
                  title="Go to Today"
                  aria-label="Go to Today"
                >
                  <IonIcon
                    className="lucide-icon"
                    slot="icon-only"
                    src="/assets/icons/calendar-1.svg"
                  />
                </IonButton>
              </>
            )}

            {/* Grid View Controls - Only visible in grid view */}
            {viewMode === 'grid' && (
              <>
                {/* Select Header Type */}
                <IonButton
                  id="header-select"
                  title="Select Header Type"
                  aria-label="Select Header Type"
                >
                  <IonIcon slot="icon-only" icon={reorderFourSharp} />
                </IonButton>

                {/* Grid Settings */}
                <IonButton
                  onClick={onOpenGridSettings}
                  title="Grid Settings"
                  aria-label="Grid Settings"
                >
                  <IonIcon
                    slot="icon-only"
                    icon={reorderFourSharp}
                    style={{ transform: 'rotate(90deg)' }}
                  />
                </IonButton>

                {/* Download */}
                <IonButton
                  id="download-select"
                  shape="round"
                  title="Export to Excel or CSV"
                  aria-label="Export to Excel or CSV"
                >
                  <IonIcon
                    className="lucide-icon"
                    slot="icon-only"
                    src="/assets/icons/file-down.svg"
                  />
                </IonButton>
              </>
            )}
          </IonButtons>

          {/* Calendar Navigation - Desktop (in toolbar on large screens) */}
          {viewMode === 'calendar' && calendarTitle && (
            <div className="calendar-navigation calendar-navigation-desktop">
              <IonButtons>
                <IonButton
                  onClick={onCalendarPrev}
                  title="Previous Period"
                  aria-label="Previous Period"
                >
                  <IonIcon slot="icon-only" icon={chevronBack} />
                </IonButton>
              </IonButtons>
              <div className="calendar-title">{calendarTitle}</div>
              <IonButtons>
                <IonButton
                  onClick={onCalendarNext}
                  title="Next Period"
                  aria-label="Next Period"
                >
                  <IonIcon slot="icon-only" icon={chevronForward} />
                </IonButton>
              </IonButtons>
            </div>
          )}

          <IonButtons slot="end">
            {/* Import Transactions with AI (Premium feature) */}
            {onImportTransactions && (
              <IonButton
                onClick={() => onImportTransactions('easiest')}
                disabled={!canEdit}
                title="Reconcile Transactions and Events with AI"
                aria-label="Reconcile Transactions and Events with AI"
              >
                <IonIcon slot="icon-only" icon={shuffleOutline} />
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
              title="Mark Event as Paid"
              aria-label="Mark Event as Paid"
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
                      budgetTrackerService.needsBalanceConfirmation(
                        selectedItemEvent,
                      )
                    ? 'Cannot resolve - no transactions recorded for tracked item'
                    : 'Resolve item'
              }
              shape="round"
            >
              <IonIcon
                className="lucide-icon"
                slot="icon-only"
                src="/assets/icons/circle-check-big.svg"
              />
            </IonButton>

            {/* On Desktop: Show Edit and Delete buttons */}
            {!isMobile && (
              <>
                <IonButton
                  disabled={!selectedItemEvent || !canEdit}
                  onClick={handleEdit}
                  shape="round"
                  title="Edit Event"
                  aria-label="Edit Event"
                >
                  <IonIcon
                    className="lucide-icon"
                    slot="icon-only"
                    src="/assets/icons/pencil.svg"
                  />
                </IonButton>
                <IonButton
                  disabled={!selectedItemEvent || !canEdit}
                  onClick={() =>
                    budgetTrackerService.deleteItemEvent(selectedItemEvent!)
                  }
                  shape="round"
                  title="Delete Event"
                  aria-label="Delete Event"
                >
                  <IonIcon
                    className="lucide-icon"
                    slot="icon-only"
                    src="/assets/icons/trash.svg"
                  />
                </IonButton>
              </>
            )}

            {/* On Mobile: Show Actions Menu - Always visible */}
            {isMobile && (
              <IonButton
                onClick={(e) => setShowActionsMenu(e.nativeEvent)}
                title="More Actions"
                aria-label="More Actions"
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
            <IonPopover trigger="download-select" dismissOnSelect={true}>
              <IonList>
                <IonItem button onClick={handleExcelExport}>
                  <IonIcon
                    className="lucide-icon"
                    src="/assets/icons/file-spreadsheet.svg"
                    style={{ marginRight: '12px', fontSize: '24px' }}
                  />
                  <IonLabel>Export to Excel</IonLabel>
                </IonItem>
                <IonItem button onClick={handleCSVExport}>
                  <IonIcon
                    className="lucide-icon"
                    src="/assets/icons/file-text.svg"
                    style={{ marginRight: '12px', fontSize: '24px' }}
                  />
                  <IonLabel>Export to CSV</IonLabel>
                </IonItem>
              </IonList>
            </IonPopover>
          )}

          {/* Max Events Per Day Popover - only render when in calendar month view */}
          {viewMode === 'calendar' &&
            currentCalendarView === 'dayGridMonth' && (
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
                    <IonItem
                      button
                      onClick={() => onMaxEventsPerDayChange?.(3)}
                    >
                      <IonLabel>3 events</IonLabel>
                      {maxEventsPerDay === 3 && (
                        <IonIcon slot="end" icon={checkmark} />
                      )}
                    </IonItem>
                    <IonItem
                      button
                      onClick={() => onMaxEventsPerDayChange?.(5)}
                    >
                      <IonLabel>5 events</IonLabel>
                      {maxEventsPerDay === 5 && (
                        <IonIcon slot="end" icon={checkmark} />
                      )}
                    </IonItem>
                    <IonItem
                      button
                      onClick={() => onMaxEventsPerDayChange?.(10)}
                    >
                      <IonLabel>10 events</IonLabel>
                      {maxEventsPerDay === 10 && (
                        <IonIcon slot="end" icon={checkmark} />
                      )}
                    </IonItem>
                    <IonItem
                      button
                      onClick={() => onMaxEventsPerDayChange?.(20)}
                    >
                      <IonLabel>20 events</IonLabel>
                      {maxEventsPerDay === 20 && (
                        <IonIcon slot="end" icon={checkmark} />
                      )}
                    </IonItem>
                    <IonItem
                      button
                      onClick={() => onMaxEventsPerDayChange?.(30)}
                    >
                      <IonLabel>30 events</IonLabel>
                      {maxEventsPerDay === 30 && (
                        <IonIcon slot="end" icon={checkmark} />
                      )}
                    </IonItem>
                    <IonItem
                      button
                      onClick={() => onMaxEventsPerDayChange?.(null)}
                    >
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
                  <IonIcon
                    className="lucide-icon"
                    src="/assets/icons/pencil.svg"
                    style={{
                      marginRight: '12px',
                      fontSize: '24px',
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
                  <IonIcon
                    className="lucide-icon"
                    src="/assets/icons/trash.svg"
                    style={{
                      marginRight: '12px',
                      fontSize: '24px',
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

        {/* Calendar Navigation - Mobile (below toolbar on small screens) */}
        {viewMode === 'calendar' && calendarTitle && (
          <div className="calendar-navigation calendar-navigation-mobile">
            <IonButtons>
              <IonButton
                onClick={onCalendarPrev}
                title="Previous Period"
                aria-label="Previous Period"
              >
                <IonIcon slot="icon-only" icon={chevronBack} />
              </IonButton>
            </IonButtons>
            <div className="calendar-title">{calendarTitle}</div>
            <IonButtons>
              <IonButton
                onClick={onCalendarNext}
                title="Next Period"
                aria-label="Next Period"
              >
                <IonIcon slot="icon-only" icon={chevronForward} />
              </IonButton>
            </IonButtons>
          </div>
        )}
      </>
    );
  },
);

PlannerToolbar.displayName = 'PlannerToolbar';

export default PlannerToolbar;
