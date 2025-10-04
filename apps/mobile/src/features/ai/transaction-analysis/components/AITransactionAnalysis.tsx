import React, { useState, useEffect } from 'react';
import {
  IonToast,
  IonButton,
  IonIcon,
  IonCard,
  IonCardContent,
  IonPage,
  IonSpinner,
  IonContent,
  useIonToast,
  IonToggle,
  IonList,
  IonItem,
  IonLabel,
} from '@ionic/react';
import { useHistory } from 'react-router-dom';
import { Bot } from 'lucide-react';
import { arrowBack } from 'ionicons/icons';
import { useAuth } from '@/core/features/user-account/contexts/AuthContext';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { db } from '@/core/config/firebase-config';
import { subscriptionService } from '@/core/features/subscription/services/SubscriptionService';
import {
  TransactionAnalysisService,
  type ColorTheme,
} from '../services/TransactionAnalysisService';
import { PromptGenerationService } from '@my-eb-app/shared';
import { SubscriptionView } from '@/core/features/subscription/components/SubscriptionView';
import type {
  User,
  Budget,
  ItemEvent,
} from '@my-eb-app/shared/types/budget-tracker';
import { TransactionParser } from '@/features/budget-tracker/utils/TransactionParser';

// Extracted Components
import { FileUploadArea } from './FileUploadArea';
import { AIErrorModal } from './AIErrorModal';
import { AIInfoModal } from './AIInfoModal';
import { BudgetFormSection } from './BudgetFormSection';
import { PromptCopySection } from './PromptCopySection';
import { PasteResponseSection } from './PasteResponseSection';
import { MatchReviewModal } from './MatchReviewModal';
import { ErrorBoundary } from './ErrorBoundary';
import type { LoadingStage } from './AILoadingModal';

// Hooks
import { useFileHandling } from '../hooks/useFileHandling';
import { useAITransactionHandlers } from '../hooks/useAITransactionHandlers';
import { usePlannerMode } from '../hooks/usePlannerMode';
import { useWorkflowState } from '../hooks/useWorkflowState';
import { useTransactionMatching } from '../hooks/useTransactionMatching';
import { useAIMode } from '../hooks/useAIMode';

// Styles
import '../styles/AIBudgetCreationView.scss';
import '../styles/TransactionImport.scss';

export type AIAnalysisMode = 'budget' | 'accounts' | 'planner';

interface AITransactionAnalysisProps {
  mode?: AIAnalysisMode;
  existingBudgetId?: string;
  budgetAccounts?: any[];
  plannerItems?: ItemEvent[]; // Now expects ItemEvent array directly
  onCancel?: () => void;
  onConfirm?: (
    resolutions: any[],
    transactions?: any[],
  ) => void | Promise<void>; // For planner mode - handle confirmed matches
  showHeader?: boolean; // Whether to show the page header (title, toggle, etc.)
  onLoadingChange?: (isLoading: boolean, stage?: LoadingStage, message?: string) => void;
}

interface FormData {
  name: string;
  cur: string;
}

const AITransactionAnalysisComponent: React.FC<AITransactionAnalysisProps> = ({
  mode = 'budget',
  existingBudgetId,
  budgetAccounts,
  plannerItems,
  onCancel,
  onConfirm,
  showHeader = false,
  onLoadingChange,
}) => {
  const history = useHistory();
  const { user } = useAuth();
  const { budgetTrackerService, setBudgetCreationSuccess } = useApp();
  const [presentToast] = useIonToast();

  // Core state
  const [budgetUser, setBudgetUser] = useState<User | null>(null);
  const [isLoadingUser, setIsLoadingUser] = useState(true);
  const [budgets, setBudgets] = useState<Budget[]>([]);
  const [formData, setFormData] = useState<FormData>({ name: '', cur: 'USD' });
  const [touched, setTouched] = useState({ name: false, cur: false });
  const [isDuplicateName, setIsDuplicateName] = useState(false);
  const [colorTheme, setColorTheme] = useState<ColorTheme>('ocean');

  const service = TransactionAnalysisService.getInstance();

  // Check premium status from subscription service (single source of truth)
  const userIsPremium = subscriptionService.isPremium();

  // Use extracted hooks
  const workflow = useWorkflowState();
  const matching = useTransactionMatching();
  const aiMode = useAIMode(budgetUser, userIsPremium);

  // Destructure for backward compatibility
  const {
    step,
    setStep,
    generatedPrompt,
    aiResponse,
    setAiResponse,
    copied,
    setCopied,
    validationErrors,
    setValidationErrors,
    error,
    setError,
    successMessage,
    setSuccessMessage,
  } = workflow;

  const {
    showMatchReview,
    aiMatches,
    setAiMatches,
    transactions,
    infoMessage,
  } = matching;

  const {
    useIntegratedAI,
    setUseIntegratedAI,
    effectiveUseIntegratedAI,
    isPremium,
  } = aiMode;

  // Use custom hooks
  // Convert boolean to AIType for the hook
  const aiTypeForHook = effectiveUseIntegratedAI ? 'Integrated' : 'CopyPrompt';
  const fileHandling = useFileHandling(aiTypeForHook, userIsPremium);
  const aiHandlers = useAITransactionHandlers({
    mode,
    userId: user?.uid || '',
    firestore: db,
    budgetTrackerService,
    setBudgetCreationSuccess,
  });

  // Subscribe to user and budgets
  useEffect(() => {
    const subscription = budgetTrackerService.user$.subscribe(
      (user: User | null) => {
        setBudgetUser(user);
        setIsLoadingUser(false);
      },
    );
    return () => subscription.unsubscribe();
  }, [budgetTrackerService]);

  useEffect(() => {
    const subscription = budgetTrackerService.budgets$.subscribe(
      (budgetList: Budget[] | null) => {
        setBudgets(budgetList || []);
      },
    );
    return () => subscription.unsubscribe();
  }, [budgetTrackerService]);

  // Check for duplicate names
  useEffect(() => {
    if (mode === 'budget' && touched.name && formData.name?.trim()) {
      const duplicate = budgets.some(
        (b) =>
          b.nm.toLowerCase() === formData.name.trim().toLowerCase() && !b.x,
      );
      setIsDuplicateName(duplicate);
    } else {
      setIsDuplicateName(false);
    }
  }, [formData.name, budgets, touched.name, mode]);

  const handleSkip = () => {
    // Clear validation state when going back
    setTouched({ name: false, cur: false });
    setError('');

    if (onCancel) {
      onCancel();
    } else if (!showHeader) {
      // In dialog mode without onCancel, just close
      // This shouldn't happen but handle it gracefully
      console.warn('Dialog mode but no onCancel provided');
    } else {
      // Standalone page mode - navigate
      history.push('/tracker/budgets/create');
    }
  };

  const handleAIModeToggle = aiMode.handleToggle;

  const handleGeneratePrompt = () => {
    // For planner mode, use specialized prompt generation
    if (mode === 'planner') {
      return handleGeneratePlannerPrompt();
    }

    setTouched({ name: true, cur: false });

    if (!fileHandling.transactionText.trim()) {
      fileHandling.setError('Please upload a bank transaction file');
      return;
    }

    if (mode === 'budget' && (!formData.name.trim() || isDuplicateName)) {
      return;
    }

    // Clear file errors if validation passed
    fileHandling.setError('');

    const fileSections = fileHandling.fileNames.map((fileName, index) => ({
      fileName,
      accountName:
        fileHandling.accountNames[fileName] || `Account ${index + 1}`,
      content: fileHandling.fileContents[fileName] || '',
    }));

    // Both budget and accounts mode use the same prompt generation
    // (accounts mode just doesn't show the budget name field in the UI)
    const prompt = PromptGenerationService.generateBudgetPrompt(
      fileHandling.transactionText,
      colorTheme,
      formData.name.trim(),
      formData.cur,
      fileSections,
    );

    workflow.goToPromptStep(prompt);
  };

  const handleGeneratePlannerPrompt = async () => {
    if (!fileHandling.transactionText.trim()) {
      fileHandling.setError('Please upload a bank transaction file (CSV, TSV, or TXT)');
      return;
    }

    // Clear file errors if validation passed
    fileHandling.setError('');

    // Parse transactions and filter duplicates BEFORE generating prompt
    const existingHashes = new Set<string>();

    // Collect existing transaction hashes from planner items
    if (plannerItems) {
      console.log('!!! [AITransactionAnalysis] Starting duplicate detection');
      for (const event of plannerItems) {
        if (event.item?.txHsh && Array.isArray(event.item.txHsh)) {
          console.log(
            `!!! Item "${event.item.nm}" has ${event.item.txHsh.length} existing hashes:`,
            event.item.txHsh.map((h: { h: string }) => h.h),
          );
          for (const hashEntry of event.item.txHsh) {
            existingHashes.add(hashEntry.h);
          }
        }
      }
      console.log(
        `!!! Total existing hashes collected: ${existingHashes.size}`,
      );
    }

    // Build file sections with filtered transactions
    const accountSections = await Promise.all(
      fileHandling.fileNames.map(async (fileName, index) => {
        const accountId = fileHandling.accountNames[fileName];
        let accountName = `Account ${index + 1}`;

        // Get account name from budgetAccounts
        if (budgetAccounts && accountId) {
          const account = budgetAccounts.find((a: any) => a.id === accountId);
          if (account) {
            accountName = account.nm;
          }
        }

        // Parse transactions from this file
        const fileContent = fileHandling.fileContents[fileName] || '';
        const parseResult = await TransactionParser.parse(fileContent);

        // Filter out duplicates
        const allTransactions = parseResult.transactions || [];
        console.log(
          `!!! [AITransactionAnalysis] Parsed ${allTransactions.length} transactions from file`,
        );

        const duplicateTransactions: any[] = [];
        const uniqueTransactions = allTransactions.filter((tx: any) => {
          if (!tx.hash) {
            console.log('!!! Transaction without hash:', tx);
            return true;
          }
          if (existingHashes.has(tx.hash)) {
            console.log(
              `!!! DUPLICATE FOUND in prompt generation: ${tx.description} - hash: ${tx.hash}`,
            );
            duplicateTransactions.push(tx);
            return false;
          }
          return true;
        });

        // Log duplicate filtering
        if (duplicateTransactions.length > 0) {
          console.log(
            `!!! [AITransactionAnalysis] Filtered ${duplicateTransactions.length} duplicate(s) from prompt:`,
          );
          duplicateTransactions.forEach((tx) => {
            console.log(
              `!!!   - ${tx.date} "${tx.description}" ${tx.amount} hash: ${tx.hash}`,
            );
          });
        }
        console.log(
          `!!! [AITransactionAnalysis] Keeping ${uniqueTransactions.length} unique transactions for prompt`,
        );

        // Convert unique transactions back to CSV format for the prompt
        // Add header and then the filtered transactions
        const header = 'Date,Description,Amount,Hash';
        const transactionLines = uniqueTransactions
          .map(
            (tx: any) =>
              `${tx.date},"${tx.description}",${tx.amount},"${tx.hash}"`,
          )
          .join('\n');
        const filteredContent = transactionLines
          ? `${header}\n${transactionLines}`
          : header;

        console.log('!!! Filtered content for prompt:');
        console.log('!!!', filteredContent);

        // In planner mode, we show ALL scheduled items (not filtered by account)
        const allItems = plannerItems || [];
        const accountItems = allItems.slice(0, 100);

        return {
          fileName,
          accountId,
          accountName,
          content: filteredContent, // Use filtered content instead of raw content
          scheduledItems: accountItems,
        };
      }),
    );

    // Use the service to generate the prompt with budget currency
    const prompt = PromptGenerationService.generatePlannerMatchingPrompt(
      accountSections,
      budgetCurrency,
    );

    workflow.goToPromptStep(prompt);
  };

  // Get the current budget's currency for planner mode
  const currentBudget = existingBudgetId
    ? budgets.find((b) => b.id === existingBudgetId)
    : null;
  const budgetCurrency = currentBudget?.cur || 'USD';

  const plannerMode = usePlannerMode({
    fileNames: fileHandling.fileNames,
    fileContents: fileHandling.fileContents,
    accountNames: fileHandling.accountNames,
    transactionText: fileHandling.transactionText,
    budgetAccounts: budgetAccounts || [],
    plannerItems: plannerItems || [],
    isPremium: effectiveUseIntegratedAI,
    budgetCurrency: mode === 'planner' ? budgetCurrency : undefined,
    onLoadingChange,
    onSuccess: (result) => {
      // Handle successful matching
      console.log('Transaction analysis result:', result);

      // Check if the response contains an error (e.g., currency mismatch)
      if (result && typeof result === 'object' && 'error' in result) {
        // Currency mismatch or other AI-detected error
        const errorMessage =
          typeof (result as any).error === 'string'
            ? (result as any).error
            : 'An error occurred processing the transactions';
        plannerMode.setError({
          title: 'Transaction Processing Error',
          message: errorMessage,
          isRetryable: false,
          originalError: errorMessage,
        });
        return;
      }

      // Check if the response contains a message (e.g., all duplicates)
      if (
        result &&
        typeof result === 'object' &&
        'message' in result &&
        !(result as any).matches?.length
      ) {
        matching.showInfo(
          'No New Transactions',
          (result as any).message,
          'info',
        );
        return;
      }

      // Extract matches and transactions from the result
      if (result && typeof result === 'object' && 'matches' in result) {
        const matchesArray = Array.isArray(result.matches)
          ? result.matches
          : [];
        const transactionsArray = Array.isArray(result.transactions)
          ? result.transactions
          : [];

        console.log(
          `Found ${matchesArray.length} matches for ${transactionsArray.length} transactions`,
        );
        console.log(
          '[AITransactionAnalysis] First transaction from backend:',
          transactionsArray[0],
        );
        console.log(
          '[AITransactionAnalysis] Transaction hashes:',
          transactionsArray.map((t) => ({
            desc: t.description?.substring(0, 30),
            hash: t.hash ? `${t.hash.substring(0, 8)}...` : 'NO HASH',
          })),
        );

        if (matchesArray.length > 0) {
          matching.openMatchReview(matchesArray, transactionsArray);
        } else {
          // Show info modal instead of error for no matches
          matching.showInfo(
            'No Matches Found',
            "No matching scheduled items were found for these transactions. This is normal if the transactions don't correspond to any of your scheduled budget items, or if they have already been resolved.",
            'info',
          );
        }
      } else {
        setError('Invalid response format from AI');
      }
    },
  });

  const handleIntegratedAI = async () => {
    if (mode === 'planner') {
      // Validate files before processing
      if (!fileHandling.transactionText.trim()) {
        fileHandling.setError('Please upload a bank transaction file');
        return;
      }

      // Clear errors and close modal
      fileHandling.setError('');
      if (onCancel) {
        onCancel();
      }

      // Use the planner mode handler for transaction matching
      // (it will handle loading state via onLoadingChange passed to the hook)
      await plannerMode.processTransactionMatching();
      return;
    }

    if (mode === 'accounts') {
      setError('Account import with integrated AI is coming soon.');
      return;
    }

    // Validate files
    if (!fileHandling.transactionText.trim()) {
      fileHandling.setError('Please upload a bank transaction file (CSV, TSV, or TXT)');
      return;
    }

    // Validate budget name
    setTouched({ name: true, cur: false });
    if (!formData.name.trim() || isDuplicateName) {
      return;
    }

    // All validation passed - clear errors, close modal, and trigger parent loading state
    fileHandling.setError('');
    setError('');
    if (onCancel) {
      onCancel();
    }
    if (onLoadingChange) {
      onLoadingChange(true, 'analyzing', 'Analyzing your transaction patterns...');
    }

    const fileSections = fileHandling.fileNames.map((fileName, index) => ({
      fileName,
      accountName:
        fileHandling.accountNames[fileName] || `Account ${index + 1}`,
      content: fileHandling.fileContents[fileName] || '',
    }));

    const prompt = PromptGenerationService.generateBudgetPrompt(
      fileHandling.transactionText,
      colorTheme,
      formData.name.trim(),
      formData.cur,
      fileSections,
    );

    const expectedAccountNames = fileHandling.fileNames.map(
      (fileName) =>
        fileHandling.accountNames[fileName] ||
        `Account ${fileHandling.fileNames.indexOf(fileName) + 1}`,
    );

    await aiHandlers.processAIBudgetCreation(
      prompt,
      fileHandling.transactionText,
      colorTheme,
      expectedAccountNames,
      formData.name.trim(),
      formData.cur,
      onLoadingChange,
    );
  };

  const handleProcessResponse = () => {
    setError('');
    setValidationErrors([]);
    aiHandlers.setValidationErrors([]); // Clear backend validation errors

    const expectedAccountNames = fileHandling.fileNames.map(
      (fileName) =>
        fileHandling.accountNames[fileName] ||
        `Account ${fileHandling.fileNames.indexOf(fileName) + 1}`,
    );

    const result = service.validateAIResponse(
      aiResponse,
      expectedAccountNames,
      formData.name.trim(),
      formData.cur,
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
      setTimeout(() => workflow.goToPasteStep(), 1500);
    } catch (err) {
      setError('Failed to copy to clipboard');
    }
  };

  const handleCopyErrors = async () => {
    // Merge frontend and backend validation errors for copying
    const allErrors = [...validationErrors, ...aiHandlers.validationErrors];
    const errorText =
      PromptGenerationService.generateErrorCorrectionPrompt(allErrors);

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
          <div
            style={{
              display: 'flex',
              justifyContent: 'center',
              alignItems: 'center',
              height: '100vh',
            }}
          >
            <IonSpinner />
          </div>
        </IonContent>
      </IonPage>
    );
  }

  // This check is now handled by the switch UI below
  // Free users with switch ON will see SubscriptionView in the main render

  const getTitle = () => {
    const titles = {
      budget: 'AI Budget Creation',
      accounts: 'AI Account Creation',
      planner: 'AI Transaction Matching',
    };
    return titles[mode];
  };

  const getSubTitle = () => {
    return useIntegratedAI
      ? 'Integrated AI (Premium) '
      : 'Bring Your Own AI (Free)';
  };

  return (
    <div className="ai-budget-creation-view">
      {showHeader && (
        <div className="page-header">
          <h1
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: 'var(--ion-color-primary)',
            }}
          >
            <Bot
              size={40}
              className="header-icon"
              style={{
                marginRight: '10px',
                position: 'relative',
                top: '2px',
                color: 'var(--ion-color-primary)',
              }}
            />
            {getTitle()}
          </h1>

          {/* AI Mode Toggle with label */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              marginTop: '0.5rem',
              gap: '0.75rem',
            }}
          >
            <span
              style={{
                fontStyle: 'italic',
                fontSize: '1rem',
                fontWeight: '400',
                color: 'var(--ion-color-medium)',
              }}
            >
              {getSubTitle()}
            </span>
            <IonToggle
              checked={useIntegratedAI}
              onIonChange={(e) => handleAIModeToggle(e.detail.checked)}
              color="primary"
            />
          </div>
        </div>
      )}

      <div className="content-wrapper">
        {/* Show AI Mode Toggle inline when in dialog mode (no header) */}
        {!showHeader && (
          <IonList style={{ padding: 0, margin: 0, marginBottom: '1rem' }}>
            <IonItem
              lines="none"
              style={{
                '--padding-start': '0',
                '--padding-end': '0',
              }}
            >
              <IonLabel>
                <h3>AI Mode</h3>
                <p>{getSubTitle()}</p>
              </IonLabel>
              <IonToggle
                slot="end"
                checked={useIntegratedAI}
                onIonChange={(e) => handleAIModeToggle(e.detail.checked)}
                color="primary"
              />
            </IonItem>
          </IonList>
        )}

        {/* Show SubscriptionView if free user has switch ON */}
        {useIntegratedAI && !isPremium ? (
          <SubscriptionView onClose={() => setUseIntegratedAI(false)} />
        ) : effectiveUseIntegratedAI || step === 'input' ? (
          <div>
            {/* <IonCard>
              <IonCardContent> */}
            <BudgetFormSection
              mode={mode}
              formData={formData}
              colorTheme={colorTheme}
              touched={touched}
              isDuplicateName={isDuplicateName}
              onFormChange={(field, value) => {
                setFormData((prev) => ({ ...prev, [field]: value }));
                if (field === 'name')
                  setTouched((prev) => ({ ...prev, name: true }));
              }}
              onColorThemeChange={setColorTheme}
              onFieldBlur={(field) =>
                setTouched((prev) => ({ ...prev, [field]: true }))
              }
            />
            <FileUploadArea
              fileNames={fileHandling.fileNames}
              fileSizes={fileHandling.fileSizes}
              accountNames={fileHandling.accountNames}
              budgetAccounts={budgetAccounts}
              mode={mode}
              useIntegratedAI={effectiveUseIntegratedAI}
              userIsPremium={userIsPremium}
              isDragging={fileHandling.isDragging}
              error={fileHandling.error}
              onFileSelect={(files, append) =>
                fileHandling.handleFileSelect(
                  files,
                  append,
                  mode,
                  budgetAccounts,
                )
              }
              onRemoveFile={fileHandling.handleRemoveFile}
              onAccountNameChange={(fileName, value) =>
                fileHandling.setAccountNames((prev) => ({
                  ...prev,
                  [fileName]: value,
                }))
              }
              onDragOver={fileHandling.handleDragOver}
              onDragLeave={fileHandling.handleDragLeave}
              onDrop={fileHandling.handleDrop}
            />
            <div className="action-buttons">
              {showHeader && (
                <IonButton fill="outline" onClick={handleSkip} color="primary">
                  <IonIcon icon={arrowBack} slot="start" />
                  Back
                </IonButton>
              )}
              <IonButton
                onClick={
                  effectiveUseIntegratedAI
                    ? handleIntegratedAI
                    : handleGeneratePrompt
                }
                disabled={
                  !fileHandling.transactionText.trim() ||
                  (mode === 'budget' &&
                    (!formData.name.trim() || isDuplicateName))
                }
                color="primary"
              >
                {effectiveUseIntegratedAI
                  ? mode === 'planner'
                    ? 'Match Transactions'
                    : mode === 'accounts'
                      ? 'Import Accounts'
                      : 'Create Budget'
                  : 'Generate AI Prompt'}
              </IonButton>
            </div>
            {/* </IonCardContent>
            </IonCard> */}
          </div>
        ) : step === 'prompt' ? (
          <PromptCopySection
            generatedPrompt={generatedPrompt}
            copied={copied}
            onBack={() => {
              setStep('input');
              setCopied(false);
            }}
            onCopy={handleCopyPrompt}
          />
        ) : (
          <PasteResponseSection
            aiResponse={aiResponse}
            validationErrors={[
              ...validationErrors,
              ...aiHandlers.validationErrors,
            ]}
            error={error || fileHandling.error || aiHandlers.error}
            copied={copied}
            mode={mode}
            onBack={() => {
              setStep('prompt');
              setAiResponse('');
              setError('');
              setValidationErrors([]);
              aiHandlers.setValidationErrors([]);
            }}
            onProcess={handleProcessResponse}
            onCopyErrors={handleCopyErrors}
            onResponseChange={setAiResponse}
          />
        )}
      </div>

      <AIErrorModal
        error={aiHandlers.aiError || plannerMode.error}
        onDismiss={() => {
          aiHandlers.setAiError(null);
          plannerMode.setError(null);
        }}
        onRetry={() => {
          aiHandlers.setAiError(null);
          plannerMode.setError(null);
          if (effectiveUseIntegratedAI) {
            handleIntegratedAI();
          } else {
            handleGeneratePrompt();
          }
        }}
        onUseManual={() => {
          aiHandlers.setAiError(null);
          plannerMode.setError(null);
          workflow.goBackToInput();
        }}
        isPremium={effectiveUseIntegratedAI}
        mode={mode}
      />

      <IonToast
        isOpen={!!error || !!aiHandlers.error}
        onDidDismiss={() => {
          setError('');
          aiHandlers.setError('');
        }}
        message={error || aiHandlers.error}
        duration={3000}
        color="danger"
      />
      <IonToast
        isOpen={!!successMessage || !!aiHandlers.successMessage}
        onDidDismiss={() => {
          setSuccessMessage('');
          aiHandlers.setSuccessMessage('');
        }}
        message={successMessage || aiHandlers.successMessage}
        duration={5000}
        color="success"
      />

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
          onConfirm={async (selectedMatches) => {
            // Call the parent's onConfirm if provided
            if (onConfirm) {
              // Convert matches to the resolution format expected by the planner
              const resolutions = selectedMatches.map((match) => ({
                itemId: match.itemId,
                eventPos: match.eventPos,
                transactionIndex: match.transactionIndex,
                confidence: match.confidence,
                matchReason: match.matchReason,
                transaction: match.transaction, // Include transaction data for tracking items
              }));

              try {
                // Wait for the resolution to complete
                await onConfirm(resolutions, transactions);

                // Don't close the modal - let MatchReviewModal handle its own state
                // The modal will stay open and update its remaining matches
                // Success toast is handled by useTransactionResolver

                // Update parent state to reflect remaining matches
                // Filter out the resolved matches from aiMatches
                const remainingMatches = aiMatches.filter(
                  (match) =>
                    !selectedMatches.some(
                      (selected) =>
                        selected.itemId === match.itemId &&
                        selected.eventPos === match.eventPos &&
                        selected.transactionIndex === match.transactionIndex,
                    ),
                );

                // Update state with remaining matches

                setAiMatches(remainingMatches);

                // ALWAYS keep dialog open after resolution - user can close it manually
                // The modal should stay open with the updated matches
              } catch (error) {
                console.error('Error resolving transactions:', error);
                // Keep modal open on error
                // Keep modal open on error and show error message
                const errorMessage =
                  error instanceof Error
                    ? error.message
                    : 'Failed to resolve transactions. Please try again.';
                setError(errorMessage);
                // Show error toast
                await presentToast({
                  message: errorMessage,
                  color: 'danger',
                  duration: 3000,
                });
              }
            }
          }}
          onCancel={() => {
            matching.closeMatchReview();
          }}
        />

        {/* Info Modal for no matches or duplicate messages */}
        <AIInfoModal
          isOpen={!!infoMessage}
          title={infoMessage?.title || ''}
          message={infoMessage?.message || ''}
          type={infoMessage?.type}
          onClose={() => {
            matching.clearInfo();
            if (onCancel) {
              onCancel();
            }
          }}
        />
      </ErrorBoundary>
    </div>
  );
};

// Wrap component with React.memo for better performance and to prevent unmounting
// Only re-render if specific important props change
export const AITransactionAnalysis = React.memo(
  AITransactionAnalysisComponent,
  (prevProps, nextProps) => {
    // Return true if props are equal (skip re-render)
    // Return false if props changed (re-render needed)

    // Always re-render if mode changes
    if (prevProps.mode !== nextProps.mode) return false;

    // Always re-render if budgetId changes
    if (prevProps.existingBudgetId !== nextProps.existingBudgetId) return false;

    // For planner mode, do a deeper comparison of plannerItems
    if (prevProps.mode === 'planner' && nextProps.mode === 'planner') {
      // Only re-render if the meaningful content changed
      const prevItemsSummary = JSON.stringify(
        prevProps.plannerItems?.map((item) => ({
          id: item.id,
          status: item.sts, // Track the status (S/P/R/D)
          txHshCount: item.item?.txHsh?.length || 0,
        })),
      );
      const nextItemsSummary = JSON.stringify(
        nextProps.plannerItems?.map((item) => ({
          id: item.id,
          status: item.sts, // Track the status (S/P/R/D)
          txHshCount: item.item?.txHsh?.length || 0,
        })),
      );

      if (prevItemsSummary !== nextItemsSummary) return false;
    }

    // For budget accounts, check if reference changed
    if (prevProps.budgetAccounts !== nextProps.budgetAccounts) return false;

    // Skip re-render for all other cases
    return true;
  },
);

// Internal component for the actual implementation
const AITransactionAnalysisInternal = AITransactionAnalysis;

// Export wrapped with ErrorBoundary
export { AITransactionAnalysisInternal };
export default function AITransactionAnalysisWithErrorBoundary(
  props: AITransactionAnalysisProps,
) {
  return (
    <ErrorBoundary>
      <AITransactionAnalysisInternal {...props} />
    </ErrorBoundary>
  );
}
