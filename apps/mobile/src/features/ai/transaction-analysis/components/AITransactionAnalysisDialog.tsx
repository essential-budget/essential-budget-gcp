import React from 'react';
import { IonContent } from '@ionic/react';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import AITransactionAnalysis, {
  AIAnalysisMode,
} from './AITransactionAnalysis';
import type { ItemEvent } from '@my-eb-app/shared/types/budget-tracker';
import type { LoadingStage } from './AILoadingModal';

interface AITransactionAnalysisDialogProps {
  isOpen: boolean;
  onClose: () => void;
  mode?: AIAnalysisMode;
  existingBudgetId?: string;
  budgetAccounts?: any[];
  plannerItems?: ItemEvent[];
  onConfirm?: (
    resolutions: any[],
    transactions?: any[],
  ) => void | Promise<void>;
  onLoadingChange?: (isLoading: boolean, stage?: LoadingStage, message?: string) => void;
}

const AITransactionAnalysisDialog: React.FC<
  AITransactionAnalysisDialogProps
> = ({
  isOpen,
  onClose,
  mode = 'budget',
  existingBudgetId,
  budgetAccounts,
  plannerItems,
  onConfirm,
  onLoadingChange,
}) => {
  const getTitle = () => {
    const titles = {
      budget: 'AI Budget Creation',
      accounts: 'AI Account Creation',
      planner: 'AI Transaction Matching',
    };
    return titles[mode];
  };

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title={getTitle()}
      cancelButtonText="Close"
      // No save button - the component handles its own actions
      breakpoints={[0, 1]}
      initialBreakpoint={1}
    >
      <IonContent className="ai-dialog-content">
        <AITransactionAnalysis
          mode={mode}
          existingBudgetId={existingBudgetId}
          budgetAccounts={budgetAccounts}
          plannerItems={plannerItems}
          onCancel={onClose}
          onConfirm={onConfirm}
          onLoadingChange={onLoadingChange}
        />
      </IonContent>
    </StandardModalLayout>
  );
};

export default AITransactionAnalysisDialog;
