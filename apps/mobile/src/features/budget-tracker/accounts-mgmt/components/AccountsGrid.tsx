import React, { useMemo } from 'react';
import { DataGrid, DataGridColumn } from '@/core/components/DataGrid';
import { Account } from '@my-eb-app/shared/types/budget-tracker';
import { EntityWithId } from '@/core/types';
import { NumberUtils } from '@/core/utils/NumberUtils';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { useTheme } from '@/core/contexts/ThemeContext';
import { getAccountColor } from '@my-eb-app/shared';

interface AccountsGridProps {
  accounts: Account[];
  selectedAccount?: Account;
  onReorder?: (draggedData: EntityWithId, toIndex: number) => void;
  disableDragging?: boolean;
  showIconColumn?: boolean;
  onSelect?: (account: Account) => void;
  onRowDoubleClick?: (account: Account) => void;
  className?: string;
  onSettingsReady?: (openSettings: () => void) => void;
}

const AccountsGrid: React.FC<AccountsGridProps> = ({
  accounts = [],
  selectedAccount,
  onReorder,
  disableDragging,
  showIconColumn,
  onSelect,
  onRowDoubleClick,
  onSettingsReady,
}) => {
  const { currency } = useApp();
  const { palette, backgroundColor } = useTheme();

  const columns: DataGridColumn[] = [
    {
      key: 'nm',
      field: 'nm',
      headerName: 'Account',
      flex: 2,
    },
    {
      key: 'typ',
      field: 'typ',
      headerName: 'Type',
      flex: 1.5,
      valueFormatter: (params: { value: string }) =>
        params.value
          ? params.value.charAt(0).toUpperCase() + params.value.slice(1)
          : '',
    },
    {
      key: 'des',
      field: 'des',
      headerName: 'Description',
      flex: 4.5,
    },
    {
      key: 'bal',
      field: 'bal',
      headerName: 'Balance',
      flex: 1.5,
      align: 'right',
      valueFormatter: (params: { value: number }) =>
        NumberUtils.formatCurrency(params.value ?? 0, currency),
    },
  ];

  // Prepare rows with dynamic palette colors based on account position
  const preparedRows = useMemo(() => {
    const context = { palette, backgroundColor };
    // Sort by sort order to get consistent index-based colors
    const sortedAccounts = [...accounts].sort((a, b) => a.sort - b.sort);

    return sortedAccounts.map((account, index) => ({
      ...account,
      clr: getAccountColor(index, context),
    }));
  }, [accounts, palette, backgroundColor]);

  return (
    <DataGrid
      data-testid="accounts-data-grid"
      columns={columns}
      rows={preparedRows}
      onReorder={onReorder}
      disableDragging={disableDragging}
      showIconColumn={showIconColumn}
      onRowClick={(row) => onSelect?.(row as Account)}
      onRowDoubleClick={(row) => onRowDoubleClick?.(row as Account)}
      selectedRow={selectedAccount}
      gridId="accounts"
      onSettingsReady={onSettingsReady}
    />
  );
};

export default AccountsGrid;
