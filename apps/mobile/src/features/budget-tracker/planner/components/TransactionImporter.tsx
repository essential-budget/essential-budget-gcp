import React from 'react';
import AITransactionAnalysis from '@/features/ai/transaction-analysis/components/AITransactionAnalysis';

interface TransactionImporterProps {
  isOpen: boolean;
  onClose: () => void;
  existingBudgetId?: string;
  budgetItems?: any[];
  accounts?: any[];
  plannerEvents?: any[];
  onTransactionsAnalyzed?: (transactions: any[], matches: any[]) => void;
  onConfirm?: (resolutions: any[], transactions?: any[]) => void;
}

const TransactionImporter: React.FC<TransactionImporterProps> = ({
  isOpen,
  onClose,
  existingBudgetId,
  accounts,
  plannerEvents,
  onConfirm,
}) => {
  // Always render the component but hide it with CSS when not open
  // The switch inside AITransactionAnalysis will handle mode selection
  return (
    <div style={{ display: isOpen ? 'block' : 'none' }}>
      <AITransactionAnalysis
        mode="planner" // Use planner mode for matching transactions to resolve items
        existingBudgetId={existingBudgetId}
        budgetAccounts={accounts}
        plannerItems={plannerEvents}
        onCancel={onClose}
        onConfirm={onConfirm}
      />
    </div>
  );
};

export default TransactionImporter;