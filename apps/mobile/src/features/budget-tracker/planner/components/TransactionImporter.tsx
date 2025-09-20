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
  if (!isOpen) return null;

  // Map the aiType to what AITransactionAnalysis expects
  const mappedAiType = aiType === 'easiest' ? 'Integrated' : 'CopyPrompt';

  return (
    <AITransactionAnalysis
      mode="planner" // Use planner mode for matching transactions to resolve items
      aiType={mappedAiType}
      existingBudgetId={existingBudgetId}
      budgetAccounts={accounts}
      plannerItems={plannerEvents}
      onCancel={onClose}
      onConfirm={onConfirm}
    />
  );
};

export default TransactionImporter;