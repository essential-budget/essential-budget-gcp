import React from 'react';
import { AITransactionAnalysis, type AIType } from './AITransactionAnalysis';

interface AIBudgetCreationViewProps {
  onComplete?: () => void;
  onCancel?: () => void;
  aiType?: AIType;
}

export const AIBudgetCreationView: React.FC<AIBudgetCreationViewProps> = ({
  onComplete,
  onCancel,
  aiType = 'CopyPrompt',
}) => {
  return (
    <AITransactionAnalysis
      mode="budget"
      aiType={aiType}
      onComplete={onComplete}
      onCancel={onCancel}
    />
  );
};
