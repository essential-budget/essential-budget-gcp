import React, { useRef } from 'react';
import {
  IonText,
  IonButton,
  IonItem,
  IonLabel,
  IonInput,
  IonSelect,
  IonSelectOption,
  IonList,
  IonNote,
} from '@ionic/react';
import { Icon } from '@/core/components/Icon';
import {
  cloudUploadOutline,
  addCircleOutline,
  closeCircleOutline,
} from 'ionicons/icons';
import FormError from '@/core/components/FormError';

interface FileUploadAreaProps {
  fileNames: string[];
  fileSizes: { [fileName: string]: number };
  accountNames: { [fileName: string]: string };
  budgetAccounts?: any[];
  mode: 'budget' | 'accounts' | 'planner';
  useIntegratedAI: boolean;
  userIsPremium: boolean;
  isDragging: boolean;
  error?: string;
  onFileSelect: (files: FileList | File[], append: boolean) => void;
  onRemoveFile: (fileName: string) => void;
  onAccountNameChange: (fileName: string, value: string) => void;
  onDragOver: (e: React.DragEvent) => void;
  onDragLeave: (e: React.DragEvent) => void;
  onDrop: (e: React.DragEvent) => void;
}

export const FileUploadArea: React.FC<FileUploadAreaProps> = ({
  fileNames,
  fileSizes,
  accountNames,
  budgetAccounts,
  mode,
  useIntegratedAI,
  userIsPremium,
  isDragging,
  error,
  onFileSelect,
  onRemoveFile,
  onAccountNameChange,
  onDragOver,
  onDragLeave,
  onDrop,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const formatFileSize = (bytes: number): string => {
    if (bytes < 1024) return `${bytes} B`;
    const kb = bytes / 1024;
    if (kb < 1024) return `${kb.toFixed(1)} KB`;
    const mb = kb / 1024;
    return `${mb.toFixed(1)} MB`;
  };

  const handleChooseFile = () => {
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
    fileInputRef.current?.click();
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (files && files.length > 0) {
      const shouldAppend = fileNames.length > 0;
      onFileSelect(files, shouldAppend);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      handleChooseFile();
    }
  };

  // The 600KB combined cap is enforced only when Integrated AI is actually in
  // use, which needs the toggle AND Premium (see useFileHandling's
  // `usingIntegratedAI`). Showing the remaining budget off the toggle alone
  // told free users about a limit that does not apply to them.
  const showsCombinedBudget = useIntegratedAI && userIsPremium;

  return (
    <>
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
          <IonNote
            style={{
              color: 'var(--ion-color-medium)',
            }}
          >
            {mode === 'budget' || mode === 'accounts'
              ? 'Include 3 or more months of transactions so that AI can identify recurring income and expenses.'
              : "Include the last 30 days of transactions or more if you haven't synced recently."}
          </IonNote>
          <IonList style={{ padding: 0, marginTop: '8px' }}>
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
                  <div style={{ flex: '1', minWidth: 0 }}>
                    <IonText
                      style={{
                        fontSize: '14px',
                        color: 'var(--ion-text-color)',
                        display: 'block',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {fileName}
                    </IonText>
                    <IonText
                      style={{
                        fontSize: '12px',
                        color: 'var(--ion-color-medium)',
                        display: 'block',
                      }}
                    >
                      {formatFileSize(fileSizes[fileName] || 0)}
                    </IonText>
                  </div>
                  {mode === 'planner' &&
                  budgetAccounts &&
                  budgetAccounts.length > 0 ? (
                    <IonSelect
                      value={accountNames[fileName] || budgetAccounts[0].id}
                      onIonChange={(e) => {
                        onAccountNameChange(fileName, e.detail.value);
                      }}
                      interface="alert"
                      interfaceOptions={{ header: 'Select Account' }}
                      style={{
                        maxWidth: '200px',
                        '--padding-start': '8px',
                        '--padding-end': '8px',
                        fontSize: '14px',
                        borderBottom: '1px solid var(--ion-color-medium)',
                      }}
                    >
                      {budgetAccounts.map((account: any) => (
                        <IonSelectOption key={account.id} value={account.id}>
                          {account.nm}
                        </IonSelectOption>
                      ))}
                    </IonSelect>
                  ) : (
                    <IonInput
                      value={accountNames[fileName] || ''}
                      onIonInput={(e) => {
                        onAccountNameChange(fileName, e.detail.value || '');
                      }}
                      placeholder="Account name (required)"
                      required
                      style={{
                        maxWidth: '200px',
                        '--padding-start': '8px',
                        '--padding-end': '8px',
                        fontSize: '14px',
                        borderBottom: `1px solid ${
                          !accountNames[fileName] ||
                          !accountNames[fileName].trim()
                            ? 'var(--ion-color-danger)'
                            : 'var(--ion-color-medium)'
                        }`,
                      }}
                    />
                  )}
                  <IonButton
                    fill="clear"
                    size="small"
                    onClick={() => onRemoveFile(fileName)}
                    style={{
                      '--padding-start': '4px',
                      '--padding-end': '4px',
                      minHeight: '24px',
                    }}
                  >
                    <Icon
                      ionIcon={closeCircleOutline}
                      size="20px"
                      color="var(--ion-color-medium)"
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
        <>
          <div
            className={`file-upload-area ${isDragging ? 'dragging' : ''} ${fileNames.length > 0 ? 'compact' : ''}`}
            role="button"
            tabIndex={0}
            aria-label={
              fileNames.length === 0
                ? 'Upload bank transaction files. Press Enter or Space to choose files.'
                : `Add more files. ${3 - fileNames.length} remaining. Press Enter or Space to choose files.`
            }
            onDragOver={onDragOver}
            onDragLeave={onDragLeave}
            onDrop={onDrop}
            onClick={handleChooseFile}
            onKeyDown={handleKeyDown}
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
              marginBottom: '8px',
              outline: 'none',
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
                <Icon
                  ionIcon={cloudUploadOutline}
                  size="48px"
                  color="var(--ion-color-medium)"
                  style={{
                    marginBottom: '16px',
                  }}
                />
                <IonText>
                  <h3 style={{ margin: '0 0 8px 0' }}>
                    Drop bank transaction files here
                  </h3>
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
                    Max 200KB per file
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
                <Icon
                  ionIcon={addCircleOutline}
                  size="32px"
                  color="var(--ion-color-medium)"
                />
                <IonText color="medium">
                  <p style={{ margin: 0, fontSize: '14px' }}>
                    Add more files ({3 - fileNames.length} remaining)
                  </p>
                  {showsCombinedBudget && (
                    <p
                      style={{
                        margin: '4px 0 0 0',
                        fontSize: '12px',
                      }}
                    >
                      Max 200KB each •{' '}
                      {Math.round(
                        600 -
                          Object.values(fileSizes).reduce(
                            (sum, size) => sum + size / 1024,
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
        </>
      )}

      {/* Display file upload error */}
      {error && <FormError message={error} show={true} />}
    </>
  );
};
