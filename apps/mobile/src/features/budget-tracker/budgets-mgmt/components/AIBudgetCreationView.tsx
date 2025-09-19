import React from 'react';
import AITransactionAnalysis from '@/features/ai-integration/components/AITransactionAnalysis';
import type { AIType } from '@/features/ai-integration';

interface AIBudgetCreationViewProps {
  onCancel?: () => void;
  aiType?: AIType;
}

export const AIBudgetCreationView: React.FC<AIBudgetCreationViewProps> = ({
  onCancel,
  aiType = 'CopyPrompt',
}) => {
  return (
    <AITransactionAnalysis
      mode="budget"
      aiType={aiType}
      onCancel={onCancel}
    />
  );
};
