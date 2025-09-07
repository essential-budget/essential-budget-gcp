import React, { useMemo } from 'react';
import { DataGrid, DataGridColumn } from '@/core/components/DataGrid';
import {
  GridItemEvent,
  ItemEvent,
  ItemEventHeader,
} from '@/features/budget-tracker/types';
import { OrderedEntityWithId } from '@/core/types';
import { NumberUtils } from '@/core/utils/NumberUtils';
import { useApp } from '@/core/features/app/contexts/AppContext';

// Type guard to check if an item is a header
function isItemEventHeader(item: GridItemEvent): item is ItemEventHeader {
  return 'header' in item && item.header === true;
}

// Export getColumns for use in PlannerPage
export const getColumns = (
  events: GridItemEvent[] = [],
  currency: string,
): DataGridColumn[] => {
  const baseColumns: DataGridColumn[] = [
    {
      key: 'nm',
      field: 'displayName',
      headerName: 'Name',
      width: 150,
      minWidth: 150,
      flex: 1,
      cellRenderer: 'NameWithBadgeCellRenderer',
    },
    {
      key: 'typ',
      field: 'item.category.typ',
      headerName: 'Type',
      width: 100,
      valueFormatter: (params: { value: string }) =>
        params.value === 'I' ? 'Income' : 'Expense',
    },
    {
      key: 'catNm',
      field: 'item.category.nm',
      headerName: 'Category',
      width: 150,
    },
    {
      key: 'actNm',
      field: 'item.account.nm',
      headerName: 'Account',
      width: 150,
    },
    {
      key: 'sts',
      field: 'stsFormatted',
      headerName: 'Paid',
      width: 120,
      align: 'center',
      cellRenderer: 'StatusCellRenderer',
    },
    {
      key: 'due',
      field: 'dueOn',
      headerName: 'Due',
      width: 120,
      align: 'right',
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
    {
      key: 'pay',
      field: 'payOn',
      headerName: 'Pay',
      width: 120,
      align: 'right',
    },
    {
      key: 'auto',
      field: 'item.auto',
      headerName: 'Auto Pay',
      width: 100,
      align: 'center',
      cellRenderer: 'PlannerAutoPayCellRenderer',
    },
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
    {
      key: 'amt',
      field: 'amt',
      headerName: 'Amount',
      width: 120,
      align: 'right',
      valueFormatter: (params: { value: number }) =>
        NumberUtils.formatCurrency(params.value ?? 0, currency),
      cellClass: (params: any) => {
        const classes = [];
        if (params.value < 0) classes.push('negative-value');
        return classes.join(' ');
      },
    },
  ];

  // Find first non-header event
  const firstEvent = events.find((event) => !isItemEventHeader(event)) as
    | ItemEvent
    | undefined;

  if (!firstEvent || !firstEvent.totals?.length) {
    return baseColumns;
  }

  const totalColumns = firstEvent.totals.map((total, index) => ({
    key: `tot_${index}_${total.nm.replace(/\s+/g, '_')}`,
    field: `totals.${index}.bal`,
    headerName: total.nm,
    width: 120,
    align: 'right' as const,
    valueFormatter: (params: { value: number }) =>
      NumberUtils.formatCurrency(params.value ?? 0, currency),
    cellClass: (params: any) => {
      const classes = [];
      if (params.value < 0) classes.push('negative-value');
      return classes.join(' ');
    },
  }));

  return [...baseColumns, ...totalColumns];
};

const GroupHeader: React.FC<{ data: Record<string, any> }> = ({ data }) => {
  const { currency } = useApp();

  // Use type assertion to ensure 'data' is treated as ItemEventHeader
  const headerData = data as ItemEventHeader;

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
                headerData.diff < 0 ? 'var(--ion-color-danger)' : undefined,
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
  selectedItemEvent?: ItemEvent;
  onReorder?: (draggedData: OrderedEntityWithId, toIndex: number) => void;
  onSelect?: (itemEvent: ItemEvent) => void;
  onRowDoubleClick?: (itemEvent: ItemEvent) => void;
  className?: string;
  columns: DataGridColumn[];
  disableDragging: boolean;
}

const PlannerGrid: React.FC<PlannerGridProps> = ({
  events = [],
  selectedItemEvent,
  onReorder,
  onSelect,
  onRowDoubleClick,
  className,
  columns,
  disableDragging = false,
}) => {
  const preparedRows = useMemo(() => {
    return events.map((event, index) => {
      if (isItemEventHeader(event)) {
        return {
          ...event,
          header: true,
          index,
          id: event.id || `header-${index}`,
        };
      }

      return {
        ...event,
        index,
        id: event.id || `event-${index}`,
        // Icons come from the category
        icn: event.item.category.icn,
        clr: event.item.category.clr,
        bg: event.item.category.bg,
        category: {
          nm: event.item.category?.nm || 'Uncategorized',
          typ: event.item.category?.typ,
        },
        account: {
          nm: event.item.account?.nm || 'No Account',
        },
      };
    });
  }, [events]);

  return (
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
    />
  );
};

export default PlannerGrid;
