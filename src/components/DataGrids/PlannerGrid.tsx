import React, { useMemo } from 'react';
import DataGrid, { DataGridColumn } from '@/components/DataGrids/base/DataGrid';
import {
  GridItemEvent,
  ItemEvent,
  ItemEventHeader,
} from '@/types/BudgetsModel';
import { OrderedEntityWithId } from './base/types';
import { NumberUtils } from '@/utils/NumberUtils';
import { useApp } from '@/contexts/AppContext';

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
    },
    {
      key: 'sts',
      field: 'stsFormatted',
      headerName: 'Status',
      width: 120,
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
    key: 'tot',
    field: `totals.${index}.bal`,
    headerName: total.nm,
    width: 120,
    align: 'right' as const,
    valueFormatter: (params: { value: number }) =>
      NumberUtils.formatCurrency(params.value ?? 0, currency),
  }));

  return [...baseColumns, ...totalColumns];
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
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
          Difference: {NumberUtils.formatCurrency(headerData.diff, currency)}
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
  className?: string;
  columns: DataGridColumn[];
  disableDragging: boolean;
}

const PlannerGrid: React.FC<PlannerGridProps> = ({
  events = [],
  selectedItemEvent,
  onReorder,
  onSelect,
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
        // future functionality where the item may override the category icons
        icn: event.item.icn || event.item.category.icn,
        clr: event.item.clr || event.item.category.clr,
        bg: event.item.bg || event.item.category.bg,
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
      className={className}
      groupHeaderRenderer={GroupHeader}
      selectedRow={selectedItemEvent}
      disableDragging={disableDragging}
    />
  );
};

export default PlannerGrid;
