import React from 'react';
import AITransactionAnalysis from '@/features/ai-integration/components/AITransactionAnalysis';

interface TransactionImporterProps {
  isOpen: boolean;
  onClose: () => void;
  aiType?: 'easy' | 'easier' | 'easiest';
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
  aiType = 'easier',
  existingBudgetId,
  accounts,
  plannerEvents,
  onConfirm,
}) => {
  // Map the aiType to what AITransactionAnalysis expects
  const mappedAiType = aiType === 'easiest' ? 'Integrated' : 'CopyPrompt';

  // Always render the component but hide it with CSS when not open
  return (
    <div style={{ display: isOpen ? 'block' : 'none' }}>
      <AITransactionAnalysis
        mode="planner" // Use planner mode for matching transactions to resolve items
        aiType={mappedAiType}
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