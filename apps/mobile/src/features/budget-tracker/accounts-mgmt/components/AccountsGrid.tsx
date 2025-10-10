import React from 'react';
import { DataGrid, DataGridColumn } from '@/core/components/DataGrid';
import { Account } from '@my-eb-app/shared/types/budget-tracker';
import { EntityWithId } from '@/core/types';
import { NumberUtils } from '@/core/utils/NumberUtils';
import { useApp } from '@/core/features/app/contexts/AppContext';

interface AccountsGridProps {
  accounts: Account[];
  selectedAccount?: Account;
  onReorder?: (draggedData: EntityWithId, toIndex: number) => void;
  disableDragging?: boolean;
  onSelect?: (account: Account) => void;
  onRowDoubleClick?: (account: Account) => void;
  className?: string;
}

const AccountsGrid: React.FC<AccountsGridProps> = ({
  accounts = [],
  selectedAccount,
  onReorder,
  disableDragging,
  onSelect,
  onRowDoubleClick,
}) => {
  const { currency } = useApp();

  const columns: DataGridColumn[] = [
    {
      key: 'nm',
      field: 'nm',
      headerName: 'Account',
      width: 150,
      minWidth: 150,
      flex: 1,
    },
    {
      key: 'bal',
      field: 'bal',
      headerName: 'Balance',
      align: 'right',
      width: 120,
      valueFormatter: (params: { value: number }) =>
        NumberUtils.formatCurrency(params.value ?? 0, currency),
    },
  ];

  return (
    <DataGrid
      data-testid="accounts-data-grid"
      columns={columns}
      rows={accounts}
      onReorder={onReorder}
      disableDragging={disableDragging}
      onRowClick={(row) => onSelect?.(row as Account)}
      onRowDoubleClick={(row) => onRowDoubleClick?.(row as Account)}
      selectedRow={selectedAccount}
      gridId="accounts"
    />
  );
};

export default AccountsGrid;
