import React from 'react';
import AITransactionAnalysis from '@/features/ai/transaction-analysis/components/AITransactionAnalysis';

interface AIBudgetCreationViewProps {
  onCancel?: () => void;
}

export const AIBudgetCreationView: React.FC<AIBudgetCreationViewProps> = ({
  onCancel,
}) => {
  return (
    <AITransactionAnalysis
      mode="budget"
      onCancel={onCancel}
    />
  );
};
