import React, { useState, useEffect } from 'react';
import {
  IonContent,
  IonToast,
  IonCard,
  IonCardContent,
  IonSpinner,
  useIonToast,
  IonToggle,
  IonList,
  IonItem,
  IonLabel,
  useIonAlert,
  IonAccordion,
  IonAccordionGroup,
  IonIcon,
} from '@ionic/react';
import { shieldCheckmarkOutline, warningOutline } from 'ionicons/icons';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import FieldLabel from '@/core/components/FieldLabel';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { subscriptionService } from '@/core/features/subscription/services/SubscriptionService';
import { useFormValidationHighlight } from '@/core/hooks/useFormValidationHighlight';
import {
  TransactionAnalysisService,
  type ColorTheme,
} from '../services/TransactionAnalysisService';
import {
  DateUtils,
  PromptGenerationService,
  extractJsonFromAIResponse,
  aiTransactionMatchingResponseSchema,
} from '@my-eb-app/shared';
import { SubscriptionView } from '@/core/features/subscription/components/SubscriptionView';
import type {
  User,
  Budget,
  ItemEvent,
} from '@my-eb-app/shared/types/budget-tracker';

// Extracted Components
import { FileUploadArea } from './FileUploadArea';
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

interface FileSection {
  accountName: string;
  content: string;
}

interface AITransactionAnalysisDialogProps {
  isOpen: boolean;
  onClose: () => void;
  mode?: AIAnalysisMode;
  existingBudgetId?: string;
  budgetAccounts?: any[];
  plannerItems?: ItemEvent[];
  initialUseIntegratedAI?: boolean;
  onConfirm?: (
    resolutions: any[],
    transactions?: any[],
  ) => Promise<{
    successCount: number;
    errorCount: number;
    errors: string[];
    transactionsAdded: number;
  } | void> | void;
  onCreateBudget?: (
    budgetName: string,
    currency: string,
    colorTheme: string,
    fileSections: FileSection[],
    scheduleStartDate: string,
  ) => Promise<void>;
  onLoadingChange?: (
    isLoading: boolean,
    stage?: LoadingStage,
    message?: string,
  ) => void;
}

interface FormData {
  name: string;
  cur: string;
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
  initialUseIntegratedAI,
  onConfirm,
  onCreateBudget,
  onLoadingChange,
}) => {
  const { budgetTrackerService, setBudgetCreationSuccess } = useApp();
  const [presentToast] = useIonToast();
  const [presentAlert] = useIonAlert();

  // Core state
  const [_budgetUser, setBudgetUser] = useState<User | null>(null);
  const [isLoadingUser, setIsLoadingUser] = useState(true);
  const [budgets, setBudgets] = useState<Budget[]>([]);
  const [formData, setFormData] = useState<FormData>({ name: '', cur: 'USD' });
  const [touched, setTouched] = useState({ name: false, cur: false });
  const [isDuplicateName, setIsDuplicateName] = useState(false);
  const [colorTheme, setColorTheme] = useState<ColorTheme>('ocean');
  const [scheduleStartDate, setScheduleStartDate] = useState(
    DateUtils.toDateAtNoon(new Date()).toISOString(),
  );
  const [initialMatchCount, setInitialMatchCount] = useState<number>(0);

  const service = TransactionAnalysisService.getInstance();

  // Check premium status from subscription service (single source of truth)
  const userIsPremium = subscriptionService.isPremium();

  // Use extracted hooks
  const workflow = useWorkflowState();
  const matching = useTransactionMatching();
  const aiMode = useAIMode(userIsPremium);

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
    useIntegratedAI: hookUseIntegratedAI,
    isPremium,
    handleToggle,
  } = aiMode;

  // Local state to override the hook value when initialUseIntegratedAI is provided
  const [localUseIntegratedAI, setLocalUseIntegratedAI] = React.useState<
    boolean | null
  >(null);

  // Use local override if provided, otherwise use hook value
  const useIntegratedAI = localUseIntegratedAI ?? hookUseIntegratedAI;
  const effectiveUseIntegratedAI = userIsPremium ? useIntegratedAI : false;

  // Initialize with initialUseIntegratedAI when dialog opens
  React.useEffect(() => {
    if (isOpen && initialUseIntegratedAI !== undefined) {
      setLocalUseIntegratedAI(initialUseIntegratedAI);
    } else if (!isOpen) {
      // Reset local override when dialog closes
      setLocalUseIntegratedAI(null);
      // Reset initial match count
      setInitialMatchCount(0);
      // Reset file handling state (uploaded files, account names, etc.)
      fileHandling.reset();
      // Reset workflow state (step, prompts, responses, errors)
      workflow.resetWorkflow();
    }
  }, [isOpen, initialUseIntegratedAI]);

  // Wrap handleToggle to update local state
  const handleToggleWrapper = async (checked: boolean) => {
    setLocalUseIntegratedAI(checked);
    await handleToggle(checked);
  };

  // Use custom hooks
  // Convert boolean to AIType for the hook
  const aiTypeForHook = effectiveUseIntegratedAI ? 'Integrated' : 'CopyPrompt';
  const fileHandling = useFileHandling(aiTypeForHook, userIsPremium);
  const aiHandlers = useAITransactionHandlers({
    mode,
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
        (b) => b.nm.toLowerCase() === formData.name.trim().toLowerCase(),
      );
      setIsDuplicateName(duplicate);
    } else {
      setIsDuplicateName(false);
    }
  }, [formData.name, budgets, touched.name, mode]);

  // Calculate form validity
  const allFilesHaveAccountNames = fileHandling.fileNames.every((fileName) => {
    const accountName = fileHandling.accountNames[fileName];
    return accountName && accountName.trim().length > 0;
  });

  const isSaveDisabled =
    (step === 'input' &&
      (!fileHandling.transactionText.trim() ||
        !allFilesHaveAccountNames ||
        (mode === 'budget' && (!formData.name.trim() || isDuplicateName)))) ||
    (step === 'paste' && (!aiResponse.trim() || validationErrors.length > 0));

  const isFormValid = !isSaveDisabled;

  // Use the form validation highlight hook (must be called at top level)
  const shouldHighlight = useFormValidationHighlight(isFormValid, isOpen);

  const handleAIModeToggle = handleToggleWrapper;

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
    // Free users get full prompt WITH expert context prepended (for copy/paste to their own AI)
    // The context provides domain knowledge about account models and categorization rules
    const prompt = PromptGenerationService.generateBudgetPromptWithContext(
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
      fileHandling.setError(
        'Please upload a bank transaction file (CSV, TSV, or TXT)',
      );
      return;
    }

    // Clear file errors if validation passed
    fileHandling.setError('');

    // Parse transactions and filter duplicates BEFORE generating prompt
    const existingHashes = new Set<string>();

    // Collect existing transaction hashes from planner items
    if (plannerItems) {
      // console.log('!!! [AITransactionAnalysis] Starting duplicate detection');
      for (const event of plannerItems) {
        if (event.item?.txHsh && Array.isArray(event.item.txHsh)) {
          // console.log(
          //   `!!! Item "${event.item.nm}" has ${event.item.txHsh.length} existing hashes:`,
          //   event.item.txHsh.map((h: { h: string }) => h.h),
          // );
          for (const hashEntry of event.item.txHsh) {
            existingHashes.add(hashEntry.h);
          }
        }
      }
      // console.log(
      //   `!!! Total existing hashes collected: ${existingHashes.size}`,
      // );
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

        // Use cached parsed transactions (already have original hashes)
        const allTransactions = fileHandling.parsedTransactionsByFile[fileName] || [];
        // console.log(
        //   `!!! [AITransactionAnalysis] Parsed ${allTransactions.length} transactions from file`,
        // );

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

        // console.log('!!! Filtered content for prompt:');
        // console.log('!!!', filteredContent);

        // In planner mode, we show ALL scheduled events (not filtered by account)
        const allItems = plannerItems || [];
        const accountItems = allItems.slice(0, 100);

        return {
          fileName,
          accountId,
          accountName,
          content: filteredContent, // Use filtered content instead of raw content
          scheduledItemEvents: accountItems,
        };
      }),
    );

    // Use the service to generate the prompt with JSON schema for BYOAI
    const prompt = PromptGenerationService.generatePlannerMatchingPromptWithContext(
      accountSections,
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
    parsedTransactionsByFile: fileHandling.parsedTransactionsByFile,
    budgetAccounts: budgetAccounts || [],
    plannerItems: plannerItems || [],
    isPremium: effectiveUseIntegratedAI,
    budgetId: mode === 'planner' ? existingBudgetId : undefined,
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
          setInitialMatchCount(matchesArray.length);
          matching.openMatchReview(matchesArray, transactionsArray);
        } else {
          // Check if all matches were skipped due to invalid hashes
          const skippedHashCount = (result as any).summary?.skippedHashes || 0;

          if (skippedHashCount > 0) {
            // All hashes were invalid - show specific error
            matching.showInfo(
              'Hash Verification Failed',
              `None of the ${skippedHashCount} hash value(s) in the AI response matched your uploaded transaction file. This typically happens when:\n\n• The AI modified or truncated the hash values\n• You're using an AI response from a different transaction file\n• The AI hallucinated hash values instead of copying them\n\nPlease regenerate the prompt with your current file and ask the AI to copy hash values exactly as shown.`,
              'warning',
            );
          } else {
            // No matches found for other reasons
            matching.showInfo(
              'No Matches Found',
              "No matching scheduled events were found for these transactions. This is normal if the transactions don't correspond to any of your scheduled budget items, or if they have already been resolved.",
              'info',
            );
          }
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

      // Clear errors but keep modal open so MatchReviewModal can display
      fileHandling.setError('');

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
      fileHandling.setError(
        'Please upload a bank transaction file (CSV, TSV, or TXT)',
      );
      return;
    }

    // Validate budget name
    setTouched({ name: true, cur: false });
    if (!formData.name.trim() || isDuplicateName) {
      return;
    }

    // All validation passed - clear errors and close modal
    fileHandling.setError('');
    setError('');

    if (onClose) {
      onClose();
    }

    // If onCreateBudget is provided (from parent BudgetsPage), use it
    // This ensures the creation logic persists even after dialog closes
    if (onCreateBudget) {
      const fileSections = fileHandling.fileNames.map((fileName) => ({
        accountName:
          fileHandling.accountNames[fileName] ||
          `Account ${fileHandling.fileNames.indexOf(fileName) + 1}`,
        content: fileHandling.fileContents[fileName] || '',
      }));

      await onCreateBudget(
        formData.name.trim(),
        formData.cur,
        colorTheme,
        fileSections,
        scheduleStartDate,
      );
    }
  };

  const handleAIResponseChange = (value: string) => {
    setAiResponse(value);

    // Clear previous errors
    setError('');
    setValidationErrors([]);
    aiHandlers.setValidationErrors([]);
    plannerMode.setError(null);

    if (!value.trim()) {
      return;
    }

    // For planner mode, validate against transaction matching schema
    if (mode === 'planner') {
      try {
        // Extract JSON from response (strip markdown/text)
        const cleanedJson = extractJsonFromAIResponse(value);
        const parsed = JSON.parse(cleanedJson);

        // Validate with schema (empty matches filtered by schema transform)
        const result = aiTransactionMatchingResponseSchema.safeParse(parsed);

        if (result.success) {
          // Valid - update textarea with cleaned JSON
          setAiResponse(JSON.stringify(result.data, null, 2));
          setValidationErrors([]);
        } else {
          // Invalid - format and display errors
          const errors = result.error.issues.map((issue) => {
            const path = issue.path.length > 0 ? `${issue.path.join('.')}: ` : '';
            return `${path}${issue.message}`;
          });
          setValidationErrors(errors);
        }
      } catch (e) {
        // JSON parse error
        setValidationErrors([
          e instanceof Error ? e.message : 'Invalid JSON format',
        ]);
      }
      return;
    }

    // For budget creation mode, validate JSON immediately against budget schema
    const expectedAccountNames = fileHandling.fileNames.map(
      (fileName) =>
        fileHandling.accountNames[fileName] ||
        `Account ${fileHandling.fileNames.indexOf(fileName) + 1}`,
    );

    const result = service.validateAIResponse(
      value,
      expectedAccountNames,
      formData.name.trim(),
      formData.cur,
    );

    if (result.data) {
      // Valid JSON found - update the textarea with cleaned JSON
      const cleanedJson = JSON.stringify(result.data, null, 2);
      setAiResponse(cleanedJson);
      // Clear any validation errors
      setValidationErrors([]);
    } else {
      // Invalid - show errors
      setValidationErrors(result.errors || ['Invalid format']);
    }
  };

  const handleProcessResponse = async () => {
    setError('');
    setValidationErrors([]);
    aiHandlers.setValidationErrors([]); // Clear backend validation errors
    plannerMode.setError(null); // Clear planner mode errors

    // For planner mode, use the planner-specific response handler
    // which validates against the transaction matching schema (not budget schema)
    if (mode === 'planner') {
      await plannerMode.processAIResponse(aiResponse);
      return;
    }

    // For budget creation mode, validate against the budget schema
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
    } catch {
      setError('Failed to copy to clipboard');
    }
  };

  const handleCopyErrors = async () => {
    // Merge all validation error sources (must match what's displayed in PasteResponseSection)
    // Use originalError for planner mode as it contains the detailed error message
    const allErrors = [
      ...validationErrors,
      ...aiHandlers.validationErrors,
      ...(plannerMode.error ? [plannerMode.error.originalError] : []),
    ];
    const errorText =
      PromptGenerationService.generateErrorCorrectionPrompt(allErrors);

    try {
      await navigator.clipboard.writeText(errorText);
      setCopied(true);
      setTimeout(() => setCopied(false), 3000);
    } catch {
      setError('Failed to copy errors to clipboard');
    }
  };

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

  if (isLoadingUser) {
    return (
      <StandardModalLayout
        isOpen={isOpen}
        onClose={onClose}
        title={getTitle()}
        breakpoints={[0, 1]}
        initialBreakpoint={1}
      >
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
      </StandardModalLayout>
    );
  }

  const itemStyle = {
    display: 'flex',
    flexDirection: 'column',
    '--padding-start': '0',
    '--padding-end': '0',
    // '--padding-top': '8px',
    '--padding-bottom': '8px',
  };

  const handleSave = () => {
    if (effectiveUseIntegratedAI) {
      handleIntegratedAI();
    } else {
      // In "Bring Your Own AI" mode, check which step we're on
      if (step === 'paste') {
        // On paste step, process the AI response
        handleProcessResponse();
      } else {
        // On input step, generate the prompt
        handleGeneratePrompt();
      }
    }
  };

  // Hide save button in "Bring Your Own AI" mode until the last step (paste)
  const hideSaveButton = !effectiveUseIntegratedAI && step !== 'paste';

  // Show next button in "Bring Your Own AI" mode for input and prompt steps
  const showNextButton = !effectiveUseIntegratedAI && step !== 'paste';

  const handleNext = () => {
    if (step === 'input') {
      handleGeneratePrompt();
    } else if (step === 'prompt') {
      workflow.goToPasteStep();
    }
  };

  // Show back button in "Bring Your Own AI" mode for prompt and paste steps
  const showBackButton = !effectiveUseIntegratedAI && step !== 'input';

  const handleBack = () => {
    if (step === 'paste') {
      setStep('prompt');
      setAiResponse('');
      setError('');
      setValidationErrors([]);
    } else if (step === 'prompt') {
      setStep('input');
      setCopied(false);
    }
  };

  const handleCanDismiss = async (): Promise<boolean> => {
    // If we're showing the match review modal and no transactions have been resolved yet
    if (
      showMatchReview &&
      initialMatchCount > 0 &&
      aiMatches.length === initialMatchCount
    ) {
      // Show confirmation dialog
      return new Promise((resolve) => {
        presentAlert({
          header: 'Discard Matches?',
          message:
            'You have not resolved any transactions yet. Are you sure you want to close without taking action?',
          buttons: [
            {
              text: 'Cancel',
              role: 'cancel',
              handler: () => resolve(false),
            },
            {
              text: 'Close Anyway',
              role: 'destructive',
              handler: () => resolve(true),
            },
          ],
        });
      });
    }
    // Allow dismiss in all other cases
    return true;
  };

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title={getTitle()}
      breakpoints={[0, 1]}
      initialBreakpoint={1}
      canDismiss={handleCanDismiss}
      onSave={handleSave}
      saveDisabled={isSaveDisabled}
      hideSave={hideSaveButton}
      onNext={showNextButton ? handleNext : undefined}
      nextDisabled={step === 'input' && isSaveDisabled}
      onBack={showBackButton ? handleBack : undefined}
      highlightNext={
        !effectiveUseIntegratedAI && step === 'input' && shouldHighlight
      }
      highlightSave={
        (effectiveUseIntegratedAI && step === 'input' && shouldHighlight) ||
        (step === 'paste' && shouldHighlight)
      }
    >
      <IonContent className="ai-dialog-content">
        <div className="ai-budget-creation-view">
          <div className="content-wrapper">
            {/* Description for planner mode */}
            {mode === 'planner' && (
              <IonAccordionGroup style={{ margin: '0 0 16px 0' }}>
                <IonAccordion value="help">
                  <IonItem slot="header" color="light">
                    <IonLabel style={{ fontSize: '0.9rem', fontWeight: '500' }}>
                      How does AI Transaction Matching work?
                    </IonLabel>
                  </IonItem>
                  <div slot="content">
                    <IonCard
                      style={{
                        margin: '0',
                        boxShadow: 'none',
                        border: 'none',
                        background: 'var(--ion-color-light)',
                      }}
                    >
                      <IonCardContent>
                        <div
                          style={{
                            fontSize: '0.875rem',
                            lineHeight: '1.6',
                            color: 'var(--ion-color-step-600)',
                          }}
                        >
                          <p style={{ margin: '0 0 12px 0' }}>
                            Upload your bank account statements to reconcile
                            transactions with scheduled events. AI will analyze
                            and suggest matches for you to review.
                          </p>
                          <p style={{ margin: '0 0 12px 0' }}>
                            <strong>Regular events:</strong> Confirming a match
                            resolves the event and moves it to history.
                          </p>
                          <p style={{ margin: '0 0 12px 0' }}>
                            <strong>Track actual spending:</strong> Transactions
                            are added to the event. The event resolves and moves
                            to history when the total reaches or exceeds the
                            budgeted amount.
                          </p>
                          <p
                            style={{
                              margin: 0,
                              fontSize: '0.8125rem',
                              fontStyle: 'italic',
                            }}
                          >
                            AI matching is optional—you can always resolve
                            events manually using the toolbar.
                          </p>
                        </div>
                      </IonCardContent>
                    </IonCard>
                  </div>
                </IonAccordion>
              </IonAccordionGroup>
            )}

            {/* Show AI Mode Toggle only on first step */}
            {step === 'input' && (
              <IonList>
                <IonItem style={itemStyle}>
                  <div style={{ paddingTop: '16px', paddingBottom: '16px' }}>
                    <FieldLabel label="AI Mode" stacked />
                    <div
                      style={{
                        marginTop: '8px',
                        display: 'flex',
                        gap: '16px',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                      }}
                    >
                      <span>{getSubTitle()}</span>
                      <IonToggle
                        checked={useIntegratedAI}
                        onIonChange={(e) => handleAIModeToggle(e.detail.checked)}
                        color="primary"
                      />
                    </div>
                    {useIntegratedAI ? (
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '6px',
                          marginTop: '8px',
                          color: 'var(--ion-color-success)',
                          fontSize: '0.85em',
                        }}
                      >
                        <IonIcon
                          icon={shieldCheckmarkOutline}
                          style={{ fontSize: '18px' }}
                        />
                        <span>Your data is never sold or used for AI training</span>
                      </div>
                    ) : (
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '6px',
                          marginTop: '8px',
                          color: 'var(--ion-color-warning-shade)',
                          fontSize: '0.85em',
                        }}
                      >
                        <IonIcon
                          icon={warningOutline}
                          style={{ fontSize: '18px' }}
                        />
                        <span>You are responsible for reviewing your AI provider's privacy policy</span>
                      </div>
                    )}
                  </div>
                </IonItem>
              </IonList>
            )}

            {/* Show SubscriptionView if free user has switch ON */}
            {useIntegratedAI && !isPremium ? (
              <SubscriptionView
                onClose={() => setLocalUseIntegratedAI(false)}
              />
            ) : effectiveUseIntegratedAI || step === 'input' ? (
              <div>
                <BudgetFormSection
                  mode={mode}
                  formData={formData}
                  colorTheme={colorTheme}
                  touched={touched}
                  isDuplicateName={isDuplicateName}
                  scheduleStartDate={scheduleStartDate}
                  onFormChange={(field, value) => {
                    setFormData((prev) => ({ ...prev, [field]: value }));
                    if (field === 'name')
                      setTouched((prev) => ({ ...prev, name: true }));
                  }}
                  onColorThemeChange={setColorTheme}
                  onFieldBlur={(field) =>
                    setTouched((prev) => ({ ...prev, [field]: true }))
                  }
                  onScheduleStartDateChange={setScheduleStartDate}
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
              </div>
            ) : step === 'prompt' ? (
              <PromptCopySection
                generatedPrompt={generatedPrompt}
                copied={copied}
                onCopy={handleCopyPrompt}
              />
            ) : (
              <PasteResponseSection
                aiResponse={aiResponse}
                validationErrors={[
                  ...validationErrors,
                  ...aiHandlers.validationErrors,
                  // Include planner mode errors - use originalError for detailed message
                  ...(plannerMode.error ? [plannerMode.error.originalError] : []),
                ]}
                error={error || fileHandling.error || aiHandlers.error}
                copied={copied}
                onCopyErrors={handleCopyErrors}
                onResponseChange={handleAIResponseChange}
              />
            )}
          </div>

          <IonToast
            isOpen={!!error || !!aiHandlers.error || !!plannerMode.error}
            onDidDismiss={() => {
              setError('');
              aiHandlers.setError('');
              plannerMode.setError(null);
            }}
            message={error || aiHandlers.error || plannerMode.error?.message}
            duration={5000}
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
                  // CRITICAL: Verify budget hasn't changed since dialog opened
                  const currentBudgetId =
                    budgetTrackerService.getCurrentBudgetId();
                  if (
                    existingBudgetId &&
                    currentBudgetId !== existingBudgetId
                  ) {
                    setError(
                      `Budget was switched from ${existingBudgetId.substring(0, 8)} to ${currentBudgetId?.substring(0, 8)}. Please close and reopen the planner.`,
                    );
                    await presentToast({
                      message:
                        'Budget was changed. Please reload the planner and try again.',
                      color: 'danger',
                      duration: 5000,
                    });
                    return;
                  }

                  // Convert matches to the resolution format expected by the planner
                  const resolutions = selectedMatches.map((match) => ({
                    itemId: match.itemId,
                    eventPos: match.eventPos,
                    transactionIndex: match.transactionIndex,
                    confidence: match.confidence,
                    matchReason: match.matchReason,
                    isTracking: match.isTracking, // Required for bulk resolution endpoint
                    transaction: match.transaction, // Include transaction data for tracking items
                  }));

                  try {
                    // Wait for the resolution to complete
                    const result = await onConfirm(resolutions, transactions);

                    // If result is provided, use it to determine which matches were resolved
                    // Only remove matches that were successfully resolved
                    let matchesToRemove: typeof selectedMatches;

                    if (result && result.errorCount > 0) {
                      // Some matches failed - keep all matches in the list for user to retry
                      // (Can't reliably determine which specific matches failed from error format)
                      console.log(
                        `[AITransactionAnalysisDialog] ${result.errorCount} matches failed to resolve`,
                      );
                      matchesToRemove = [];
                    } else if (result) {
                      // All matches succeeded - remove all selected matches
                      matchesToRemove = selectedMatches;
                    } else {
                      // No result returned (legacy behavior) - assume all succeeded
                      matchesToRemove = selectedMatches;
                    }

                    // Update parent state to reflect remaining matches
                    // Filter out only the successfully resolved matches
                    const remainingMatches = aiMatches.filter(
                      (match) =>
                        !matchesToRemove.some(
                          (selected) =>
                            selected.itemId === match.itemId &&
                            selected.eventPos === match.eventPos &&
                            selected.transactionIndex ===
                              match.transactionIndex,
                        ),
                    );

                    setAiMatches(remainingMatches);

                    // If no remaining matches, close the match review modal
                    // The user can reopen the AI dialog to import more transactions if needed
                    if (remainingMatches.length === 0) {
                      matching.closeMatchReview();
                      if (onClose) {
                        onClose();
                      }
                    }
                  } catch (error) {
                    console.error('Error resolving transactions:', error);
                    const errorMessage =
                      error instanceof Error
                        ? error.message
                        : 'Failed to resolve transactions. Please try again.';
                    setError(errorMessage);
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
                // Close the AI dialog when user cancels match review
                if (onClose) {
                  onClose();
                }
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
                if (onClose) {
                  onClose();
                }
              }}
            />
          </ErrorBoundary>
        </div>
      </IonContent>
    </StandardModalLayout>
  );
};

export default AITransactionAnalysisDialog;
