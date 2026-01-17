import React, { useMemo, useState, useRef } from 'react';
import { DataGrid, DataGridColumn, GridSettingsTab } from '@/core/components/DataGrid';
import {
  GridItemEvent,
  ItemEvent,
  ItemEventHeader,
  Category,
} from '@my-eb-app/shared/types/budget-tracker';
import { OrderedEntityWithId } from '@/core/types';
import { NumberUtils } from '@/core/utils/NumberUtils';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { useTheme } from '@/core/contexts/ThemeContext';
import { getCategoryColor, type CategoryForColor } from '@my-eb-app/shared';
import {
  IonPopover,
  IonContent,
  IonList,
  IonItem,
} from '@ionic/react';
import { arrowUpOutline, arrowDownOutline, chevronDownOutline } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';

// Type guard to check if an item is a header
function isItemEventHeader(item: GridItemEvent): item is ItemEventHeader {
  return 'header' in item && item.header === true;
}

// Export getColumns for use in PlannerPage
export const getColumns = (
  events: GridItemEvent[] = [],
  currency: string,
  accounts: { id: string; nm: string; bal: number }[] = [],
  onAccountDoubleClick?: (accountId: string) => void,
): DataGridColumn[] => {
  const baseColumns: DataGridColumn[] = [
    {
      key: 'typ',
      field: 'item.category.typ',
      headerName: 'Type',
      flex: 1.5,
      // maxWidth: 150,
      valueFormatter: (params: { value: string }) =>
        params.value === 'I'
          ? 'Income'
          : params.value === 'T'
            ? 'Transfer'
            : 'Expense',
    },
    {
      key: 'catNm',
      field: 'item.category.nm',
      headerName: 'Category',
      flex: 2,
    },
    {
      key: 'nm',
      field: 'displayName',
      headerName: 'Name',
      cellRenderer: 'NameWithBadgeCellRenderer',
      cellClass: 'row-header-cell',
      flex: 3,
    },
    {
      key: 'actNm',
      field: 'item.account.nm',
      headerName: 'Account',
      flex: 2,
    },
    {
      key: 'amt',
      field: 'amt',
      headerName: 'Amount',
      flex: 1.5,
      // maxWidth: 175,
      align: 'right',
      cellRenderer: 'AmountCellRenderer',
      valueFormatter: (params: { value: number }) =>
        NumberUtils.formatCurrency(params.value ?? 0, currency),
    },
    {
      key: 'due',
      field: 'dueOn',
      headerName: 'Due',
      // maxWidth: 150,
      align: 'left',
      cellRenderer: 'DueDateCellRenderer',
      flex: 2.5,
    },
    {
      key: 'sts',
      field: 'stsFormatted',
      headerName: 'Paid',
      align: 'center',
      cellRenderer: 'StatusCellRenderer',
      flex: 1,
    },
    {
      key: 'auto',
      field: 'item.auto',
      headerName: 'Auto Pay',
      align: 'center',
      cellRenderer: 'PlannerAutoPayCellRenderer',
      flex: 1,
    },
    // TODO: Remove
    // {
    //   key: 'ix',
    //   field: 'index',
    //   headerName: 'Index',
    //   width: 220,
    //   align: 'right',
    // },
    // TODO: Remove
    // {
    //   key: 'id',
    //   field: 'id',
    //   headerName: 'ID',
    //   width: 220,
    //   align: 'right',
    // },
    // TODO: Remove
    // {
    //   field: 'payOn',
    //   headerName: 'Timestamp',
    //   width: 180,
    //   align: 'right',
    //   valueFormatter: (params: { value: Timestamp }) =>
    //     params.value.toMillis().toString(),
    // },
    // TODO: Remove
    // {
    //   key: 'item',
    //   field: 'item',
    //   headerName: 'Item Sort',
    //   width: 120,
    //   align: 'right',
    //   valueFormatter: (params: { value: Item }) => params.value.sort.toString(),
    // },
    // TODO: Remove
    // {
    //   field: 'sort',
    //   headerName: 'Sort',
    //   width: 120,
    //   align: 'right',
    // },
  ];

  // Find first non-header event
  const firstEvent = events.find((event) => !isItemEventHeader(event)) as
    | ItemEvent
    | undefined;

  if (!firstEvent || !firstEvent.totals?.length) {
    return baseColumns;
  }

  // Create a map from account ID to index for field access
  const accountIdToIndex = new Map(firstEvent.totals.map((t, i) => [t.id, i]));

  const totalColumns = firstEvent.totals.map((total) => {
    // Find the account's current balance from accounts list
    const account = accounts.find((a) => a.id === total.id);
    const currentBalance = account?.bal ?? 0;
    const formattedBalance = NumberUtils.formatCurrency(
      currentBalance,
      currency,
    );
    const index = accountIdToIndex.get(total.id) ?? 0;

    return {
      // Use account ID for stable column key (not array index which changes with order)
      key: `tot_${total.id}`,
      field: `totals.${index}.bal`,
      headerName: `${total.nm}\n${formattedBalance}`,
      flex: 2,
      // maxWidth: 175,
      headerClass: 'account-balance-header',
      headerComponent: 'AccountBalanceHeader',
      headerComponentParams: {
        accountId: total.id,
        onAccountDoubleClick,
      },
      align: 'right' as const,
      valueFormatter: (params: any) => {
        // Hide the running balance if this is not the account associated with the event
        const rowData = params.data as GridItemEvent;

        // If it's a header, we don't show balances in these columns
        if (!rowData || isItemEventHeader(rowData)) {
          return '';
        }

        const isSourceAccount = total.nm === rowData.item?.account?.nm;
        const isTransferDestination =
          rowData.item?.category?.typ === 'T' && rowData.item?.xfr === total.id;

        // Show balance if this is the source account OR the transfer destination
        if (!isSourceAccount && !isTransferDestination) {
          return '';
        }

        return NumberUtils.formatCurrency(params.value ?? 0, currency);
      },
      cellClass: (params: any) => {
        const classes = [];
        if (params.value < 0) classes.push('negative-value');
        return classes.join(' ');
      },
    };
  });

  return [...baseColumns, ...totalColumns];
};

// Shared popover state for all headers
let setPopoverData: React.Dispatch<
  React.SetStateAction<{
    headerData: ItemEventHeader | null;
    event: Event | null;
  }>
> | null = null;

const GroupHeader: React.FC<{ data: Record<string, any> }> = ({ data }) => {
  const { currency, isMobile } = useApp();
  const triggerRef = useRef<HTMLDivElement>(null);

  // Use type assertion to ensure 'data' is treated as ItemEventHeader
  const headerData = data as ItemEventHeader;

  const handleClick = (e: React.MouseEvent) => {
    if (isMobile && setPopoverData) {
      e.stopPropagation();
      setPopoverData({ headerData, event: e.nativeEvent });
    }
  };

  // Mobile view
  if (isMobile) {
    return (
      <div className="group-header mobile-header">
        <div className="group-title">{headerData.nm}</div>
        <div
          className="mobile-stats-trigger"
          onClick={handleClick}
          ref={triggerRef}
        >
          <Icon
            ionIcon={headerData.diff >= 0 ? arrowUpOutline : arrowDownOutline}
            color={
              headerData.diff >= 0
                ? 'var(--ion-color-success)'
                : 'var(--ion-color-danger)'
            }
            size="16px"
            style={{ marginRight: '8px' }}
          />
          <span>Net Flow</span>
          <Icon
            ionIcon={chevronDownOutline}
            size="16px"
            style={{ marginLeft: '8px', opacity: 0.7 }}
          />
        </div>
      </div>
    );
  }

  // Desktop view - unchanged
  return (
    <div className="group-header">
      <div className="group-title">{headerData.nm}</div>
      <div className="group-stats">
        <div>
          Income: {NumberUtils.formatCurrency(headerData.inc, currency)}
        </div>
        <div>
          Expenses: {NumberUtils.formatCurrency(headerData.exp, currency)}
        </div>
        <div>
          Net Flow:{' '}
          <span
            style={{
              color:
                headerData.diff < 0
                  ? 'var(--ion-color-danger)'
                  : headerData.diff > 0
                    ? 'var(--ion-color-success)'
                    : undefined,
            }}
          >
            {NumberUtils.formatCurrency(headerData.diff, currency)}
          </span>
        </div>
      </div>
    </div>
  );
};

interface PlannerGridProps {
  events?: GridItemEvent[];
  categories: Category[];
  selectedItemEvent?: ItemEvent;
  onReorder?: (draggedData: OrderedEntityWithId, toIndex: number) => void;
  onSelect?: (itemEvent: ItemEvent) => void;
  onRowDoubleClick?: (itemEvent: ItemEvent) => void;
  className?: string;
  columns: DataGridColumn[];
  disableDragging: boolean;
  scrollToSelection?: boolean;
  onSettingsReady?: (openSettings: () => void) => void;
  /** Additional tabs to show in the Grid Settings dialog */
  settingsAdditionalTabs?: GridSettingsTab[];
}

const PlannerGrid: React.FC<PlannerGridProps> = ({
  events = [],
  categories,
  selectedItemEvent,
  onReorder,
  onSelect,
  onRowDoubleClick,
  className,
  columns,
  disableDragging = false,
  scrollToSelection = false,
  onSettingsReady,
  settingsAdditionalTabs,
}) => {
  const { currency } = useApp();
  const { palette, backgroundColor } = useTheme();
  const [popoverData, setPopoverDataState] = useState<{
    headerData: ItemEventHeader | null;
    event: Event | null;
  }>({
    headerData: null,
    event: null,
  });

  // Set the global setter so GroupHeader instances can use it
  React.useEffect(() => {
    setPopoverData = setPopoverDataState;
    return () => {
      setPopoverData = null;
    };
  }, []);

  // Convert categories to CategoryForColor format for color resolution
  const categoriesForColor = useMemo(
    () =>
      categories.map((c) => ({
        id: c.id,
        typ: c.typ,
        sort: c.sort,
        par: c.par,
      })) as (CategoryForColor & { id: string })[],
    [categories],
  );

  // Build category lookup map for real-time updates (SSE category changes)
  const categoryMap = useMemo(
    () => new Map(categories.map((c) => [c.id, c])),
    [categories],
  );

  const preparedRows = useMemo(() => {
    const context = { palette, backgroundColor };

    return events.map((event, index) => {
      if (isItemEventHeader(event)) {
        return {
          ...event,
          header: true,
          index,
          id: event.id || `header-${index}`,
        };
      }

      // Look up current category from props (updated via SSE) instead of
      // embedded event.item.category which may be stale
      const embeddedCategory = event.item.category;
      const currentCategory = embeddedCategory
        ? categoryMap.get(embeddedCategory.id) || embeddedCategory
        : null;

      // Get dynamic color from theme palette
      let dynamicColor = palette.pal[0]; // Default fallback
      if (currentCategory) {
        const categoryForColor: CategoryForColor & { id: string } = {
          id: currentCategory.id,
          typ: currentCategory.typ,
          sort: currentCategory.sort,
          ...(currentCategory.par !== undefined && { par: currentCategory.par }),
        };
        dynamicColor = getCategoryColor(
          categoryForColor,
          categoriesForColor,
          context,
        );
      }

      return {
        ...event,
        index,
        id: event.id || `event-${index}`,
        // Use category from props for real-time SSE updates
        icn: currentCategory?.icn || 'FolderKanban',
        clr: dynamicColor,
        category: {
          nm: currentCategory?.nm || 'Uncategorized',
          typ: currentCategory?.typ,
        },
        account: {
          nm: event.item.account?.nm || 'No Account',
        },
      };
    });
  }, [events, categoryMap, categoriesForColor, palette, backgroundColor]);

  return (
    <>
      <DataGrid
        columns={columns}
        rows={preparedRows}
        onReorder={onReorder}
        onRowClick={(row) => onSelect?.(row as ItemEvent)}
        onRowDoubleClick={(row) => onRowDoubleClick?.(row as ItemEvent)}
        className={className}
        groupHeaderRenderer={GroupHeader}
        selectedRow={selectedItemEvent}
        disableDragging={disableDragging}
        gridId="planner"
        scrollToSelection={scrollToSelection}
        onSettingsReady={onSettingsReady}
        settingsAdditionalTabs={settingsAdditionalTabs}
      />
      <IonPopover
        isOpen={!!popoverData.headerData}
        event={popoverData.event || undefined}
        onDidDismiss={() =>
          setPopoverDataState({ headerData: null, event: null })
        }
        dismissOnSelect={true}
        showBackdrop={true}
        side="bottom"
        alignment="center"
        keepContentsMounted={true}
        style={{
          '--min-width': '260px',
          '--max-width': '320px',
          '--offset-x': '0px',
          '--offset-y': '8px',
        }}
      >
        <IonContent>
          <IonList>
            {popoverData.headerData && (
              <>
                <IonItem lines="none" style={{ minHeight: '30px' }}>
                  <div
                    className="popover-stat"
                    style={{
                      display: 'flex',
                      width: '100%',
                      padding: '2px 16px',
                    }}
                  >
                    <span style={{ minWidth: '90px', textAlign: 'left' }}>
                      Income:
                    </span>
                    <span
                      style={{
                        flex: 1,
                        textAlign: 'right',
                        paddingLeft: '16px',
                      }}
                    >
                      {NumberUtils.formatCurrency(
                        popoverData.headerData.inc,
                        currency,
                      )}
                    </span>
                  </div>
                </IonItem>
                <IonItem
                  lines="none"
                  style={{ minHeight: '30px', marginTop: '-8px' }}
                >
                  <div
                    className="popover-stat"
                    style={{
                      display: 'flex',
                      width: '100%',
                      padding: '2px 16px',
                    }}
                  >
                    <span style={{ minWidth: '90px', textAlign: 'left' }}>
                      Expenses:
                    </span>
                    <span
                      style={{
                        flex: 1,
                        textAlign: 'right',
                        paddingLeft: '16px',
                      }}
                    >
                      {NumberUtils.formatCurrency(
                        popoverData.headerData.exp,
                        currency,
                      )}
                    </span>
                  </div>
                </IonItem>
                <IonItem
                  lines="none"
                  style={{
                    padding: '0px 16px',
                    marginTop: '-8px',
                    marginBottom: '-8px',
                  }}
                >
                  <div
                    style={{
                      width: '100%',
                      height: '1px',
                      backgroundColor: 'white',
                    }}
                  ></div>
                </IonItem>
                <IonItem lines="none" style={{ minHeight: '30px' }}>
                  <div
                    className="popover-stat"
                    style={{
                      display: 'flex',
                      width: '100%',
                      padding: '2px 16px 4px',
                    }}
                  >
                    <span style={{ minWidth: '90px', textAlign: 'left' }}>
                      Net Flow:
                    </span>
                    <span
                      style={{
                        flex: 1,
                        textAlign: 'right',
                        paddingLeft: '16px',
                        color:
                          popoverData.headerData.diff < 0
                            ? 'var(--ion-color-danger)'
                            : popoverData.headerData.diff > 0
                              ? 'var(--ion-color-success)'
                              : undefined,
                        fontWeight: 600,
                      }}
                    >
                      {NumberUtils.formatCurrency(
                        popoverData.headerData.diff,
                        currency,
                      )}
                    </span>
                  </div>
                </IonItem>
              </>
            )}
          </IonList>
        </IonContent>
      </IonPopover>
    </>
  );
};

export default PlannerGrid;
