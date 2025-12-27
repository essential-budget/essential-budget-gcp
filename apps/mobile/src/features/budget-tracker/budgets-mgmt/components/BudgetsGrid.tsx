import React, { useMemo, useCallback } from 'react';
import { IonIcon } from '@ionic/react';
import {
  lockClosedOutline,
  peopleOutline,
  globeOutline,
  arrowForward,
} from 'ionicons/icons';
import { DataGrid, DataGridColumn } from '@/core/components/DataGrid';
import { Budget } from '@my-eb-app/shared/types/budget-tracker';
import { ACCESS_TYPE } from '@my-eb-app/shared/schemas';
import { EntityWithId } from '@/core/types';
import { useFontSize } from '@/core/hooks/useFontSize';

type BudgetGroup = 'personal' | 'shared' | 'public';

interface BudgetGroupHeader {
  id: string;
  header: true;
  groupType: BudgetGroup;
  count: number;
}

type BudgetGridRow = Budget | BudgetGroupHeader;

function isGroupHeader(row: BudgetGridRow): row is BudgetGroupHeader {
  return 'header' in row && row.header === true;
}

/**
 * Categorizes a budget into Personal, Shared, or Public
 * Uses the new `acc` field, with fallback to deprecated `isPub`/`isShr` flags
 */
function getBudgetGroup(budget: Budget): BudgetGroup {
  // Prefer new acc field
  if (budget.acc !== undefined) {
    switch (budget.acc) {
      case ACCESS_TYPE.PUBLIC:
        return 'public';
      case ACCESS_TYPE.SHARED:
        return 'shared';
      case ACCESS_TYPE.PRIVATE:
      default:
        return 'personal';
    }
  }

  // Fallback to deprecated flags for backward compatibility
  const isPublic = (budget as any).isPub || false;
  const isShared = (budget as any).isShr || false;

  if (isPublic) return 'public';
  if (isShared) return 'shared';
  return 'personal';
}

const GROUP_CONFIG: Record<
  BudgetGroup,
  { label: string; icon: string; order: number }
> = {
  personal: { label: 'Personal', icon: lockClosedOutline, order: 0 },
  shared: { label: 'Shared', icon: peopleOutline, order: 1 },
  public: { label: 'Public', icon: globeOutline, order: 2 },
};

/**
 * Groups budgets by category and inserts header rows
 */
function groupBudgetsWithHeaders(budgets: Budget[]): BudgetGridRow[] {
  // Group budgets by category
  const groups: Record<BudgetGroup, Budget[]> = {
    personal: [],
    shared: [],
    public: [],
  };

  for (const budget of budgets) {
    const group = getBudgetGroup(budget);
    groups[group].push(budget);
  }

  // Build result with headers for non-empty groups
  const result: BudgetGridRow[] = [];
  const groupOrder: BudgetGroup[] = ['personal', 'shared', 'public'];

  for (const groupType of groupOrder) {
    const groupBudgets = groups[groupType];
    if (groupBudgets.length > 0) {
      // Add header row
      result.push({
        id: `header-${groupType}`,
        header: true,
        groupType,
        count: groupBudgets.length,
      });
      // Add budgets in this group
      result.push(...groupBudgets);
    }
  }

  return result;
}

/**
 * Gets the group type for a position in the grouped rows array.
 * Returns the group that the row at the given index belongs to.
 */
function getGroupAtIndex(
  groupedRows: BudgetGridRow[],
  index: number,
): BudgetGroup | null {
  // Walk backwards from the index to find the nearest header
  for (let i = index; i >= 0; i--) {
    const row = groupedRows[i];
    if (isGroupHeader(row)) {
      return row.groupType;
    }
  }
  return null;
}

/**
 * Calculates the position within a group (excluding header rows from other groups)
 * for reordering purposes.
 */
function getPositionWithinGroup(
  groupedRows: BudgetGridRow[],
  targetIndex: number,
  targetGroup: BudgetGroup,
): number {
  let position = 0;
  for (let i = 0; i < groupedRows.length && i < targetIndex; i++) {
    const row = groupedRows[i];
    if (!isGroupHeader(row) && getBudgetGroup(row) === targetGroup) {
      position++;
    }
  }
  return position;
}

const BudgetGroupHeaderRenderer: React.FC<{ data: Record<string, any> }> = ({
  data,
}) => {
  const headerData = data as BudgetGroupHeader;
  const config = GROUP_CONFIG[headerData.groupType];

  return (
    <div
      className="budget-group-header"
      style={{
        display: 'flex',
        flexDirection: 'row',
        alignItems: 'center',
        gap: '0.5rem',
        paddingLeft: '0.25rem',
        height: '100%',
        opacity: 0.85,
      }}
    >
      <IonIcon
        icon={config.icon}
        style={{
          fontSize: '1.1rem',
          opacity: 0.9,
        }}
      />
      <span style={{ fontWeight: 600, fontSize: '0.95rem' }}>
        {config.label}
      </span>
      <span className="plain-badge-style">{headerData.count}</span>
    </div>
  );
};

interface BudgetsGridProps {
  budgets: Budget[];
  selectedBudget?: Budget;
  onReorder?: (draggedData: EntityWithId, toIndex: number) => void;
  onSelect?: (budget: Budget | null) => void;
  onOpen?: (data: any) => void;
  onRowDoubleClick?: (budget: Budget) => void;
  className?: string;
  /** Map of theme ID to theme name for display */
  themeNames?: Map<string, string>;
  /** Map of icon set ID to icon set name for display */
  iconSetNames?: Map<string, string>;
  onSettingsReady?: (openSettings: () => void) => void;
}

const BudgetsGrid: React.FC<BudgetsGridProps> = ({
  budgets = [],
  selectedBudget,
  onReorder,
  onSelect,
  onOpen,
  onRowDoubleClick,
  themeNames,
  iconSetNames,
  onSettingsReady,
}) => {
  const { fontSize } = useFontSize();

  // Group budgets with headers for Personal, Shared, Public sections
  const groupedRows = useMemo(
    () => groupBudgetsWithHeaders(budgets),
    [budgets],
  );

  // Handle reorder with constraint to keep budgets within their group
  const handleReorder = useCallback(
    (draggedData: EntityWithId, toIndex: number) => {
      if (!onReorder) return;

      const draggedBudget = draggedData as Budget;
      const draggedGroup = getBudgetGroup(draggedBudget);
      const targetGroup = getGroupAtIndex(groupedRows, toIndex);

      // Only allow reorder within the same group
      if (targetGroup !== draggedGroup) {
        return;
      }

      // Calculate position within the group for the parent's onReorder
      const positionInGroup = getPositionWithinGroup(
        groupedRows,
        toIndex,
        draggedGroup,
      );
      onReorder(draggedData, positionInGroup);
    },
    [onReorder, groupedRows],
  );

  // Calculate scaled column widths based on font size
  const columns: DataGridColumn[] = useMemo(
    () => [
      {
        key: 'nm',
        field: 'nm',
        headerName: 'Budget',
      },
      {
        key: 'theme',
        field: 'thmId',
        headerName: 'Theme',
        valueFormatter: ({ value, data }) => {
          if (!value) return 'Default';
          // Use name from budget data (set via JOIN), fallback to lookup map
          if (data?.thmNm) return data.thmNm;
          return themeNames?.get(value) || 'Custom';
        },
      },
      {
        key: 'iconSet',
        field: 'icnSetId',
        headerName: 'Icon Set',
        valueFormatter: ({ value, data }) => {
          if (!value) return 'Default';
          // Use name from budget data (set via JOIN), fallback to lookup map
          if (data?.icnSetNm) return data.icnSetNm;
          return iconSetNames?.get(value) || 'Custom';
        },
      },
      {
        key: 'share-info',
        headerName: 'Sharing',
        cellRenderer: 'ShareIconCellRenderer',
      },
      {
        key: 'open-button',
        headerName: 'Actions',
        align: 'center',
        cellRenderer: 'ButtonCellRenderer',
        cellRendererParams: {
          icon: arrowForward,
          ariaLabel: 'Open Budget',
          onClick: onOpen,
        },
      },
    ],
    [fontSize, onOpen, themeNames, iconSetNames],
  );

  const handleRowClick = (row: Record<string, any> | null) => {
    if (row && isGroupHeader(row as BudgetGridRow)) return;
    onSelect?.(row as Budget | null);
  };

  const handleRowDoubleClick = (row: Record<string, any>) => {
    if (isGroupHeader(row as BudgetGridRow)) return;
    onRowDoubleClick?.(row as Budget);
  };

  return (
    <DataGrid
      data-testid="budgets-data-grid"
      columns={columns}
      rows={groupedRows}
      onReorder={handleReorder}
      onRowClick={handleRowClick}
      onRowDoubleClick={handleRowDoubleClick}
      selectedRow={selectedBudget}
      gridId="budgets"
      groupHeaderRenderer={BudgetGroupHeaderRenderer}
      allowCrossHeaderDrag={false}
      onSettingsReady={onSettingsReady}
    />
  );
};

export default BudgetsGrid;
