import React, { useState, useRef, useEffect } from 'react';
import {
  IonLoading,
  IonToast,
  IonButton,
  IonCard,
  IonCardContent,
  IonCardHeader,
  IonCardTitle,
  IonIcon,
  IonText,
  IonSelect,
  IonSelectOption,
} from '@ionic/react';
import { useHistory } from 'react-router-dom';
import { Bot } from 'lucide-react';
import { arrowBack, clipboard, checkmarkCircle, colorPalette } from 'ionicons/icons';
import type { ValidatedBackupData } from '@/services/BackupValidationSchema';
import { BackupRestoreService, type BackupData } from '@/services/BackupRestoreService';
import { useAuth } from '@/core/features/user-account/contexts/AuthContext';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { auth } from '@/core/config/firebase-config';
import {
  TransactionAnalysisService,
  COLOR_THEMES,
  type ColorTheme,
} from '../../services/TransactionAnalysisService';
import type { User } from '@/features/budget-tracker/types';
import * as AILogger from '@/utils/aiDebugLogger';
import './AIBudgetCreationView.scss';
import './TransactionImport.scss';

interface IntegratedAIBudgetCreationProps {
  onComplete?: () => void;
  onCancel?: () => void;
}

export const IntegratedAIBudgetCreation: React.FC<IntegratedAIBudgetCreationProps> = ({
  onComplete,
  onCancel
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
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isProcessingAI, setIsProcessingAI] = useState(false);
  const [budgetUser, setBudgetUser] = useState<User | null>(null);

  const service = TransactionAnalysisService.getInstance();

  useEffect(() => {
    const subscription = budgetTrackerService.user$.subscribe(setBudgetUser);
    return () => subscription.unsubscribe();
  }, [budgetTrackerService]);

  const isPremium = budgetUser?.subscription?.status === 'premium';

  const handleSkip = () => {
    if (onCancel) {
      onCancel();
    } else {
      history.push('/tracker/budgets/create');
    }
  };

  const validateDelimitedFile = (content: string): boolean => {
    // Check if the file contains common delimiters and has a table-like structure
    const lines = content.split('\n').filter(line => line.trim());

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
        const columnCounts = lines.slice(0, Math.min(10, lines.length))
          .map(line => line.split(delimiter).length);
        const avgColumns = columnCounts.reduce((a, b) => a + b, 0) / columnCounts.length;

        if (avgColumns >= 2 && firstLine.length > maxColumns) {
          maxColumns = firstLine.length;
          detectedDelimiter = delimiter;
        }
      }
    }

    if (!detectedDelimiter) {
      setError('File does not appear to be a valid delimited file (CSV, TSV, etc.). Please export from your bank in CSV format.');
      return false;
    }

    // Check for date and amount patterns (basic validation)
    const hasDatePattern = lines.some(line =>
      /\d{1,2}[/\-.\]\d{1,2}[/\-.]\d{2,4}|\d{4}[/\-.]\d{1,2}[/\-.]\d{1,2}/.test(line)
    );

    const hasAmountPattern = lines.some(line =>
      /[$\-+]?\d+\.?\d*|\d+\.?\d*[$\-+]/.test(line)
    );

    if (!hasDatePattern || !hasAmountPattern) {
      setError('File does not appear to contain transaction data (missing dates or amounts). Please ensure you exported transaction history from your bank.');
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
    const hasValidExtension = validExtensions.some(ext => fileName.endsWith(ext));

    if (!hasValidExtension && !file.type.includes('text')) {
      setError('Please upload a CSV, TSV, or TXT file exported from your bank');
      setFileName('');
      return;
    }

    // Check file size (100KB limit)
    const maxSize = 100 * 1024; // 100KB in bytes
    if (file.size > maxSize) {
      const sizeInKB = Math.round(file.size / 1024);
      setError(`File is too large (${sizeInKB}KB). Please limit to 100KB or about 3 months of transactions.`);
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

  const generateUniqueBudgetName = async (baseName: string): Promise<string> => {
    try {
      const existingBudgets = await budgetTrackerService.getBudgets();
      const activeBudgets = existingBudgets.filter(b => !b.x);

      // Check if the base name already exists
      const nameExists = activeBudgets.some(b => b.nm === baseName);
      if (!nameExists) {
        return baseName;
      }

      // Find the next available number
      let counter = 2;
      while (activeBudgets.some(b => b.nm === `${baseName} ${counter}`)) {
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
      // Add both ai and int fields to indicate this was created with integrated AI
      const backupData: BackupData = {
        version: backup.version,
        backupDate: new Date().toISOString(),
        backupType: 'complete' as const,
        budget: {
          ...backup.budget,
          ai: true,   // Mark as AI-generated
          int: true   // Mark as integrated AI (not copy prompt)
        },
        accounts: backup.accounts,
        categories: backup.categories,
        items: backup.items
      };

      // Use the BackupRestoreService to restore the budget
      const result = await backupService.executeRestore(backupData, {
        targetType: 'new',
        newBudgetName: uniqueBudgetName,
        scheduleStartDate: new Date() // Use today as the start date for schedules
      });

      if (!result.success) {
        throw new Error(result.errors?.join(', ') || 'Failed to restore budget');
      }

      // Select the newly created budget
      await budgetTrackerService.selectBudget(result.budgetId);

      // Show success message
      setSuccessMessage(
        `Budget "${uniqueBudgetName}" has been created successfully with ${result.itemCount} items. ` +
        `Please review your budget for accuracy and make any necessary adjustments. ` +
        `You can edit item names, amounts, schedules, or remove items that don't apply to you.`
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
      setError(err instanceof Error ? err.message : 'Failed to create budget. Please try again.');
    } finally {
      setIsCreating(false);
    }
  };


  const handleCreateBudget = async () => {
    if (!transactionText.trim()) {
      setError('Please upload a CSV file first');
      return;
    }

    setIsProcessingAI(true);
    setError('');
    let totalCost = 0;

    try {
      // Generate the analysis prompt
      const prompt = service.generateAnalysisPrompt(transactionText, colorTheme);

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
        prompt
      });

      // Send to backend AI endpoint
      const requestBody = {
        prompt,
        csvContent: transactionText,
        iconTheme: colorTheme,
      };

      const response = await fetch(`${import.meta.env.VITE_BACKEND_URL}/api/ai/create-budget`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
        },
        body: JSON.stringify(requestBody),
      });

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
        isRefinement: false
      });
      totalCost += responseCost;

      // Validate AI response
      const validationResult = service.validateAIResponse(JSON.stringify(result.aiResponse));

      if (!validationResult.data) {
        AILogger.logValidationFailure(validationResult.errors || ['Invalid budget structure']);

        // If validation fails, retry with the AI
        const retryResponse = await fetch(`${import.meta.env.VITE_BACKEND_URL}/api/ai/refine-budget`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${token}`,
          },
          body: JSON.stringify({
            originalResponse: result.aiResponse,
            errors: validationResult.errors || ['Invalid budget structure'],
          }),
        });

        if (!retryResponse.ok) {
          throw new Error('Failed to refine budget');
        }

        const refinedResult = await retryResponse.json();

        // Log the refined response from Gemini
        const { cost: refinementCost } = AILogger.logAIResponse({
          model: refinedResult.model,
          tokens: refinedResult.tokens,
          response: refinedResult.aiResponse,
          isRefinement: true
        });
        totalCost += refinementCost;

        const refinedValidation = service.validateAIResponse(JSON.stringify(refinedResult.aiResponse));

        if (!refinedValidation.data) {
          AILogger.logError('REFINEMENT VALIDATION FAILED', refinedValidation.errors);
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
        isComplete: false
      });

      await restoreBudgetFromBackup(validationResult.data);

      AILogger.logBudgetCreation({
        name: validationResult.data.budget.nm,
        accounts: validationResult.data.accounts.length,
        categories: validationResult.data.categories.length,
        items: validationResult.data.items.length,
        totalCost,
        isComplete: true
      });

    } catch (err) {
      console.error('Error processing with AI:', err);
      setError(err instanceof Error ? err.message : 'An error occurred while processing');
      setIsProcessingAI(false);
    }
  };

  return (
    <div className="ai-budget-creation-view">
      <div className="page-header">
        <Bot size={48} className="header-icon" style={{ color: isPremium ? 'var(--ion-color-success)' : 'var(--ion-color-primary)' }} />
        <h1 style={{ color: isPremium ? 'var(--ion-color-success)' : undefined }}>Premium AI Assistant</h1>
        <p>Chat with our integrated AI for personalized budgets</p>
      </div>

      <div className="ion-padding">
        <div className="transaction-import input-step">
          <IonCard>
            <IonCardHeader>
              <IonCardTitle style={{ color: isPremium ? 'var(--ion-color-success)' : undefined }}>
                Import Bank Transactions
              </IonCardTitle>
            </IonCardHeader>
            <IonCardContent>
              <div className="left-column">
                <IonText className="intro-text">
                    <p>
                      Upload your bank transactions CSV file to automatically create a
                      forward-looking budget with AI assistance.
                    </p>
                    <p className="tip">
                      <strong>💡 Tip:</strong> Export 2-3 months of transactions from your bank
                      for better accuracy. The AI will detect recurring patterns and
                      ignore one-time purchases.
                    </p>
                </IonText>
                <div className="source-list">
                    <IonText>
                      <p>How to export your transactions:</p>
                      <ul>
                        <li>Log into your online banking</li>
                        <li>Navigate to your transaction history</li>
                        <li>Select 2-3 months of data</li>
                        <li>Click "Export" or "Download" and choose CSV format</li>
                      </ul>
                      <p className="note">
                        <strong>Privacy:</strong> Your file is processed locally in your browser.
                        No transaction data is sent to our servers.
                      </p>
                  </IonText>
                </div>
              </div>

              <div className="right-column">
                  {/* Color Theme Selector - above upload area */}
                  <div
                    className="color-theme-section"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '12px',
                      marginBottom: '12px',
                    }}
                  >
                    <IonSelect
                      value={colorTheme}
                      onIonChange={(e) =>
                        setColorTheme(e.detail.value as ColorTheme)
                      }
                      interface="popover"
                      placeholder="Select Color Theme"
                      style={{
                        minWidth: '110px',
                        width: 'auto',
                        flex: '0 0 auto',
                      }}
                    >
                      {Object.entries(COLOR_THEMES).map(([key, theme]) => (
                        <IonSelectOption key={key} value={key}>
                          {theme.name}
                        </IonSelectOption>
                      ))}
                    </IonSelect>

                    <IonText color="medium" style={{ fontSize: '0.9em' }}>
                      <p style={{ margin: 0 }}>
                        <IonIcon
                          icon={colorPalette}
                          style={{ marginRight: '4px', verticalAlign: 'middle' }}
                        />
                        {COLOR_THEMES[colorTheme].description}
                      </p>
                    </IonText>
                  </div>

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
                      background: isDragging ? 'var(--ion-color-primary-tint)' : 'var(--ion-color-light)',
                      transition: 'all 0.3s ease',
                      minHeight: '200px',
                      display: 'flex',
                      flexDirection: 'column',
                      justifyContent: 'center',
                      alignItems: 'center',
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
                          style={{ fontSize: '48px', color: 'var(--ion-color-success)', marginBottom: '16px' }}
                        />
                        <IonText>
                          <h3 style={{ margin: '0 0 8px 0' }}>File Loaded</h3>
                          <p style={{ margin: 0, color: 'var(--ion-color-medium)' }}>{fileName}</p>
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
                          style={{ fontSize: '48px', color: 'var(--ion-color-medium)', marginBottom: '16px' }}
                        />
                        <IonText>
                          <h3 style={{ margin: '0 0 8px 0' }}>Drop CSV file here</h3>
                          <p style={{ margin: 0, color: 'var(--ion-color-medium)' }}>
                            or click to browse
                          </p>
                        </IonText>
                        <IonText color="medium" style={{ marginTop: '16px', fontSize: '0.9em' }}>
                          <p style={{ margin: 0 }}>Accepts: CSV, TSV, or TXT files (max 100KB)</p>
                          <p style={{ margin: '4px 0 0 0', fontSize: '0.85em' }}>About 3 months of transactions</p>
                        </IonText>
                      </>
                    )}
                  </div>
              </div>


              <div className="action-buttons">
                <IonButton
                  fill="outline"
                  onClick={handleSkip}
                  color={isPremium ? 'success' : 'medium'}
                >
                  <IonIcon icon={arrowBack} slot="start" />
                  Back
                </IonButton>
                <IonButton
                  onClick={handleCreateBudget}
                  disabled={!transactionText}
                  color={isPremium ? 'success' : 'primary'}
                >
                  Create Budget
                </IonButton>
              </div>
            </IonCardContent>
          </IonCard>
        </div>
      </div>

      <IonLoading
        isOpen={isCreating || isProcessingAI}
        message={isProcessingAI ? "Analyzing transactions with AI..." : "Creating your budget..."}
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