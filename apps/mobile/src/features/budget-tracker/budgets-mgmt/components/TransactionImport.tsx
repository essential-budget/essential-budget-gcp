import React, { useState, useRef, useEffect } from 'react';
import {
  IonButton,
  IonCard,
  IonCardContent,
  IonCardHeader,
  IonCardTitle,
  IonIcon,
  IonTextarea,
  IonText,
  IonSpinner,
  IonSelect,
  IonSelectOption,
  IonLabel,
  IonItem,
  IonInput,
  IonList,
} from '@ionic/react';
import {
  clipboard,
  copy,
  checkmarkCircle,
  arrowBack,
  colorPalette,
} from 'ionicons/icons';
import type { ValidatedBackupData } from '@/services/BackupValidationSchema';
import {
  TransactionAnalysisService,
  COLOR_THEMES,
  type ColorTheme,
} from '../../services/TransactionAnalysisService';
import { getSupportedCurrencies } from '@/core/utils/IntlUtils';
import FormError from '@/core/components/FormError';
import { useApp } from '@/core/features/app/contexts/AppContext';
import type { Budget } from '@/features/budget-tracker/types';
import './TransactionImport.scss';

interface TransactionImportProps {
  onTransactionsAnalyzed: (backup: ValidatedBackupData) => void;
  onSkip: () => void;
}

interface FormData {
  name: string;
  cur: string;
}

interface TouchedFields {
  name: boolean;
  cur: boolean;
}

export const TransactionImport: React.FC<TransactionImportProps> = ({
  onTransactionsAnalyzed,
  onSkip,
}) => {
  const [step, setStep] = useState<'input' | 'prompt' | 'paste'>('input');
  const [transactionText, setTransactionText] = useState('');
  const [generatedPrompt, setGeneratedPrompt] = useState('');
  const [aiResponse, setAiResponse] = useState('');
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');
  const [validationErrors, setValidationErrors] = useState<string[]>([]);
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
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { budgetTrackerService } = useApp();

  const service = TransactionAnalysisService.getInstance();

  // Subscribe to budgets
  useEffect(() => {
    const subscription = budgetTrackerService.budgets$.subscribe(
      (budgetList) => {
        setBudgets(budgetList || []);
      },
    );
    return () => subscription.unsubscribe();
  }, [budgetTrackerService]);

  // Check for duplicate name
  useEffect(() => {
    if (touched.name && formData.name?.trim()) {
      const duplicate = budgets.some(
        (b) =>
          b.nm.toLowerCase() === formData.name.trim().toLowerCase() && !b.x, // Only check non-deleted budgets
      );
      setIsDuplicateName(duplicate);
    } else {
      setIsDuplicateName(false);
    }
  }, [formData.name, budgets, touched.name]);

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
      /\d{1,2}[/\-.\]\d{1,2}[/\-.]\d{2,4}|\d{4}[/\-.]\d{1,2}[/\-.]\d{1,2}/.test(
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

  const handleGeneratePrompt = () => {
    setTouched({ name: true, cur: false });

    if (!transactionText.trim()) {
      setError('Please upload a CSV file first');
      return;
    }

    const isFormValid =
      !!formData.name.trim() && !isDuplicateName;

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

    onTransactionsAnalyzed(result.data);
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

  return (
    <div
      className={`transaction-import ${step === 'input' ? 'input-step' : ''}`}
    >
      {step === 'input' && (
        <IonCard>
          <IonCardHeader>
            <IonCardTitle>Import Bank Transactions</IonCardTitle>
          </IonCardHeader>
          <IonCardContent>
            <div className="left-column">
              <IonText className="intro-text">
                <p>
                  Upload your bank transactions CSV file to automatically create
                  a forward-looking budget with AI assistance.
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
                    <li>Click "Export" or "Download" and choose CSV format</li>
                  </ul>
                  <p className="note">
                    <strong>Privacy:</strong> Your file is processed locally in
                    your browser. No transaction data is sent to our servers.
                  </p>
                </IonText>
              </div>
            </div>

            <div className="right-column">
              <IonList style={{ padding: 0, margin: 0 }}>
                <IonItem lines="none" style={{ '--padding-start': '0', '--padding-end': '0' }}>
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
                      touched.name && (!formData.name.trim() || isDuplicateName)
                    }
                  />
                </IonItem>

                <IonItem lines="none" style={{ '--padding-start': '0', '--padding-end': '0' }}>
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

                <IonItem lines="none" style={{ '--padding-start': '0', '--padding-end': '0' }}>
                  <IonLabel position="stacked" color="medium">
                    Color Theme
                  </IonLabel>
                  <IonSelect
                    interface="popover"
                    value={colorTheme}
                    onIonChange={(e) =>
                      setColorTheme(e.detail.value as ColorTheme)
                    }
                    placeholder="Select Color Theme"
                  >
                    {Object.entries(COLOR_THEMES).map(([key, theme]) => (
                      <IonSelectOption key={key} value={key}>
                        {theme.name}
                      </IonSelectOption>
                    ))}
                  </IonSelect>
                  <IonText color="medium" style={{ fontSize: '0.85em', marginTop: '4px' }}>
                    <p style={{ margin: '4px 0 0 0' }}>
                      <IonIcon
                        icon={colorPalette}
                        style={{ marginRight: '4px', verticalAlign: 'middle' }}
                      />
                      {COLOR_THEMES[colorTheme].description}
                    </p>
                  </IonText>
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
                        style={{ margin: 0, color: 'var(--ion-color-medium)' }}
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
                        style={{ margin: 0, color: 'var(--ion-color-medium)' }}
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
                      <p style={{ margin: '4px 0 0 0', fontSize: '0.85em' }}>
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
              <IonButton fill="outline" onClick={onSkip}>
                <IonIcon icon={arrowBack} slot="start" />
                Back
              </IonButton>
              <IonButton
                onClick={handleGeneratePrompt}
                disabled={
                  !transactionText.trim() ||
                  !formData.name.trim() ||
                  isDuplicateName
                }
              >
                Generate AI Prompt
              </IonButton>
            </div>
          </IonCardContent>
        </IonCard>
      )}

      {step === 'prompt' && (
        <IonCard>
          <IonCardHeader>
            <IonCardTitle>Copy AI Prompt</IonCardTitle>
          </IonCardHeader>
          <IonCardContent>
            <IonText>
              <p>Copy the prompt below and paste it into your AI assistant:</p>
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
                <IonIcon icon={copied ? checkmarkCircle : copy} slot="start" />
                {copied ? 'Copied!' : 'Copy Prompt'}
              </IonButton>
            </div>
          </IonCardContent>
        </IonCard>
      )}

      {step === 'paste' && (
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

            <IonTextarea
              shape="round"
              className="transaction-textarea"
              placeholder="Paste the AI response here (should be a complete budget JSON object that validates against the backup restore schema)"
              value={aiResponse}
              onIonInput={(e) => setAiResponse(e.detail.value || '')}
              rows={10}
            />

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
                onClick={handleProcessResponse}
                disabled={!aiResponse.trim()}
              >
                Process AI Response
              </IonButton>

              <IonButton
                fill="clear"
                onClick={() => {
                  setStep('input');
                  setAiResponse('');
                  setError('');
                  setValidationErrors([]);
                }}
              >
                Start Over
              </IonButton>
            </div>
          </IonCardContent>
        </IonCard>
      )}
    </div>
  );
};
