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
  IonModal,
  IonHeader,
  IonToolbar,
  IonTitle,
  IonButtons,
  IonContent,
  IonPage,
  IonSpinner,
} from '@ionic/react';
import { useHistory } from 'react-router-dom';
import { Bot } from 'lucide-react';
import {
  arrowBack,
  clipboard,
  checkmarkCircle,
  colorPalette,
  copy,
  cloudUploadOutline,
  addCircleOutline,
  closeCircleOutline,
  alertCircle,
  sparkles,
  ellipse,
  informationCircle,
  warningOutline,
  refreshCircleOutline,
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
  const { budgetTrackerService, firestore, setBudgetCreationSuccess } =
    useApp();
  const [isCreating, setIsCreating] = useState(false);
  const [loadingStage, setLoadingStage] = useState<
    'analyzing' | 'creating' | 'finalizing'
  >('analyzing');
  const [loadingMessage, setLoadingMessage] = useState('');
  const [aiError, setAiError] = useState<{
    title: string;
    message: string;
    isRetryable: boolean;
    originalError?: string;
  } | null>(null);
  const [error, setError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');
  const [budgetCreationResult, setBudgetCreationResult] = useState<{
    budgetName: string;
    itemCount: number;
    categoryCount: number;
    accountCount: number;
    budgetId: string;
  } | null>(null);
  const [transactionText, setTransactionText] = useState('');
  const [colorTheme, setColorTheme] = useState<ColorTheme>('ocean');
  const [isDragging, setIsDragging] = useState(false);
  const [fileNames, setFileNames] = useState<string[]>([]);
  const [accountNames, setAccountNames] = useState<{
    [fileName: string]: string;
  }>({});
  const [fileContents, setFileContents] = useState<{
    [fileName: string]: string;
  }>({});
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
  const [isLoadingUser, setIsLoadingUser] = useState(true);

  // States for copy prompt workflow (non-premium)
  const [step, setStep] = useState<'input' | 'prompt' | 'paste'>('input');
  const [generatedPrompt, setGeneratedPrompt] = useState('');
  const [aiResponse, setAiResponse] = useState('');
  const [copied, setCopied] = useState(false);
  const [validationErrors, setValidationErrors] = useState<string[]>([]);

  const service = TransactionAnalysisService.getInstance();

  useEffect(() => {
    const subscription = budgetTrackerService.user$.subscribe((user) => {
      setBudgetUser(user);
      setIsLoadingUser(false);
    });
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

    if (lines.length < 1) {
      setError('File appears to be empty');
      return false;
    }

    // Check for common delimiters
    const delimiters = [',', '\t', '|', ';'];
    let detectedDelimiter = '';
    let maxColumns = 0;

    for (const delimiter of delimiters) {
      const firstLine = lines[0].split(delimiter);
      if (firstLine.length >= 2) {
        // For single-line files, just check if it has multiple columns
        if (lines.length === 1) {
          maxColumns = firstLine.length;
          detectedDelimiter = delimiter;
          break;
        }

        // For multi-line files, check if most lines have consistent column count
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

  const handleFileSelect = async (
    files: FileList | File[],
    append: boolean = false,
  ) => {
    const fileArray = Array.from(files);

    if (fileArray.length === 0) return;

    // Check total file count (existing + new)
    const totalFiles = append
      ? fileNames.length + fileArray.length
      : fileArray.length;
    if (totalFiles > 3) {
      setError(
        `Cannot add ${fileArray.length} more file(s). Maximum 3 files allowed.`,
      );
      return;
    }

    // Clear any previous errors
    setError('');

    const validExtensions = ['.csv', '.tsv', '.txt'];
    // When using Integrated AI (premium users), we have tighter limits due to AI token constraints
    // Non-premium users or those using Assisted mode can use larger files since they process externally
    const usingIntegratedAI = aiType === 'Integrated' && userIsPremium;
    const maxSizePerFile = usingIntegratedAI ? 250 * 1024 : 1024 * 1024; // 250KB for integrated AI, 1MB for assisted
    const maxTotalSize = usingIntegratedAI ? 750 * 1024 : 3 * 1024 * 1024; // 750KB total for integrated AI, 3MB for assisted

    const validFiles: File[] = [];
    const fileContentArray: string[] = [];

    // Calculate current total size if appending
    let currentTotalSize = 0;
    if (append) {
      Object.values(fileContents).forEach((content) => {
        currentTotalSize += new Blob([content]).size;
      });
    }

    // Validate all files first
    let newFilesTotalSize = 0;
    for (const file of fileArray) {
      const fileName = file.name.toLowerCase();
      const hasValidExtension = validExtensions.some((ext) =>
        fileName.endsWith(ext),
      );

      if (!hasValidExtension && !file.type.includes('text')) {
        setError(`${file.name} is not a valid CSV, TSV, or TXT file`);
        return;
      }

      // Check individual file size
      if (file.size > maxSizePerFile) {
        const sizeInKB = Math.round(file.size / 1024);
        const maxKB = Math.round(maxSizePerFile / 1024);
        const message = usingIntegratedAI
          ? `${file.name} is too large (${sizeInKB}KB). Due to AI processing limits, each file must be under ${maxKB}KB. Try exporting a shorter date range from your bank.`
          : `${file.name} is too large (${sizeInKB}KB). Please limit each file to ${maxKB}KB.`;
        setError(message);
        return;
      }

      newFilesTotalSize += file.size;
    }

    // Check total size for integrated AI users
    if (
      usingIntegratedAI &&
      currentTotalSize + newFilesTotalSize > maxTotalSize
    ) {
      const totalKB = Math.round((currentTotalSize + newFilesTotalSize) / 1024);
      const maxKB = Math.round(maxTotalSize / 1024);
      setError(
        `Total file size would be ${totalKB}KB. Due to AI token limits, the combined size of all files must be under ${maxKB}KB. Try using shorter date ranges or fewer accounts.`,
      );
      return;
    }

    // Continue validation
    for (const file of fileArray) {
      // Check for duplicate file names
      if (append && fileNames.includes(file.name)) {
        setError(`${file.name} has already been uploaded`);
        return;
      }

      validFiles.push(file);
    }

    // Read all valid files
    try {
      for (const file of validFiles) {
        const content = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = (e) => resolve(e.target?.result as string);
          reader.onerror = reject;
          reader.readAsText(file);
        });

        if (content && validateDelimitedFile(content)) {
          fileContentArray.push(content);
        } else {
          setError(`${file.name} does not contain valid transaction data`);
          return;
        }
      }

      // Store file contents separately
      const newFileContentsMap: { [fileName: string]: string } = {};
      validFiles.forEach((file, index) => {
        newFileContentsMap[file.name] = fileContentArray[index];
      });

      // Combine with existing content if appending
      const newFileNamesList = validFiles.map((f) => f.name);
      const combinedFileNames = append
        ? [...fileNames, ...newFileNamesList]
        : newFileNamesList;
      const combinedFileContents = append
        ? { ...fileContents, ...newFileContentsMap }
        : newFileContentsMap;
      const combinedContent = Object.values(combinedFileContents).join('\n');

      // Update state
      setTransactionText(combinedContent);
      setFileNames(combinedFileNames);
      setFileContents(combinedFileContents);

      // Initialize or update account names
      const updatedAccountNames = append ? { ...accountNames } : {};
      const startIndex = append ? fileNames.length : 0;
      newFileNamesList.forEach((fileName, index) => {
        updatedAccountNames[fileName] = `Account ${startIndex + index + 1}`;
      });
      setAccountNames(updatedAccountNames);
      setError('');
    } catch (err) {
      setError('Failed to read one or more files. Please try again.');
    }
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (files && files.length > 0) {
      // If files already exist, append the new ones
      const shouldAppend = fileNames.length > 0;
      handleFileSelect(files, shouldAppend);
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

    const files = e.dataTransfer.files;
    if (files && files.length > 0) {
      // If files already exist, append the new ones
      const shouldAppend = fileNames.length > 0;
      handleFileSelect(files, shouldAppend);
    }
  };

  const handleChooseFile = () => {
    // Reset file input to allow selecting the same file again
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
    fileInputRef.current?.click();
  };

  const handleRemoveFile = (fileNameToRemove: string) => {
    // Remove the file from the list
    const updatedFileNames = fileNames.filter(
      (name) => name !== fileNameToRemove,
    );
    setFileNames(updatedFileNames);

    // Remove from account names
    const updatedAccountNames = { ...accountNames };
    delete updatedAccountNames[fileNameToRemove];
    setAccountNames(updatedAccountNames);

    // Remove from file contents
    const updatedFileContents = { ...fileContents };
    delete updatedFileContents[fileNameToRemove];
    setFileContents(updatedFileContents);

    // Update combined transaction text
    const combinedContent = Object.values(updatedFileContents).join('\n');
    setTransactionText(combinedContent);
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

    console.log(
      '[AI Budget] Starting budget restoration - showing loading modal',
    );
    setIsCreating(true);
    setLoadingStage('analyzing');
    setLoadingMessage('Preparing your financial data...');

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
      setLoadingStage('creating');
      setLoadingMessage('Building your personalized budget structure...');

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
      setLoadingStage('finalizing');
      setLoadingMessage('Organizing categories and setting up accounts...');
      await budgetTrackerService.selectBudget(result.budgetId);

      // Calculate category and account counts from the result
      const categoryCount = result.newCategories?.length || 0;
      const accountCount = result.newAccounts?.length || 0;

      // Navigate to budgets page with success data
      const successData = {
        budgetName: uniqueBudgetName,
        itemCount: result.itemCount || 0,
        categoryCount,
        accountCount,
        budgetId: result.budgetId,
      };

      // Store in AppContext to pass to budgets page
      setBudgetCreationSuccess(successData);

      // Navigate to budgets page
      history.push('/tracker/budgets');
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

    // Build file sections with account information
    const fileSections = fileNames.map((fileName, index) => ({
      fileName,
      accountName: accountNames[fileName] || `Account ${index + 1}`,
      content: fileContents[fileName] || '',
    }));

    const prompt = service.generateAnalysisPrompt(
      transactionText, // Keep for backward compatibility
      colorTheme,
      formData.name.trim(),
      formData.cur,
      fileSections,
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

    // Get expected account names from the uploaded files
    const expectedAccountNames = fileNames.map(
      (fileName) =>
        accountNames[fileName] || `Account ${fileNames.indexOf(fileName) + 1}`,
    );

    const result = service.validateAIResponse(
      aiResponse,
      expectedAccountNames,
      formData.name.trim(),
      formData.cur,
    );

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

    console.log('[AI Budget] Starting AI processing - showing loading modal');
    setIsProcessingAI(true);
    setError('');
    setLoadingStage('analyzing');
    setLoadingMessage('Analyzing your transaction patterns...');
    let totalCost = 0;

    try {
      // Build file sections with account information
      const fileSections = fileNames.map((fileName, index) => ({
        fileName,
        accountName: accountNames[fileName] || `Account ${index + 1}`,
        content: fileContents[fileName] || '',
      }));

      // Generate the analysis prompt
      const prompt = service.generateAnalysisPrompt(
        transactionText,
        colorTheme,
        formData.name.trim(),
        formData.cur,
        fileSections,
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
      setLoadingMessage('Processing with AI to identify recurring expenses...');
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

      // Get expected account names from the uploaded files
      const expectedAccountNames = fileNames.map(
        (fileName) =>
          accountNames[fileName] ||
          `Account ${fileNames.indexOf(fileName) + 1}`,
      );

      // Validate AI response with expected values
      const validationResult = service.validateAIResponse(
        JSON.stringify(result.aiResponse),
        expectedAccountNames,
        formData.name.trim(),
        formData.cur,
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
          expectedAccountNames,
          formData.name.trim(),
          formData.cur,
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

      // Don't set isProcessingAI to false here - keep the loading modal visible
      // The restoreBudgetFromBackup function will handle setting isCreating

      // Restore the budget from the AI-generated data
      setLoadingStage('finalizing');
      setLoadingMessage('Creating your budget from AI analysis...');
      AILogger.logBudgetCreation({
        name: validationResult.data.budget.nm,
        accounts: validationResult.data.accounts.length,
        categories: validationResult.data.categories.length,
        items: validationResult.data.items.length,
        isComplete: false,
      });

      await restoreBudgetFromBackup(validationResult.data);

      // Now we can safely turn off the loading state after everything is done
      setIsProcessingAI(false);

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
      setIsProcessingAI(false);

      // Determine the type of error and provide user-friendly messaging
      const errorMessage =
        err instanceof Error
          ? err.message
          : 'An error occurred while processing';

      if (errorMessage.includes('Failed to refine budget')) {
        setAiError({
          title: 'AI Processing Issue',
          message:
            'The AI had difficulty understanding your transaction data. This can happen with complex or unusual transaction formats.',
          isRetryable: true,
          originalError: errorMessage,
        });
      } else if (errorMessage.includes('Failed to process with AI')) {
        setAiError({
          title: 'AI Service Temporarily Unavailable',
          message:
            'Our AI service is experiencing high demand. Please wait a moment and try again.',
          isRetryable: true,
          originalError: errorMessage,
        });
      } else if (
        errorMessage.includes('AI could not generate a valid budget structure')
      ) {
        setAiError({
          title: 'Budget Structure Issue',
          message:
            'The AI had trouble creating a valid budget from your transactions. This usually happens when the transaction format is unexpected or contains special characters.',
          isRetryable: true,
          originalError: errorMessage,
        });
      } else if (errorMessage.includes('User not authenticated')) {
        setAiError({
          title: 'Authentication Required',
          message:
            'Your session has expired. Please sign in again to continue.',
          isRetryable: false,
          originalError: errorMessage,
        });
      } else if (errorMessage.includes('timeout')) {
        setAiError({
          title: 'Processing Timeout',
          message:
            'The analysis is taking longer than expected. Try uploading fewer transactions or a shorter time period.',
          isRetryable: true,
          originalError: errorMessage,
        });
      } else if (
        errorMessage.includes('network') ||
        errorMessage.includes('fetch')
      ) {
        setAiError({
          title: 'Connection Issue',
          message:
            'Unable to connect to our servers. Please check your internet connection and try again.',
          isRetryable: true,
          originalError: errorMessage,
        });
      } else if (
        errorMessage.includes('token count') ||
        errorMessage.includes('exceeds the maximum')
      ) {
        setAiError({
          title: 'File Size Too Large for AI',
          message:
            'Your transaction files contain too much data for AI processing. Please upload smaller files with shorter date ranges (max 250KB per file, 750KB total).',
          isRetryable: false,
          originalError: errorMessage,
        });
      } else if (
        errorMessage.includes('rate limit') ||
        errorMessage.includes('too many requests')
      ) {
        setAiError({
          title: 'Service Limit Reached',
          message:
            "You've reached the temporary limit for AI processing. Please wait a few minutes before trying again.",
          isRetryable: true,
          originalError: errorMessage,
        });
      } else {
        setAiError({
          title: 'Unexpected Error',
          message:
            'Something went wrong while creating your budget. Please try again or contact support if the issue persists.',
          isRetryable: true,
          originalError: errorMessage,
        });
      }
    }
  };

  const getTitle = () => {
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

  // Show loading state while checking user subscription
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
          style={{
            color: isPremium
              ? 'var(--ion-color-success)'
              : 'var(--ion-color-primary)',
          }}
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
                    color: isPremium
                      ? 'var(--ion-color-success)'
                      : 'var(--ion-color-primary)',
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
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '16px',
                          width: '100%',
                        }}
                      >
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
                            flex: 1,
                          }}
                        >
                          <IonIcon
                            icon={colorPalette}
                            style={{
                              marginRight: '4px',
                              flexShrink: 0,
                            }}
                          />
                          <span>{COLOR_THEMES[colorTheme].description}</span>
                        </IonText>
                      </div>
                    </IonItem>
                  </IonList>

                  {/* Bank Account Transactions Section */}
                  {fileNames.length > 0 && (
                    <div style={{ marginTop: '20px', marginBottom: '20px' }}>
                      <IonLabel
                        color="medium"
                        style={{
                          fontSize: '14px',
                          display: 'block',
                          marginBottom: '12px',
                        }}
                      >
                        Bank Account Transactions
                      </IonLabel>
                      <IonList style={{ padding: 0, margin: 0 }}>
                        {fileNames.map((fileName) => (
                          <IonItem
                            key={fileName}
                            lines="none"
                            style={{
                              '--padding-start': '0',
                              '--padding-end': '0',
                              marginBottom: '8px',
                            }}
                          >
                            <div
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                width: '100%',
                                gap: '12px',
                              }}
                            >
                              <IonText
                                style={{
                                  flex: '1',
                                  fontSize: '14px',
                                  color: 'var(--ion-color-medium)',
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                {fileName}
                              </IonText>
                              <IonInput
                                value={accountNames[fileName] || ''}
                                onIonInput={(e) => {
                                  setAccountNames((prev) => ({
                                    ...prev,
                                    [fileName]: e.detail.value || '',
                                  }));
                                }}
                                placeholder="Account name"
                                style={{
                                  maxWidth: '200px',
                                  '--padding-start': '8px',
                                  '--padding-end': '8px',
                                  fontSize: '14px',
                                  borderBottom:
                                    '1px solid var(--ion-color-medium)',
                                }}
                              />
                              <IonButton
                                fill="clear"
                                size="small"
                                onClick={() => handleRemoveFile(fileName)}
                                style={{
                                  '--padding-start': '4px',
                                  '--padding-end': '4px',
                                  minHeight: '24px',
                                }}
                              >
                                <IonIcon
                                  icon={closeCircleOutline}
                                  style={{
                                    fontSize: '20px',
                                    color: 'var(--ion-color-medium)',
                                  }}
                                />
                              </IonButton>
                            </div>
                          </IonItem>
                        ))}
                      </IonList>
                    </div>
                  )}

                  {/* File Upload Area - Compact when files loaded */}
                  {fileNames.length < 3 && (
                    <div
                      className={`file-upload-area ${isDragging ? 'dragging' : ''} ${fileNames.length > 0 ? 'compact' : ''}`}
                      onDragOver={handleDragOver}
                      onDragLeave={handleDragLeave}
                      onDrop={handleDrop}
                      onClick={handleChooseFile}
                      style={{
                        border: `2px dashed ${isDragging ? 'var(--ion-color-primary)' : 'var(--ion-color-medium)'}`,
                        borderRadius: '12px',
                        padding: fileNames.length > 0 ? '20px' : '40px 20px',
                        textAlign: 'center',
                        cursor: 'pointer',
                        background: isDragging
                          ? 'var(--ion-color-primary-tint)'
                          : 'var(--ion-color-light)',
                        transition: 'all 0.3s ease',
                        minHeight: fileNames.length > 0 ? '80px' : '200px',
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
                        multiple
                        style={{ display: 'none' }}
                      />

                      {fileNames.length === 0 ? (
                        <>
                          <IonIcon
                            icon={cloudUploadOutline}
                            style={{
                              fontSize: '48px',
                              color: 'var(--ion-color-medium)',
                              marginBottom: '16px',
                            }}
                          />
                          <IonText>
                            <h3 style={{ margin: '0 0 8px 0' }}>
                              Drop CSV files here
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
                              Accepts: Up to 3 CSV, TSV, or TXT files
                            </p>
                            <p
                              style={{
                                margin: '4px 0 0 0',
                                fontWeight: 'bold',
                              }}
                            >
                              {aiType === 'Integrated' && userIsPremium
                                ? 'Max 250KB per file, 750KB total (AI token limit)'
                                : 'Max 1MB per file'}
                            </p>
                            <p
                              style={{
                                margin: '4px 0 0 0',
                                fontSize: '0.85em',
                              }}
                            >
                              Combine multiple accounts or longer periods
                            </p>
                          </IonText>
                        </>
                      ) : (
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '12px',
                          }}
                        >
                          <IonIcon
                            icon={addCircleOutline}
                            style={{
                              fontSize: '32px',
                              color: 'var(--ion-color-medium)',
                            }}
                          />
                          <IonText color="medium">
                            <p style={{ margin: 0, fontSize: '14px' }}>
                              Add more files ({3 - fileNames.length} remaining)
                            </p>
                            {aiType === 'Integrated' && userIsPremium && (
                              <p
                                style={{
                                  margin: '4px 0 0 0',
                                  fontSize: '12px',
                                }}
                              >
                                Max 250KB each •{' '}
                                {Math.round(
                                  750 -
                                    Object.values(fileContents).reduce(
                                      (sum, content) =>
                                        sum + new Blob([content]).size / 1024,
                                      0,
                                    ),
                                )}
                                KB remaining
                              </p>
                            )}
                          </IonText>
                        </div>
                      )}
                    </div>
                  )}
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

      {/* Enhanced Loading Modal with Rich UI */}
      <IonModal isOpen={isCreating || isProcessingAI} backdropDismiss={false}>
        <IonHeader>
          <IonToolbar>
            <IonTitle>Processing Your Budget</IonTitle>
          </IonToolbar>
        </IonHeader>
        <IonContent className="ion-padding">
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              height: '100%',
              textAlign: 'center',
              padding: '2rem',
            }}
          >
            {/* Animated Icon */}
            <div
              style={{
                position: 'relative',
                marginBottom: '2rem',
                animation: 'pulse 2s ease-in-out infinite',
              }}
            >
              <Bot
                size={80}
                style={{
                  color: 'var(--ion-color-primary)',
                }}
              />
              {/* Rotating circle animation */}
              <div
                style={{
                  position: 'absolute',
                  top: '-10px',
                  left: '-10px',
                  right: '-10px',
                  bottom: '-10px',
                  border: '3px solid var(--ion-color-primary-tint)',
                  borderRadius: '50%',
                  borderTopColor: 'var(--ion-color-primary)',
                  animation: 'spin 1s linear infinite',
                }}
              />
            </div>

            {/* Main Loading Title */}
            <h2
              style={{ marginBottom: '0.5rem', color: 'var(--ion-text-color)' }}
            >
              {isProcessingAI
                ? 'AI Analysis in Progress'
                : 'Creating Your Budget'}
            </h2>

            {/* Dynamic Loading Message */}
            <p
              style={{
                fontSize: '1.1rem',
                color: 'var(--ion-color-medium)',
                marginBottom: '2rem',
                minHeight: '1.5rem',
              }}
            >
              {loadingMessage || 'Preparing your financial data...'}
            </p>

            {/* Progress Steps */}
            <div
              style={{
                width: '100%',
                maxWidth: '400px',
                marginBottom: '2rem',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '1rem',
                  textAlign: 'left',
                }}
              >
                {/* Step 1 */}
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    opacity:
                      isProcessingAI || loadingStage === 'analyzing' ? 1 : 0.5,
                  }}
                >
                  <IonIcon
                    icon={
                      isProcessingAI || loadingStage === 'analyzing'
                        ? sparkles
                        : checkmarkCircle
                    }
                    style={{
                      fontSize: '1.5rem',
                      marginRight: '1rem',
                      color:
                        isProcessingAI || loadingStage === 'analyzing'
                          ? 'var(--ion-color-warning)'
                          : 'var(--ion-color-success)',
                    }}
                  />
                  <div>
                    <strong>Analyzing Transactions</strong>
                    <div
                      style={{
                        fontSize: '0.9rem',
                        color: 'var(--ion-color-medium)',
                      }}
                    >
                      {isProcessingAI
                        ? 'Processing with AI...'
                        : 'Identifying patterns and categories'}
                    </div>
                  </div>
                </div>

                {/* Step 2 */}
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    opacity: loadingStage === 'creating' ? 1 : 0.5,
                  }}
                >
                  <IonIcon
                    icon={
                      loadingStage === 'creating'
                        ? sparkles
                        : loadingStage === 'finalizing'
                          ? checkmarkCircle
                          : ellipse
                    }
                    style={{
                      fontSize: '1.5rem',
                      marginRight: '1rem',
                      color:
                        loadingStage === 'creating'
                          ? 'var(--ion-color-warning)'
                          : loadingStage === 'finalizing'
                            ? 'var(--ion-color-success)'
                            : 'var(--ion-color-medium)',
                    }}
                  />
                  <div>
                    <strong>Building Budget Structure</strong>
                    <div
                      style={{
                        fontSize: '0.9rem',
                        color: 'var(--ion-color-medium)',
                      }}
                    >
                      Creating categories and items
                    </div>
                  </div>
                </div>

                {/* Step 3 */}
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    opacity: loadingStage === 'finalizing' ? 1 : 0.5,
                  }}
                >
                  <IonIcon
                    icon={loadingStage === 'finalizing' ? sparkles : ellipse}
                    style={{
                      fontSize: '1.5rem',
                      marginRight: '1rem',
                      color:
                        loadingStage === 'finalizing'
                          ? 'var(--ion-color-warning)'
                          : 'var(--ion-color-medium)',
                    }}
                  />
                  <div>
                    <strong>Finalizing Setup</strong>
                    <div
                      style={{
                        fontSize: '0.9rem',
                        color: 'var(--ion-color-medium)',
                      }}
                    >
                      Setting up accounts and schedules
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Loading Tips */}
            <IonCard
              style={{
                width: '100%',
                maxWidth: '400px',
                backgroundColor: 'var(--ion-color-light)',
              }}
            >
              <IonCardContent>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                  }}
                >
                  <IonIcon
                    icon={informationCircle}
                    style={{
                      fontSize: '1.2rem',
                      marginRight: '0.5rem',
                      color: 'var(--ion-color-primary)',
                      flexShrink: 0,
                    }}
                  />
                  <div style={{ fontSize: '0.9rem' }}>
                    <strong>Did you know?</strong>
                    <p style={{ margin: '0.5rem 0 0 0' }}>
                      {isProcessingAI
                        ? 'AI analyzes your transactions to identify recurring patterns and categorize expenses automatically.'
                        : loadingStage === 'analyzing'
                          ? "We're identifying merchant names and payment patterns to create accurate budget categories."
                          : loadingStage === 'creating'
                            ? 'Your budget is being structured with smart defaults that you can customize later.'
                            : 'Account balances and due dates are being organized for easy tracking.'}
                    </p>
                  </div>
                </div>
              </IonCardContent>
            </IonCard>

            {/* Processing note */}
            <p
              style={{
                fontSize: '0.85rem',
                color: 'var(--ion-color-medium)',
                marginTop: '1rem',
              }}
            >
              This usually takes 1-3 minutes
            </p>
          </div>

          {/* CSS for animations */}
          <style>{`
            @keyframes spin {
              to { transform: rotate(360deg); }
            }
            @keyframes pulse {
              0%, 100% { transform: scale(1); }
              50% { transform: scale(1.05); }
            }
          `}</style>
        </IonContent>
      </IonModal>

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

      {/* Budget Creation Success Modal */}
      <IonModal
        isOpen={!!budgetCreationResult}
        onDidDismiss={() => setBudgetCreationResult(null)}
        style={{
          '--width': '95%',
          '--max-width': '600px',
          '--height': 'auto',
          '--border-radius': '16px',
        }}
      >
        <IonHeader>
          <IonToolbar>
            <IonTitle>Budget Created Successfully!</IonTitle>
            <IonButtons slot="end">
              <IonButton
                onClick={() => {
                  setBudgetCreationResult(null);
                  if (onComplete) {
                    onComplete();
                  } else {
                    history.push(
                      `/tracker/budget/${budgetCreationResult?.budgetId}/items`,
                    );
                  }
                }}
              >
                Continue
              </IonButton>
            </IonButtons>
          </IonToolbar>
        </IonHeader>
        <IonContent className="ion-padding">
          <div style={{ textAlign: 'center', marginBottom: '2rem' }}>
            <IonIcon
              icon={checkmarkCircle}
              style={{
                fontSize: '4rem',
                color: 'var(--ion-color-success)',
                marginBottom: '1rem',
              }}
            />
            <h2 style={{ margin: '0.5rem 0' }}>Congratulations!</h2>
            <p style={{ color: 'var(--ion-color-medium)' }}>
              Your budget has been created using AI analysis
            </p>
          </div>

          {/* Summary Card */}
          <IonCard>
            <IonCardHeader>
              <IonCardTitle>Budget Summary</IonCardTitle>
            </IonCardHeader>
            <IonCardContent>
              <IonList>
                <IonItem lines="none">
                  <IonLabel>
                    <strong>Budget Name:</strong>
                  </IonLabel>
                  <IonLabel slot="end">
                    {budgetCreationResult?.budgetName}
                  </IonLabel>
                </IonItem>
                <IonItem lines="none">
                  <IonLabel>
                    <strong>Accounts Created:</strong>
                  </IonLabel>
                  <IonLabel slot="end">
                    {budgetCreationResult?.accountCount}
                  </IonLabel>
                </IonItem>
                <IonItem lines="none">
                  <IonLabel>
                    <strong>Categories Created:</strong>
                  </IonLabel>
                  <IonLabel slot="end">
                    {budgetCreationResult?.categoryCount}
                  </IonLabel>
                </IonItem>
                <IonItem lines="none">
                  <IonLabel>
                    <strong>Income/Expense Items Created:</strong>
                  </IonLabel>
                  <IonLabel slot="end">
                    {budgetCreationResult?.itemCount}
                  </IonLabel>
                </IonItem>
              </IonList>
            </IonCardContent>
          </IonCard>

          {/* Important Review Notice */}
          <IonCard
            style={{
              borderLeft: '4px solid var(--ion-color-warning)',
              '--background': 'var(--ion-card-background)',
              marginTop: '1.5rem',
            }}
          >
            <IonCardHeader>
              <IonCardTitle>
                <IonIcon
                  icon={alertCircle}
                  style={{
                    marginRight: '0.5rem',
                    color: 'var(--ion-color-warning)',
                  }}
                />
                Important: Review Required
              </IonCardTitle>
            </IonCardHeader>
            <IonCardContent>
              <p style={{ marginBottom: '1rem' }}>
                <strong>AI generation is not 100% accurate</strong> and doesn't
                know your personal preferences for organizing finances. Please
                review and adjust:
              </p>
              <IonList>
                <IonItem lines="none">
                  <IonIcon
                    icon={checkmarkCircle}
                    slot="start"
                    color="primary"
                  />
                  <IonLabel className="ion-text-wrap">
                    <strong>Update account balances</strong> in the Accounts tab
                    to reflect current amounts
                  </IonLabel>
                </IonItem>
                <IonItem lines="none">
                  <IonIcon
                    icon={checkmarkCircle}
                    slot="start"
                    color="primary"
                  />
                  <IonLabel className="ion-text-wrap">
                    <strong>Verify all categories</strong> match your spending
                    patterns
                  </IonLabel>
                </IonItem>
                <IonItem lines="none">
                  <IonIcon
                    icon={checkmarkCircle}
                    slot="start"
                    color="primary"
                  />
                  <IonLabel className="ion-text-wrap">
                    <strong>Check item amounts</strong> and adjust to your
                    actual expenses
                  </IonLabel>
                </IonItem>
                <IonItem lines="none">
                  <IonIcon
                    icon={checkmarkCircle}
                    slot="start"
                    color="primary"
                  />
                  <IonLabel className="ion-text-wrap">
                    <strong>Confirm due dates</strong> match your billing cycles
                  </IonLabel>
                </IonItem>
                <IonItem lines="none">
                  <IonIcon
                    icon={checkmarkCircle}
                    slot="start"
                    color="primary"
                  />
                  <IonLabel className="ion-text-wrap">
                    <strong>Remove any items</strong> that don't apply to your
                    situation
                  </IonLabel>
                </IonItem>
              </IonList>
            </IonCardContent>
          </IonCard>

          {/* Action Buttons */}
          <div
            style={{
              marginTop: '2rem',
              marginBottom: '2rem',
              textAlign: 'center',
              padding: '0 1rem',
            }}
          >
            <IonButton
              expand="block"
              onClick={() => {
                setBudgetCreationResult(null);
                history.push(
                  `/tracker/budget/${budgetCreationResult?.budgetId}/items`,
                );
              }}
            >
              Review Budget Items
            </IonButton>
            <IonButton
              expand="block"
              fill="outline"
              onClick={() => {
                setBudgetCreationResult(null);
                history.push(
                  `/tracker/budget/${budgetCreationResult?.budgetId}/accounts`,
                );
              }}
              style={{ marginTop: '0.5rem' }}
            >
              Update Account Balances
            </IonButton>
          </div>
        </IonContent>
      </IonModal>

      {/* AI Error Modal */}
      <IonModal isOpen={!!aiError} onDidDismiss={() => setAiError(null)}>
        <IonHeader>
          <IonToolbar>
            <IonTitle>{aiError?.title || 'Processing Error'}</IonTitle>
            <IonButtons slot="end">
              <IonButton onClick={() => setAiError(null)}>Close</IonButton>
            </IonButtons>
          </IonToolbar>
        </IonHeader>
        <IonContent className="ion-padding">
          <div style={{ textAlign: 'center', padding: '2rem 1rem' }}>
            {/* Error Icon */}
            <IonIcon
              icon={warningOutline}
              style={{
                fontSize: '4rem',
                color: 'var(--ion-color-warning)',
                marginBottom: '1rem',
              }}
            />

            {/* Error Message */}
            <h3
              style={{ marginBottom: '1rem', color: 'var(--ion-text-color)' }}
            >
              {aiError?.title}
            </h3>

            <IonText color="medium">
              <p style={{ marginBottom: '2rem', lineHeight: '1.6' }}>
                {aiError?.message}
              </p>
            </IonText>

            {/* Suggestions Card */}
            {aiError?.isRetryable && (
              <IonCard style={{ marginBottom: '2rem' }}>
                <IonCardHeader>
                  <IonCardTitle style={{ fontSize: '1.1rem' }}>
                    <IonIcon
                      icon={informationCircle}
                      style={{ marginRight: '0.5rem', verticalAlign: 'middle' }}
                    />
                    Suggestions
                  </IonCardTitle>
                </IonCardHeader>
                <IonCardContent>
                  <IonList>
                    <IonItem lines="none">
                      <IonIcon
                        icon={checkmarkCircle}
                        slot="start"
                        color="success"
                      />
                      <IonLabel className="ion-text-wrap">
                        <p>
                          Ensure your CSV file contains transaction dates and
                          amounts
                        </p>
                      </IonLabel>
                    </IonItem>
                    <IonItem lines="none">
                      <IonIcon
                        icon={checkmarkCircle}
                        slot="start"
                        color="success"
                      />
                      <IonLabel className="ion-text-wrap">
                        <p>Try uploading 2-3 months of data for best results</p>
                      </IonLabel>
                    </IonItem>
                    <IonItem lines="none">
                      <IonIcon
                        icon={checkmarkCircle}
                        slot="start"
                        color="success"
                      />
                      <IonLabel className="ion-text-wrap">
                        <p>
                          Remove any header rows that aren't part of the data
                        </p>
                      </IonLabel>
                    </IonItem>
                    {isPremium && (
                      <IonItem lines="none">
                        <IonIcon
                          icon={checkmarkCircle}
                          slot="start"
                          color="success"
                        />
                        <IonLabel className="ion-text-wrap">
                          <p>
                            If the issue persists, try the manual prompt option
                          </p>
                        </IonLabel>
                      </IonItem>
                    )}
                  </IonList>
                </IonCardContent>
              </IonCard>
            )}

            {/* Action Buttons */}
            <div
              style={{
                display: 'flex',
                gap: '1rem',
                justifyContent: 'center',
                flexWrap: 'wrap',
              }}
            >
              {aiError?.isRetryable && (
                <IonButton
                  onClick={() => {
                    setAiError(null);
                    if (isPremium) {
                      handleCreateBudget();
                    } else {
                      handleGeneratePrompt();
                    }
                  }}
                  color="primary"
                >
                  <IonIcon icon={refreshCircleOutline} slot="start" />
                  Try Again
                </IonButton>
              )}

              {!isPremium && aiError?.isRetryable && (
                <IonButton
                  fill="outline"
                  onClick={() => {
                    setAiError(null);
                    setStep('input');
                  }}
                >
                  Use Manual Method
                </IonButton>
              )}

              <IonButton
                fill="outline"
                color="medium"
                onClick={() => {
                  setAiError(null);
                  setError('');
                }}
              >
                Cancel
              </IonButton>
            </div>

            {/* Technical Details (collapsible) */}
            {aiError?.originalError && (
              <details style={{ marginTop: '2rem', textAlign: 'left' }}>
                <summary
                  style={{
                    cursor: 'pointer',
                    color: 'var(--ion-color-medium)',
                    fontSize: '0.9rem',
                    padding: '0.5rem',
                  }}
                >
                  Technical Details
                </summary>
                <div
                  style={{
                    padding: '1rem',
                    backgroundColor: 'var(--ion-color-light)',
                    borderRadius: '8px',
                    marginTop: '0.5rem',
                  }}
                >
                  <code
                    style={{ fontSize: '0.85rem', wordBreak: 'break-word' }}
                  >
                    {aiError.originalError}
                  </code>
                </div>
              </details>
            )}
          </div>
        </IonContent>
      </IonModal>
    </div>
  );
};
