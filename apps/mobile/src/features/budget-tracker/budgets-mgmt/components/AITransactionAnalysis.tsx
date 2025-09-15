import React, { useState, useEffect, useRef } from 'react';
import {
  IonLoading,
  IonToast,
  IonButton,
  IonIcon,
  IonCard,
  IonCardContent,
  IonCardHeader,
  IonCardTitle,
  IonText,
  IonSelect,
  IonSelectOption,
  IonLabel,
  IonItem,
  IonInput,
  IonList,
  IonTextarea,
} from '@ionic/react';
import { useHistory } from 'react-router-dom';
import { Bot } from 'lucide-react';
import {
  arrowBack,
  clipboard,
  checkmarkCircle,
  colorPalette,
  copy,
} from 'ionicons/icons';
import type { ValidatedBackupData } from '@/services/BackupValidationSchema';
import {
  BackupRestoreService,
  type BackupData,
} from '@/services/BackupRestoreService';
import { useAuth } from '@/core/features/user-account/contexts/AuthContext';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { auth } from '@/core/config/firebase-config';
import {
  TransactionAnalysisService,
  COLOR_THEMES,
  type ColorTheme,
} from '../../services/TransactionAnalysisService';
import { getSupportedCurrencies } from '@/core/utils/IntlUtils';
import FormError from '@/core/components/FormError';
import type { User, Budget } from '@/features/budget-tracker/types';
import * as AILogger from '@/utils/aiDebugLogger';
import { SubscriptionView } from '@/core/features/subscription/components/SubscriptionView';
import './AIBudgetCreationView.scss';
import './TransactionImport.scss';

export type AIAnalysisMode = 'budget' | 'accounts';
export type AIType = 'CopyPrompt' | 'Integrated';

interface AITransactionAnalysisProps {
  mode?: AIAnalysisMode;
  aiType?: AIType;
  existingBudgetId?: string;
  onComplete?: () => void;
  onCancel?: () => void;
}

interface FormData {
  name: string;
  cur: string;
}

interface TouchedFields {
  name: boolean;
  cur: boolean;
}

export const AITransactionAnalysis: React.FC<AITransactionAnalysisProps> = ({
  mode = 'budget',
  aiType = 'CopyPrompt',
  existingBudgetId,
  onComplete,
  onCancel,
}) => {
  const history = useHistory();
  const { user } = useAuth();
  const { budgetTrackerService, firestore } = useApp();
  const [isCreating, setIsCreating] = useState(false);
  const [error, setError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');
  const [transactionText, setTransactionText] = useState('');
  const [colorTheme, setColorTheme] = useState<ColorTheme>('ocean');
  const [isDragging, setIsDragging] = useState(false);
  const [fileName, setFileName] = useState('');
  const [formData, setFormData] = useState<FormData>({ name: '', cur: 'USD' });
  const [touched, setTouched] = useState<TouchedFields>({
    name: false,
    cur: false,
  });
  const [budgets, setBudgets] = useState<Budget[]>([]);
  const [isDuplicateName, setIsDuplicateName] = useState(false);
  const [isProcessingAI, setIsProcessingAI] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [budgetUser, setBudgetUser] = useState<User | null>(null);

  // States for copy prompt workflow (non-premium)
  const [step, setStep] = useState<'input' | 'prompt' | 'paste'>('input');
  const [generatedPrompt, setGeneratedPrompt] = useState('');
  const [aiResponse, setAiResponse] = useState('');
  const [copied, setCopied] = useState(false);
  const [validationErrors, setValidationErrors] = useState<string[]>([]);

  const service = TransactionAnalysisService.getInstance();

  useEffect(() => {
    const subscription = budgetTrackerService.user$.subscribe(setBudgetUser);
    return () => subscription.unsubscribe();
  }, [budgetTrackerService]);

  // Subscribe to budgets
  useEffect(() => {
    const subscription = budgetTrackerService.budgets$.subscribe(
      (budgetList) => {
        setBudgets(budgetList || []);
      },
    );
    return () => subscription.unsubscribe();
  }, [budgetTrackerService]);

  // Check for duplicate name (only for budget mode)
  useEffect(() => {
    if (mode === 'budget' && touched.name && formData.name?.trim()) {
      const duplicate = budgets.some(
        (b) =>
          b.nm.toLowerCase() === formData.name.trim().toLowerCase() && !b.x, // Only check non-deleted budgets
      );
      setIsDuplicateName(duplicate);
    } else {
      setIsDuplicateName(false);
    }
  }, [formData.name, budgets, touched.name, mode]);

  const userIsPremium = budgetUser?.subscription?.status === 'premium';
  // Show integrated AI UI only if type is Integrated AND user is premium
  const isPremium = aiType === 'Integrated' && userIsPremium;
  console.log('!!! userIsPremium', userIsPremium, 'aiType', aiType, 'isPremium', isPremium);

  const handleSkip = () => {
    if (onCancel) {
      onCancel();
    } else {
      history.push('/tracker/budgets/create');
    }
  };

  const validateDelimitedFile = (content: string): boolean => {
    // Check if the file contains common delimiters and has a table-like structure
    const lines = content.split('\n').filter((line) => line.trim());

    if (lines.length < 2) {
      setError('File appears to be empty or has too few rows');
      return false;
    }

    // Check for common delimiters
    const delimiters = [',', '\t', '|', ';'];
    let detectedDelimiter = '';
    let maxColumns = 0;

    for (const delimiter of delimiters) {
      const firstLine = lines[0].split(delimiter);
      if (firstLine.length >= 2) {
        // Check if most lines have consistent column count
        const columnCounts = lines
          .slice(0, Math.min(10, lines.length))
          .map((line) => line.split(delimiter).length);
        const avgColumns =
          columnCounts.reduce((a, b) => a + b, 0) / columnCounts.length;

        if (avgColumns >= 2 && firstLine.length > maxColumns) {
          maxColumns = firstLine.length;
          detectedDelimiter = delimiter;
        }
      }
    }

    if (!detectedDelimiter) {
      setError(
        'File does not appear to be a valid delimited file (CSV, TSV, etc.). Please export from your bank in CSV format.',
      );
      return false;
    }

    // Check for date and amount patterns (basic validation)
    const hasDatePattern = lines.some((line) =>
      /\d{1,2}[/\-.]\d{1,2}[/\-.]\d{2,4}|\d{4}[/\-.]\d{1,2}[/\-.]\d{1,2}/.test(
        line,
      ),
    );

    const hasAmountPattern = lines.some((line) =>
      /[$\-+]?\d+\.?\d*|\d+\.?\d*[$\-+]/.test(line),
    );

    if (!hasDatePattern || !hasAmountPattern) {
      setError(
        'File does not appear to contain transaction data (missing dates or amounts). Please ensure you exported transaction history from your bank.',
      );
      return false;
    }

    return true;
  };

  const handleFileSelect = (file: File) => {
    if (!file) return;

    // Clear any previous errors
    setError('');
    setTransactionText('');

    // Check file extension
    const validExtensions = ['.csv', '.tsv', '.txt'];
    const fileName = file.name.toLowerCase();
    const hasValidExtension = validExtensions.some((ext) =>
      fileName.endsWith(ext),
    );

    if (!hasValidExtension && !file.type.includes('text')) {
      setError('Please upload a CSV, TSV, or TXT file exported from your bank');
      setFileName('');
      return;
    }

    // Check file size (100KB limit)
    const maxSize = 100 * 1024; // 100KB in bytes
    if (file.size > maxSize) {
      const sizeInKB = Math.round(file.size / 1024);
      setError(
        `File is too large (${sizeInKB}KB). Please limit to 100KB or about 3 months of transactions.`,
      );
      setFileName('');
      return;
    }

    setFileName(file.name);
    setError('');

    // Read the file content
    const reader = new FileReader();
    reader.onload = (e) => {
      const content = e.target?.result as string;
      if (content) {
        // Validate that it's a delimited file with transaction data
        if (validateDelimitedFile(content)) {
          setTransactionText(content);
        }
      }
    };
    reader.onerror = () => {
      setError('Failed to read the file. Please try again.');
    };
    reader.readAsText(file);
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      handleFileSelect(file);
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);

    const file = e.dataTransfer.files[0];
    if (file) {
      handleFileSelect(file);
    }
  };

  const handleChooseFile = () => {
    // Reset file input to allow selecting the same file again
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
    fileInputRef.current?.click();
  };

  const generateUniqueBudgetName = async (
    baseName: string,
  ): Promise<string> => {
    try {
      const existingBudgets = await budgetTrackerService.getBudgets();
      const activeBudgets = existingBudgets.filter((b) => !b.x);

      // Check if the base name already exists
      const nameExists = activeBudgets.some((b) => b.nm === baseName);
      if (!nameExists) {
        return baseName;
      }

      // Find the next available number
      let counter = 2;
      while (activeBudgets.some((b) => b.nm === `${baseName} ${counter}`)) {
        counter++;
      }

      return `${baseName} ${counter}`;
    } catch (error) {
      console.error('Error checking existing budgets:', error);
      return baseName; // Fallback to original name if there's an error
    }
  };

  const restoreBudgetFromBackup = async (backup: ValidatedBackupData) => {
    if (!user?.uid) {
      setError('User not authenticated');
      return;
    }

    setIsCreating(true);

    try {
      // Generate a unique budget name
      const uniqueBudgetName = await generateUniqueBudgetName(backup.budget.nm);

      // Create a BackupRestoreService instance
      const backupService = new BackupRestoreService(firestore, user.uid);

      // Convert ValidatedBackupData to the format expected by executeRestore
      // The service expects the data to be already validated, so we just pass it through
      // Add the ai field to indicate this budget was AI-generated
      // Add int field for premium integrated AI
      const backupData: BackupData = {
        version: backup.version,
        backupDate: new Date().toISOString(),
        backupType: 'complete' as const,
        budget: {
          ...backup.budget,
          ai: true, // Mark as AI-generated
          int: isPremium, // Mark as integrated AI if premium
        },
        accounts: backup.accounts,
        categories: backup.categories,
        items: backup.items,
      };

      // Use the BackupRestoreService to restore the budget
      // This properly handles all conversions, including keeping amounts in minor units
      const result = await backupService.executeRestore(backupData, {
        targetType: 'new',
        newBudgetName: uniqueBudgetName,
        scheduleStartDate: new Date(), // Use today as the start date for schedules
      });

      if (!result.success) {
        throw new Error(
          result.errors?.join(', ') || 'Failed to restore budget',
        );
      }

      // Select the newly created budget
      await budgetTrackerService.selectBudget(result.budgetId);

      // Show success message
      setSuccessMessage(
        `Budget "${uniqueBudgetName}" has been created successfully with ${result.itemCount} items. ` +
          `Please review your budget for accuracy and make any necessary adjustments. ` +
          `You can edit item names, amounts, schedules, or remove items that don't apply to you.`,
      );

      // Navigate after a delay to let user see the message
      setTimeout(() => {
        if (onComplete) {
          onComplete();
        } else {
          history.push(`/tracker/budget/${result.budgetId}/items`);
        }
      }, 3000);
    } catch (err) {
      console.error('Error creating budget:', err);
      setError(
        err instanceof Error
          ? err.message
          : 'Failed to create budget. Please try again.',
      );
    } finally {
      setIsCreating(false);
    }
  };

  const handleGeneratePrompt = () => {
    setTouched({ name: true, cur: false });

    if (!transactionText.trim()) {
      setError('Please upload a CSV file first');
      return;
    }

    const isFormValid = !!formData.name.trim() && !isDuplicateName;

    if (!isFormValid) {
      return;
    }

    const prompt = service.generateAnalysisPrompt(
      transactionText,
      colorTheme,
      formData.name.trim(),
      formData.cur,
    );
    setGeneratedPrompt(prompt);
    setError(''); // Clear any previous errors
    setStep('prompt');
  };

  const handleCopyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(generatedPrompt);
      setCopied(true);
      setTimeout(() => setCopied(false), 3000);
      setTimeout(() => setStep('paste'), 1500);
    } catch (err) {
      setError('Failed to copy to clipboard. Please select and copy manually.');
    }
  };

  const handleProcessResponse = () => {
    // Clear previous errors
    setError('');
    setValidationErrors([]);

    const result = service.validateAIResponse(aiResponse);

    if (!result.data) {
      if (result.errors && result.errors.length > 0) {
        setValidationErrors(result.errors);
      } else {
        setError(
          "The AI response doesn't appear to be in the correct format. Please make sure it's a valid JSON object.",
        );
      }
      return;
    }

    if (!result.data.items || result.data.items.length === 0) {
      setError(
        'No budget items were found. Please check that the AI generated items for your budget.',
      );
      return;
    }

    handleTransactionsAnalyzed(result.data);
  };

  const handleCopyErrors = async () => {
    const errorText = `The budget JSON you generated has some validation errors. Please fix these issues and generate a corrected version:

VALIDATION ERRORS:
${validationErrors.map((err, index) => `${index + 1}. ${err}`).join('\n')}

REMINDERS:
- ALL amounts must be integers in cents (multiply dollar amounts by 100)
- ALL items MUST have a schedule object with at least an "amt" field
- For one-time payments: set rep=false and include "on" date field
- For recurring payments: set rep=true with appropriate schedule fields
- Dates should be in ISO format (YYYY-MM-DD)
- The start date for recurring items will be auto-corrected if needed

Please generate the complete corrected JSON object that validates against the schema.`;

    try {
      await navigator.clipboard.writeText(errorText);
      setCopied(true);
      setTimeout(() => setCopied(false), 3000);
    } catch (err) {
      setError('Failed to copy errors to clipboard.');
    }
  };

  const handleTransactionsAnalyzed = async (backup: ValidatedBackupData) => {
    if (mode === 'budget') {
      await restoreBudgetFromBackup(backup);
    } else {
      // Future: Handle account import for existing budget
      // await importAccountsToExistingBudget(backup, existingBudgetId);
    }
  };

  const handleCreateBudget = async () => {
    if (!transactionText.trim()) {
      setError('Please upload a CSV file first');
      return;
    }

    setTouched({ name: true, cur: false });

    const isFormValid = !!formData.name.trim() && !isDuplicateName;

    if (!isFormValid) {
      return;
    }

    setIsProcessingAI(true);
    setError('');
    let totalCost = 0;

    try {
      // Generate the analysis prompt
      const prompt = service.generateAnalysisPrompt(
        transactionText,
        colorTheme,
        formData.name.trim(),
        formData.cur,
      );

      // Get auth token
      const currentUser = auth.currentUser;
      if (!currentUser) {
        throw new Error('User not authenticated');
      }
      const token = await currentUser.getIdToken();

      // Log the request being sent to Gemini
      AILogger.logAIRequest({
        iconTheme: colorTheme,
        csvLines: transactionText.split('\n').length,
        csvPreview: transactionText.split('\n').slice(0, 10).join('\n'),
        prompt,
      });

      // Send to backend AI endpoint
      const requestBody = {
        prompt,
        csvContent: transactionText,
        iconTheme: colorTheme,
      };

      const response = await fetch(
        `${import.meta.env.VITE_BACKEND_URL}/api/ai/create-budget`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(requestBody),
        },
      );

      if (!response.ok) {
        const errorData = await response.json();
        AILogger.logError('ERROR FROM BACKEND', errorData);
        throw new Error(errorData.error || 'Failed to process with AI');
      }

      const result = await response.json();

      // Log the complete response from Gemini
      const { cost: responseCost } = AILogger.logAIResponse({
        model: result.model,
        tokens: result.tokens,
        response: result.aiResponse,
        isRefinement: false,
      });
      totalCost += responseCost;

      // Validate AI response
      const validationResult = service.validateAIResponse(
        JSON.stringify(result.aiResponse),
      );

      if (!validationResult.data) {
        AILogger.logValidationFailure(
          validationResult.errors || ['Invalid budget structure'],
        );

        // If validation fails, retry with the AI
        const retryResponse = await fetch(
          `${import.meta.env.VITE_BACKEND_URL}/api/ai/refine-budget`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              originalResponse: result.aiResponse,
              errors: validationResult.errors || ['Invalid budget structure'],
            }),
          },
        );

        if (!retryResponse.ok) {
          throw new Error('Failed to refine budget');
        }

        const refinedResult = await retryResponse.json();

        // Log the refined response from Gemini
        const { cost: refinementCost } = AILogger.logAIResponse({
          model: refinedResult.model,
          tokens: refinedResult.tokens,
          response: refinedResult.aiResponse,
          isRefinement: true,
        });
        totalCost += refinementCost;

        const refinedValidation = service.validateAIResponse(
          JSON.stringify(refinedResult.aiResponse),
        );

        if (!refinedValidation.data) {
          AILogger.logError(
            'REFINEMENT VALIDATION FAILED',
            refinedValidation.errors,
          );
          throw new Error('AI could not generate a valid budget structure');
        }

        AILogger.logValidationSuccess(false);
        validationResult.data = refinedValidation.data;
      } else {
        AILogger.logValidationSuccess(true);
      }

      // Restore the budget from the AI-generated data
      AILogger.logBudgetCreation({
        name: validationResult.data.budget.nm,
        accounts: validationResult.data.accounts.length,
        categories: validationResult.data.categories.length,
        items: validationResult.data.items.length,
        isComplete: false,
      });

      await restoreBudgetFromBackup(validationResult.data);

      AILogger.logBudgetCreation({
        name: validationResult.data.budget.nm,
        accounts: validationResult.data.accounts.length,
        categories: validationResult.data.categories.length,
        items: validationResult.data.items.length,
        totalCost,
        isComplete: true,
      });
    } catch (err) {
      console.error('Error processing with AI:', err);
      setError(
        err instanceof Error
          ? err.message
          : 'An error occurred while processing',
      );
      setIsProcessingAI(false);
    }
  };

  const getTitle = () => {
    console.log('!!! getTitle - isPremium', isPremium);
    if (mode === 'accounts') {
      return isPremium
        ? 'Import Accounts with AI'
        : 'AI-Assisted Account Import';
    }
    return isPremium ? 'Premium AI Assistant' : 'AI-Assisted Budget Creation';
  };

  const getDescription = () => {
    if (mode === 'accounts') {
      return isPremium
        ? 'Analyze transactions to import new accounts'
        : 'Use your own AI tool to import accounts';
    }
    return isPremium
      ? 'Chat with our integrated AI for personalized budgets'
      : 'Use your own AI tool to analyze transactions';
  };

  // If Integrated mode requested but user is not premium, show subscription view
  if (aiType === 'Integrated' && !userIsPremium) {
    return (
      <SubscriptionView
        onClose={() => {
          if (onCancel) {
            onCancel();
          } else {
            history.push('/tracker/budgets');
          }
        }}
      />
    );
  }

  return (
    <div className="ai-budget-creation-view">
      <div className="page-header">
        <Bot
          size={48}
          className="header-icon"
          style={{
            color: isPremium
              ? 'var(--ion-color-success)'
              : 'var(--ion-color-primary)',
          }}
        />
        <h1
          style={{ color: isPremium ? 'var(--ion-color-success)' : 'var(--ion-color-primary)' }}
        >
          {getTitle()}
        </h1>
        <p>{getDescription()}</p>
      </div>

      <div className="ion-padding">
        {isPremium || step === 'input' ? (
          <div className="transaction-import input-step">
            <IonCard>
              <IonCardHeader>
                <IonCardTitle
                  style={{
                    color: isPremium ? 'var(--ion-color-success)' : 'var(--ion-color-primary)',
                  }}
                >
                  Import Bank Transactions
                </IonCardTitle>
              </IonCardHeader>
              <IonCardContent>
                <div className="left-column">
                  <IonText className="intro-text">
                    <p>
                      Upload your bank transactions CSV file to automatically
                      {mode === 'accounts'
                        ? ' import new accounts into your existing budget'
                        : ' create a forward-looking budget'}{' '}
                      with AI assistance.
                    </p>
                    <p className="tip">
                      <strong>💡 Tip:</strong> Export 2-3 months of transactions
                      from your bank for better accuracy. The AI will detect
                      recurring patterns and ignore one-time purchases.
                    </p>
                  </IonText>
                  <div className="source-list">
                    <IonText>
                      <p>How to export your transactions:</p>
                      <ul>
                        <li>Log into your online banking</li>
                        <li>Navigate to your transaction history</li>
                        <li>Select 2-3 months of data</li>
                        <li>
                          Click "Export" or "Download" and choose CSV format
                        </li>
                      </ul>
                      <p className="note">
                        <strong>Privacy:</strong> Your file is processed locally
                        in your browser. No transaction data is sent to our
                        servers.
                      </p>
                    </IonText>
                  </div>
                </div>

                <div className="right-column">
                  <IonList style={{ padding: 0, margin: 0 }}>
                    {mode === 'budget' && (
                      <>
                        <IonItem
                          lines="none"
                          style={{
                            '--padding-start': '0',
                            '--padding-end': '0',
                          }}
                        >
                          <IonLabel position="stacked" color="medium">
                            Budget Name <IonText color="danger">*</IonText>
                          </IonLabel>
                          <IonInput
                            className="no-underline"
                            value={formData.name}
                            onIonInput={(e) => {
                              setFormData((prev) => ({
                                ...prev,
                                name: e.detail.value?.slice(0, 50) ?? '',
                              }));
                              setTouched((prev) => ({ ...prev, name: true }));
                            }}
                            onIonBlur={() =>
                              setTouched((prev) => ({
                                ...prev,
                                name: true,
                              }))
                            }
                            maxlength={50}
                            placeholder="Enter budget name"
                            required
                            autocorrect="off"
                            autocapitalize="off"
                          />

                          <FormError
                            message={
                              !formData.name.trim()
                                ? 'Required'
                                : isDuplicateName
                                  ? `A budget named "${formData.name.trim()}" already exists`
                                  : ''
                            }
                            show={
                              touched.name &&
                              (!formData.name.trim() || isDuplicateName)
                            }
                          />
                        </IonItem>

                        <IonItem
                          lines="none"
                          style={{
                            '--padding-start': '0',
                            '--padding-end': '0',
                          }}
                        >
                          <IonLabel position="stacked" color="medium">
                            Currency
                          </IonLabel>
                          <IonSelect
                            interface="popover"
                            value={formData.cur}
                            onIonChange={(e) =>
                              setFormData((prev) => ({
                                ...prev,
                                cur: e.detail.value ?? 'USD',
                              }))
                            }
                            placeholder="Select currency"
                          >
                            {getSupportedCurrencies().map(({ code, label }) => (
                              <IonSelectOption key={code} value={code}>
                                {label} ({code})
                              </IonSelectOption>
                            ))}
                          </IonSelect>
                        </IonItem>
                      </>
                    )}

                    <IonItem
                      lines="none"
                      style={{
                        '--padding-start': '0',
                        '--padding-end': '0',
                      }}
                    >
                      <IonLabel position="stacked" color="medium">
                        Color Theme
                      </IonLabel>
                      <div style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '16px',
                        width: '100%'
                      }}>
                        <IonSelect
                          interface="popover"
                          value={colorTheme}
                          onIonChange={(e) =>
                            setColorTheme(e.detail.value as ColorTheme)
                          }
                          placeholder="Select Color Theme"
                          style={{ minWidth: '150px', maxWidth: '200px' }}
                        >
                          {Object.entries(COLOR_THEMES).map(([key, theme]) => (
                            <IonSelectOption key={key} value={key}>
                              {theme.name}
                            </IonSelectOption>
                          ))}
                        </IonSelect>
                        <IonText
                          color="medium"
                          style={{
                            fontSize: '0.85em',
                            display: 'flex',
                            alignItems: 'center',
                            flex: 1
                          }}
                        >
                          <IonIcon
                            icon={colorPalette}
                            style={{
                              marginRight: '4px',
                              flexShrink: 0
                            }}
                          />
                          <span>{COLOR_THEMES[colorTheme].description}</span>
                        </IonText>
                      </div>
                    </IonItem>
                  </IonList>

                  {/* File Upload Area */}
                  <div
                    className={`file-upload-area ${isDragging ? 'dragging' : ''} ${fileName ? 'has-file' : ''}`}
                    onDragOver={handleDragOver}
                    onDragLeave={handleDragLeave}
                    onDrop={handleDrop}
                    onClick={handleChooseFile}
                    style={{
                      border: `2px dashed ${isDragging ? 'var(--ion-color-primary)' : 'var(--ion-color-medium)'}`,
                      borderRadius: '12px',
                      padding: '40px 20px',
                      textAlign: 'center',
                      cursor: 'pointer',
                      background: isDragging
                        ? 'var(--ion-color-primary-tint)'
                        : 'var(--ion-color-light)',
                      transition: 'all 0.3s ease',
                      minHeight: '200px',
                      display: 'flex',
                      flexDirection: 'column',
                      justifyContent: 'center',
                      alignItems: 'center',
                      marginTop: '16px',
                    }}
                  >
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values,text/plain"
                      onChange={handleFileInputChange}
                      style={{ display: 'none' }}
                    />

                    {fileName ? (
                      <>
                        <IonIcon
                          icon={checkmarkCircle}
                          style={{
                            fontSize: '48px',
                            color: 'var(--ion-color-success)',
                            marginBottom: '16px',
                          }}
                        />
                        <IonText>
                          <h3 style={{ margin: '0 0 8px 0' }}>File Loaded</h3>
                          <p
                            style={{
                              margin: 0,
                              color: 'var(--ion-color-medium)',
                            }}
                          >
                            {fileName}
                          </p>
                        </IonText>
                        <IonButton
                          size="small"
                          fill="clear"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleChooseFile();
                          }}
                          style={{ marginTop: '16px' }}
                        >
                          Choose Different File
                        </IonButton>
                      </>
                    ) : (
                      <>
                        <IonIcon
                          icon={clipboard}
                          style={{
                            fontSize: '48px',
                            color: 'var(--ion-color-medium)',
                            marginBottom: '16px',
                          }}
                        />
                        <IonText>
                          <h3 style={{ margin: '0 0 8px 0' }}>
                            Drop CSV file here
                          </h3>
                          <p
                            style={{
                              margin: 0,
                              color: 'var(--ion-color-medium)',
                            }}
                          >
                            or click to browse
                          </p>
                        </IonText>
                        <IonText
                          color="medium"
                          style={{ marginTop: '16px', fontSize: '0.9em' }}
                        >
                          <p style={{ margin: 0 }}>
                            Accepts: CSV, TSV, or TXT files (max 100KB)
                          </p>
                          <p
                            style={{ margin: '4px 0 0 0', fontSize: '0.85em' }}
                          >
                            About 3 months of transactions
                          </p>
                        </IonText>
                      </>
                    )}
                  </div>
                </div>

                {/* Show error inline */}
                {error && step === 'input' && (
                  <div className="error-feedback">
                    <IonText color="warning">
                      <p>{error}</p>
                    </IonText>
                  </div>
                )}

                <div className="action-buttons">
                  <IonButton
                    fill="outline"
                    onClick={handleSkip}
                    color={isPremium ? 'success' : 'primary'}
                  >
                    <IonIcon icon={arrowBack} slot="start" />
                    Back
                  </IonButton>
                  <IonButton
                    onClick={
                      isPremium ? handleCreateBudget : handleGeneratePrompt
                    }
                    disabled={
                      !transactionText.trim() ||
                      (mode === 'budget' &&
                        (!formData.name.trim() || isDuplicateName))
                    }
                    color={isPremium ? 'success' : 'primary'}
                  >
                    {isPremium
                      ? mode === 'accounts'
                        ? 'Import Accounts'
                        : 'Create Budget'
                      : 'Generate AI Prompt'}
                  </IonButton>
                </div>
              </IonCardContent>
            </IonCard>
          </div>
        ) : step === 'prompt' ? (
          <IonCard>
            <IonCardHeader>
              <IonCardTitle>Copy AI Prompt</IonCardTitle>
            </IonCardHeader>
            <IonCardContent>
              <IonText>
                <p>
                  Copy the prompt below and paste it into your AI assistant:
                </p>
                <div
                  className="ai-model-recommendations"
                  style={{
                    border: '2px solid var(--ion-color-primary)',
                    borderRadius: '8px',
                    padding: '12px',
                    margin: '12px 0',
                    background: 'transparent',
                  }}
                >
                  <p style={{ margin: '0 0 8px 0', fontWeight: 'bold' }}>
                    Recommended AI Models:
                  </p>
                  <ul style={{ margin: '0 0 0 20px', padding: 0 }}>
                    <li>
                      <strong>Gemini 2.5 Pro</strong>
                    </li>
                    <li>
                      <strong>Claude Opus 4.1</strong>
                    </li>
                  </ul>
                  <p
                    style={{
                      margin: '8px 0 0 0',
                      fontSize: '0.9em',
                      fontStyle: 'italic',
                    }}
                  >
                    In our testing, these models performed the best at analyzing
                    bank transactions and converting them into accurate budgets.
                  </p>
                </div>
              </IonText>

              <div
                className="ion-margin-vertical ion-padding"
                style={{
                  background: 'var(--ion-color-light)',
                  borderRadius: '8px',
                  position: 'relative',
                }}
              >
                <pre
                  style={{
                    whiteSpace: 'pre-wrap',
                    wordBreak: 'break-word',
                    fontSize: '0.9em',
                    maxHeight: '300px',
                    overflow: 'auto',
                  }}
                >
                  {generatedPrompt}
                </pre>
              </div>

              <div className="action-buttons">
                <IonButton
                  fill="outline"
                  onClick={() => {
                    setStep('input');
                    setCopied(false);
                  }}
                >
                  <IonIcon icon={arrowBack} slot="start" />
                  Back
                </IonButton>
                <IonButton
                  onClick={handleCopyPrompt}
                  color={copied ? 'success' : 'primary'}
                >
                  <IonIcon
                    icon={copied ? checkmarkCircle : copy}
                    slot="start"
                  />
                  {copied ? 'Copied!' : 'Copy Prompt'}
                </IonButton>
              </div>
            </IonCardContent>
          </IonCard>
        ) : step === 'paste' ? (
          <IonCard>
            <IonCardHeader>
              <IonCardTitle>Paste AI Response</IonCardTitle>
            </IonCardHeader>
            <IonCardContent>
              <IonText>
                <p>
                  Paste the complete budget JSON object from your AI assistant
                  below:
                </p>
              </IonText>

              <div
                className="ion-margin-vertical ion-padding"
                style={{
                  background: 'var(--ion-color-light)',
                  borderRadius: '8px',
                  position: 'relative',
                }}
              >
                <IonTextarea
                  shape="round"
                  className="transaction-textarea"
                  placeholder="Paste the AI response here (should be a complete budget JSON object that validates against the backup restore schema)"
                  value={aiResponse}
                  onIonInput={(e) => setAiResponse(e.detail.value || '')}
                  rows={10}
                  style={{
                    fontSize: '0.9em',
                    fontFamily: 'monospace',
                  }}
                />
              </div>

              {/* Show validation errors inline */}
              {validationErrors.length > 0 && (
                <div className="validation-feedback">
                  <IonText color="warning">
                    <h4>
                      Almost there! The AI response needs a few adjustments:
                    </h4>
                  </IonText>
                  <div className="error-list">
                    {validationErrors.slice(0, 5).map((err, index) => (
                      <IonText key={index} className="error-item">
                        <p>• {err}</p>
                      </IonText>
                    ))}
                    {validationErrors.length > 5 && (
                      <IonText color="medium">
                        <p>...and {validationErrors.length - 5} more issues</p>
                      </IonText>
                    )}
                  </div>
                  <IonText color="medium" className="help-text">
                    <p>
                      <strong>How to fix this:</strong>
                    </p>
                    <ol>
                      <li>Click "Copy All Errors" below</li>
                      <li>Go back to your AI chat</li>
                      <li>Paste the copied text as a new message</li>
                      <li>Copy the AI's corrected response</li>
                      <li>Paste it in the box above and try again</li>
                    </ol>
                  </IonText>
                  <IonButton
                    size="small"
                    fill="outline"
                    onClick={handleCopyErrors}
                    className="copy-errors-button"
                  >
                    <IonIcon
                      icon={copied ? checkmarkCircle : copy}
                      slot="start"
                    />
                    {copied
                      ? 'Copied! Now paste this to your AI'
                      : 'Copy All Errors'}
                  </IonButton>
                </div>
              )}

              {/* Show general error inline */}
              {error && !validationErrors.length && (
                <div className="error-feedback">
                  <IonText color="warning">
                    <p>{error}</p>
                  </IonText>
                </div>
              )}

              <div className="action-buttons">
                <IonButton
                  fill="outline"
                  onClick={() => {
                    setStep('prompt');
                    setAiResponse('');
                    setError('');
                    setValidationErrors([]);
                  }}
                  color="primary"
                >
                  <IonIcon icon={arrowBack} slot="start" />
                  Back
                </IonButton>
                <IonButton
                  onClick={handleProcessResponse}
                  disabled={!aiResponse.trim()}
                  color="primary"
                >
                  Create Budget
                </IonButton>
              </div>
            </IonCardContent>
          </IonCard>
        ) : null}
      </div>

      <IonLoading
        isOpen={isCreating || isProcessingAI}
        message={
          isProcessingAI
            ? 'Analyzing transactions with AI...'
            : mode === 'accounts'
              ? 'Importing accounts...'
              : 'Creating your budget...'
        }
      />

      <IonToast
        isOpen={!!error}
        onDidDismiss={() => setError('')}
        message={error}
        duration={3000}
        color="danger"
      />

      <IonToast
        isOpen={!!successMessage}
        onDidDismiss={() => setSuccessMessage('')}
        message={successMessage}
        duration={5000}
        color="success"
      />
    </div>
  );
};
