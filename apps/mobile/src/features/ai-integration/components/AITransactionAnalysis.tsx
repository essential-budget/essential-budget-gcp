import React, { useState, useEffect } from 'react';
import {
  IonToast,
  IonButton,
  IonIcon,
  IonCard,
  IonCardContent,
  IonCardHeader,
  IonCardTitle,
  IonPage,
  IonSpinner,
  IonContent,
} from '@ionic/react';
import { useHistory } from 'react-router-dom';
import { Bot } from 'lucide-react';
import { arrowBack } from 'ionicons/icons';
import { useAuth } from '@/core/features/user-account/contexts/AuthContext';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { TransactionAnalysisService, type ColorTheme } from '../services/TransactionAnalysisService';
import { PromptGenerationService } from '../services/PromptGenerationService';
import { SubscriptionView } from '@/core/features/subscription/components/SubscriptionView';
import type { User, Budget, ItemEvent } from '@/features/budget-tracker/types';

// Extracted Components
import { FileUploadArea } from './FileUploadArea';
import { AILoadingModal, type LoadingStage } from './AILoadingModal';
import { AIErrorModal, type AIErrorInfo } from './AIErrorModal';
import { BudgetFormSection } from './BudgetFormSection';
import { IntroCard } from './IntroCard';
import { PromptCopySection } from './PromptCopySection';
import { PasteResponseSection } from './PasteResponseSection';
import { MatchReviewModal, type TransactionMatch } from './MatchReviewModal';
import { ErrorBoundary } from './ErrorBoundary';

// Hooks
import { useFileHandling } from '../hooks/useFileHandling';
import { useAITransactionHandlers } from '../hooks/useAITransactionHandlers';
import { usePlannerMode } from '../hooks/usePlannerMode';

// Styles
import '../styles/AIBudgetCreationView.scss';
import '../styles/TransactionImport.scss';

export type AIAnalysisMode = 'budget' | 'accounts' | 'planner';
export type AIType = 'CopyPrompt' | 'Integrated';

interface AITransactionAnalysisProps {
  mode?: AIAnalysisMode;
  aiType?: AIType;
  existingBudgetId?: string;
  budgetAccounts?: any[];
  plannerItems?: ItemEvent[]; // Now expects ItemEvent array directly
  onCancel?: () => void;
  onConfirm?: (resolutions: any[], transactions?: any[]) => void; // For planner mode - handle confirmed matches
}

interface FormData {
  name: string;
  cur: string;
}

export const AITransactionAnalysis: React.FC<AITransactionAnalysisProps> = ({
  mode = 'budget',
  aiType = 'CopyPrompt',
  existingBudgetId,
  budgetAccounts,
  plannerItems,
  onCancel,
  onConfirm,
}) => {
  const history = useHistory();
  const { user } = useAuth();
  const { budgetTrackerService, firestore, setBudgetCreationSuccess } = useApp();

  // Core state
  const [budgetUser, setBudgetUser] = useState<User | null>(null);
  const [isLoadingUser, setIsLoadingUser] = useState(true);
  const [budgets, setBudgets] = useState<Budget[]>([]);
  const [formData, setFormData] = useState<FormData>({ name: '', cur: 'USD' });
  const [touched, setTouched] = useState({ name: false, cur: false });
  const [isDuplicateName, setIsDuplicateName] = useState(false);
  const [colorTheme, setColorTheme] = useState<ColorTheme>('ocean');

  // Workflow state
  const [step, setStep] = useState<'input' | 'prompt' | 'paste'>('input');
  const [generatedPrompt, setGeneratedPrompt] = useState('');
  const [aiResponse, setAiResponse] = useState('');
  const [copied, setCopied] = useState(false);
  const [validationErrors, setValidationErrors] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');
  const [showMatchReview, setShowMatchReview] = useState(false);
  const [aiMatches, setAiMatches] = useState<TransactionMatch[]>([]);
  const [transactions, setTransactions] = useState<any[]>([]);

  const service = TransactionAnalysisService.getInstance();
  const userIsPremium = budgetUser?.subscription?.status === 'premium';
  const isPremium = aiType === 'Integrated' && userIsPremium;

  // Use custom hooks
  const fileHandling = useFileHandling(aiType, userIsPremium);
  const aiHandlers = useAITransactionHandlers({
    mode,
    userId: user?.uid || '',
    firestore,
    budgetTrackerService,
    setBudgetCreationSuccess,
  });

  // Subscribe to user and budgets
  useEffect(() => {
    const subscription = budgetTrackerService.user$.subscribe((user: User | null) => {
      setBudgetUser(user);
      setIsLoadingUser(false);
    });
    return () => subscription.unsubscribe();
  }, [budgetTrackerService]);

  useEffect(() => {
    const subscription = budgetTrackerService.budgets$.subscribe((budgetList: Budget[] | null) => {
      setBudgets(budgetList || []);
    });
    return () => subscription.unsubscribe();
  }, [budgetTrackerService]);

  // Check for duplicate names
  useEffect(() => {
    if (mode === 'budget' && touched.name && formData.name?.trim()) {
      const duplicate = budgets.some(
        (b) => b.nm.toLowerCase() === formData.name.trim().toLowerCase() && !b.x
      );
      setIsDuplicateName(duplicate);
    } else {
      setIsDuplicateName(false);
    }
  }, [formData.name, budgets, touched.name, mode]);

  const handleSkip = () => {
    if (onCancel) {
      onCancel();
    } else {
      history.push('/tracker/budgets/create');
    }
  };

  const handleGeneratePrompt = () => {
    // For planner mode, use specialized prompt generation
    if (mode === 'planner') {
      return handleGeneratePlannerPrompt();
    }

    setTouched({ name: true, cur: false });

    if (!fileHandling.transactionText.trim()) {
      setError('Please upload a bank transaction file');
      return;
    }

    if (mode === 'budget' && (!formData.name.trim() || isDuplicateName)) {
      return;
    }

    const fileSections = fileHandling.fileNames.map((fileName, index) => ({
      fileName,
      accountName: fileHandling.accountNames[fileName] || `Account ${index + 1}`,
      content: fileHandling.fileContents[fileName] || '',
    }));

    const prompt = mode === 'accounts'
      ? PromptGenerationService.generateAccountImportPrompt(
          fileHandling.transactionText,
          colorTheme,
          formData.name.trim(), // This would be existing budget name for accounts mode
          formData.cur,
          fileSections
        )
      : PromptGenerationService.generateBudgetPrompt(
          fileHandling.transactionText,
          colorTheme,
          formData.name.trim(),
          formData.cur,
          fileSections
        );

    setGeneratedPrompt(prompt);
    setError('');
    setStep('prompt');
  };

  const handleGeneratePlannerPrompt = () => {
    if (!fileHandling.transactionText.trim()) {
      setError('Please upload a bank transaction file (CSV, TSV, or TXT)');
      return;
    }

    // Build file sections with account information for planner mode
    const accountSections = fileHandling.fileNames.map((fileName, index) => {
      const accountId = fileHandling.accountNames[fileName];
      let accountName = `Account ${index + 1}`;

      // Get account name from budgetAccounts
      if (budgetAccounts && accountId) {
        const account = budgetAccounts.find((a: any) => a.id === accountId);
        if (account) {
          accountName = account.nm;
        }
      }

      // In planner mode, we show ALL scheduled items (not filtered by account)
      const allItems = plannerItems || [];
      const accountItems = allItems.slice(0, 100);

      return {
        fileName,
        accountId,
        accountName,
        content: fileHandling.fileContents[fileName] || '',
        scheduledItems: accountItems,
      };
    });

    // Use the service to generate the prompt with budget currency
    const prompt = PromptGenerationService.generatePlannerMatchingPrompt(accountSections, budgetCurrency);

    setGeneratedPrompt(prompt);
    setError('');
    setStep('prompt');
  };

  // Get the current budget's currency for planner mode
  const currentBudget = existingBudgetId ? budgets.find(b => b.id === existingBudgetId) : null;
  const budgetCurrency = currentBudget?.cur || 'USD';

  const plannerMode = usePlannerMode({
    fileNames: fileHandling.fileNames,
    fileContents: fileHandling.fileContents,
    accountNames: fileHandling.accountNames,
    transactionText: fileHandling.transactionText,
    budgetAccounts: budgetAccounts || [],
    plannerItems: plannerItems || [],
    isPremium,
    budgetCurrency: mode === 'planner' ? budgetCurrency : undefined,
    onSuccess: (result) => {
      // Handle successful matching
      console.log('Transaction analysis result:', result);

      // Check if the response contains an error (e.g., currency mismatch)
      if (result && typeof result === 'object' && 'error' in result) {
        // Currency mismatch or other AI-detected error
        const errorMessage = typeof (result as any).error === 'string'
          ? (result as any).error
          : 'An error occurred processing the transactions';
        plannerMode.setError({
          title: 'Transaction Processing Error',
          message: errorMessage,
          isRetryable: false,
          originalError: errorMessage
        });
        return;
      }

      // Extract matches and transactions from the result
      if (result && typeof result === 'object' && 'matches' in result) {
        const matchesArray = Array.isArray(result.matches) ? result.matches : [];
        const transactionsArray = Array.isArray(result.transactions) ? result.transactions : [];

        console.log(`Found ${matchesArray.length} matches for ${transactionsArray.length} transactions`);

        if (matchesArray.length > 0) {
          setAiMatches(matchesArray);
          setTransactions(transactionsArray);
          setShowMatchReview(true);
        } else {
          setError('No matches found in the transactions');
        }
      } else {
        setError('Invalid response format from AI');
      }
    }
  });

  const handleIntegratedAI = async () => {
    if (mode === 'planner') {
      // Use the planner mode handler for transaction matching
      await plannerMode.processTransactionMatching();
      return;
    }

    if (mode === 'accounts') {
      setError('Account import with integrated AI is coming soon.');
      return;
    }

    if (!fileHandling.transactionText.trim()) {
      setError('Please upload a CSV file first');
      return;
    }

    setTouched({ name: true, cur: false });
    if (!formData.name.trim() || isDuplicateName) {
      return;
    }

    const fileSections = fileHandling.fileNames.map((fileName, index) => ({
      fileName,
      accountName: fileHandling.accountNames[fileName] || `Account ${index + 1}`,
      content: fileHandling.fileContents[fileName] || '',
    }));

    const prompt = PromptGenerationService.generateBudgetPrompt(
      fileHandling.transactionText,
      colorTheme,
      formData.name.trim(),
      formData.cur,
      fileSections
    );

    const expectedAccountNames = fileHandling.fileNames.map(
      (fileName) => fileHandling.accountNames[fileName] || `Account ${fileHandling.fileNames.indexOf(fileName) + 1}`
    );

    await aiHandlers.processAIBudgetCreation(
      prompt,
      fileHandling.transactionText,
      colorTheme,
      expectedAccountNames,
      formData.name.trim(),
      formData.cur
    );
  };

  const handleProcessResponse = () => {
    setError('');
    setValidationErrors([]);

    const expectedAccountNames = fileHandling.fileNames.map(
      (fileName) => fileHandling.accountNames[fileName] || `Account ${fileHandling.fileNames.indexOf(fileName) + 1}`
    );

    const result = service.validateAIResponse(
      aiResponse,
      expectedAccountNames,
      formData.name.trim(),
      formData.cur
    );

    if (!result.data) {
      setValidationErrors(result.errors || ['Invalid format']);
      return;
    }

    aiHandlers.handleTransactionsAnalyzed(result.data);
  };

  const handleCopyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(generatedPrompt);
      setCopied(true);
      setTimeout(() => setCopied(false), 3000);
      setTimeout(() => setStep('paste'), 1500);
    } catch (err) {
      setError('Failed to copy to clipboard');
    }
  };

  const handleCopyErrors = async () => {
    const errorText = PromptGenerationService.generateErrorCorrectionPrompt(validationErrors);

    try {
      await navigator.clipboard.writeText(errorText);
      setCopied(true);
      setTimeout(() => setCopied(false), 3000);
    } catch (err) {
      setError('Failed to copy errors to clipboard');
    }
  };

  if (isLoadingUser) {
    return (
      <IonPage>
        <IonContent>
          <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100vh' }}>
            <IonSpinner />
          </div>
        </IonContent>
      </IonPage>
    );
  }

  if (aiType === 'Integrated' && !userIsPremium) {
    return <SubscriptionView onClose={() => onCancel ? onCancel() : history.push('/tracker/budgets')} />;
  }

  const getTitle = () => {
    const titles = {
      accounts: isPremium ? 'Import Accounts with AI' : 'AI-Assisted Account Import',
      planner: isPremium ? 'Match & Resolve Transactions with AI' : 'AI-Assisted Transaction Matching',
      budget: isPremium ? 'Premium AI Assistant' : 'AI-Assisted Budget Creation'
    };
    return titles[mode];
  };

  return (
    <div className="ai-budget-creation-view">
      <div className="page-header">
        <Bot size={48} className="header-icon" style={{ color: isPremium ? 'var(--ion-color-success)' : 'var(--ion-color-primary)' }} />
        <h1 style={{ color: isPremium ? 'var(--ion-color-success)' : 'var(--ion-color-primary)' }}>{getTitle()}</h1>
      </div>

      <div className="ion-padding">
        {isPremium || step === 'input' ? (
          <div className="transaction-import input-step">
            <IonCard>
              <IonCardHeader>
                <IonCardTitle style={{ color: isPremium ? 'var(--ion-color-success)' : 'var(--ion-color-primary)' }}>
                  {mode === 'planner' ? 'Match & Resolve Transactions' : 'Import Bank Transactions'}
                </IonCardTitle>
              </IonCardHeader>
              <IonCardContent>
                <div className="left-column">
                  <IntroCard mode={mode} isPremium={isPremium} />
                </div>
                <div className="right-column">
                  <BudgetFormSection
                    mode={mode}
                    formData={formData}
                    colorTheme={colorTheme}
                    touched={touched}
                    isDuplicateName={isDuplicateName}
                    onFormChange={(field, value) => {
                      setFormData(prev => ({ ...prev, [field]: value }));
                      if (field === 'name') setTouched(prev => ({ ...prev, name: true }));
                    }}
                    onColorThemeChange={setColorTheme}
                    onFieldBlur={(field) => setTouched(prev => ({ ...prev, [field]: true }))}
                  />
                  <FileUploadArea
                    fileNames={fileHandling.fileNames}
                    fileSizes={fileHandling.fileSizes}
                    accountNames={fileHandling.accountNames}
                    budgetAccounts={budgetAccounts}
                    mode={mode}
                    aiType={aiType}
                    userIsPremium={userIsPremium}
                    isDragging={fileHandling.isDragging}
                    onFileSelect={(files, append) => fileHandling.handleFileSelect(files, append, mode, budgetAccounts)}
                    onRemoveFile={fileHandling.handleRemoveFile}
                    onAccountNameChange={(fileName, value) => fileHandling.setAccountNames(prev => ({ ...prev, [fileName]: value }))}
                    onDragOver={fileHandling.handleDragOver}
                    onDragLeave={fileHandling.handleDragLeave}
                    onDrop={fileHandling.handleDrop}
                  />
                </div>
                <div className="action-buttons">
                  <IonButton fill="outline" onClick={handleSkip} color={isPremium ? 'success' : 'primary'}>
                    <IonIcon icon={arrowBack} slot="start" />
                    Back
                  </IonButton>
                  <IonButton
                    onClick={isPremium ? handleIntegratedAI : handleGeneratePrompt}
                    disabled={!fileHandling.transactionText.trim() || (mode === 'budget' && (!formData.name.trim() || isDuplicateName))}
                    color={isPremium ? 'success' : 'primary'}
                  >
                    {isPremium ? (mode === 'planner' ? 'Match Transactions' : mode === 'accounts' ? 'Import Accounts' : 'Create Budget') : 'Generate AI Prompt'}
                  </IonButton>
                </div>
              </IonCardContent>
            </IonCard>
          </div>
        ) : step === 'prompt' ? (
          <PromptCopySection generatedPrompt={generatedPrompt} copied={copied} onBack={() => { setStep('input'); setCopied(false); }} onCopy={handleCopyPrompt} />
        ) : (
          <PasteResponseSection
            aiResponse={aiResponse}
            validationErrors={validationErrors}
            error={error || fileHandling.error || aiHandlers.error}
            copied={copied}
            mode={mode}
            onBack={() => { setStep('prompt'); setAiResponse(''); setError(''); setValidationErrors([]); }}
            onProcess={handleProcessResponse}
            onCopyErrors={handleCopyErrors}
            onResponseChange={setAiResponse}
          />
        )}
      </div>

      <AILoadingModal
        isOpen={aiHandlers.isCreating || aiHandlers.isProcessingAI || plannerMode.isProcessing}
        isProcessingAI={aiHandlers.isProcessingAI || plannerMode.isProcessing}
        loadingStage={aiHandlers.loadingStage as LoadingStage}
        loadingMessage={plannerMode.isProcessing ? plannerMode.loadingMessage : aiHandlers.loadingMessage}
      />

      <AIErrorModal
        error={aiHandlers.aiError || plannerMode.error}
        onDismiss={() => {
          aiHandlers.setAiError(null);
          plannerMode.setError(null);
        }}
        onRetry={() => {
          aiHandlers.setAiError(null);
          plannerMode.setError(null);
          if (isPremium) {
            handleIntegratedAI();
          } else {
            handleGeneratePrompt();
          }
        }}
        onUseManual={() => {
          aiHandlers.setAiError(null);
          plannerMode.setError(null);
          setStep('input');
        }}
        isPremium={isPremium}
        mode={mode}
      />

      <IonToast isOpen={!!error || !!fileHandling.error || !!aiHandlers.error} onDidDismiss={() => { setError(''); fileHandling.setError(''); aiHandlers.setError(''); }} message={error || fileHandling.error || aiHandlers.error} duration={3000} color="danger" />
      <IonToast isOpen={!!successMessage || !!aiHandlers.successMessage} onDidDismiss={() => { setSuccessMessage(''); aiHandlers.setSuccessMessage(''); }} message={successMessage || aiHandlers.successMessage} duration={5000} color="success" />

      {/* Match Review Modal wrapped in ErrorBoundary */}
      <ErrorBoundary
        fallback={
          <IonCard color="danger">
            <IonCardContent>
              <p>Error displaying matches. Please try again.</p>
            </IonCardContent>
          </IonCard>
        }
      >
        <MatchReviewModal
          isOpen={showMatchReview}
          matches={aiMatches}
          transactions={transactions}
          itemEvents={plannerItems || []}
          onConfirm={(selectedMatches) => {
          console.log('User confirmed matches:', selectedMatches);
          setShowMatchReview(false);
          setSuccessMessage(`Resolving ${selectedMatches.length} transactions...`);

          // Call the parent's onConfirm if provided
          if (onConfirm) {
            // Convert matches to the resolution format expected by the planner
            const resolutions = selectedMatches.map(match => ({
              itemId: match.itemId,
              eventPos: match.eventPos,
              transactionIndex: match.transactionIndex,
              confidence: match.confidence,
              matchReason: match.matchReason,
              transaction: match.transaction, // Include transaction data for tracking items
            }));
            onConfirm(resolutions, transactions); // Also pass the full transactions array
          }

          // Close the modal after a delay
          if (onCancel) {
            setTimeout(() => onCancel(), 1500);
          }
        }}
        onCancel={() => {
          setShowMatchReview(false);
          setAiMatches([]);
        }}
      />
      </ErrorBoundary>
    </div>
  );
};

// Internal component for the actual implementation
const AITransactionAnalysisInternal = AITransactionAnalysis;

// Export wrapped with ErrorBoundary
export { AITransactionAnalysisInternal };
export default function AITransactionAnalysisWithErrorBoundary(props: AITransactionAnalysisProps) {
  return (
    <ErrorBoundary>
      <AITransactionAnalysisInternal {...props} />
    </ErrorBoundary>
  );
}