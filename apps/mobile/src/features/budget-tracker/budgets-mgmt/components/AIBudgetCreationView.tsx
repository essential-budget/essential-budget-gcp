import React from 'react';
import { AITransactionAnalysis, type AIType } from '@/features/ai-integration';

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
