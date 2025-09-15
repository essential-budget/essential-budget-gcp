import React, { useState, useRef } from 'react';
import {
  IonModal,
  IonHeader,
  IonToolbar,
  IonTitle,
  IonContent,
  IonButton,
  IonButtons,
  IonIcon,
  IonItem,
  IonLabel,
  IonTextarea,
  IonSpinner,
  IonText,
  IonCard,
  IonCardContent,
  IonCardHeader,
  IonCardTitle,
  useIonToast,
} from '@ionic/react';
import { close, cloudUpload, document, clipboard } from 'ionicons/icons';
import { Item } from '../../types';

interface PlannerItemEvent {
  pos: number;
  itemId: string;
  itemName: string;
  bnk?: string;
  amount: number;
  date: string;
  frequency: string;
  isResolved: boolean;
}

interface Transaction {
  date: string;
  description: string;
  amount: number;
  type?: 'debit' | 'credit';
}

interface ItemResolution {
  itemId: string;
  eventPos: number;
  transactionIndex: number;
  confidence: number;
  matchReason: 'exact_name' | 'bank_name' | 'amount_date' | 'fuzzy';
  discrepancies?: Array<{
    type: 'amount' | 'date' | 'frequency';
    expected: string | number;
    actual: string | number;
    variance: string;
    severity: 'low' | 'medium' | 'high';
    suggestion: string;
  }>;
}

interface TransactionImporterProps {
  isOpen: boolean;
  onClose: () => void;
  budgetItems: Item[];
  plannerEvents: PlannerItemEvent[];
  onTransactionsAnalyzed: (transactions: Transaction[], matches: ItemResolution[]) => void;
}

const TransactionImporter: React.FC<TransactionImporterProps> = ({
  isOpen,
  onClose,
  budgetItems,
  plannerEvents,
  onTransactionsAnalyzed,
}) => {
  const [presentToast] = useIonToast();
  const [textInput, setTextInput] = useState('');
  const [isProcessing, setIsProcessing] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFileSelect = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    // Check file size (5MB limit)
    if (file.size > 5 * 1024 * 1024) {
      await presentToast({
        message: 'File too large. Maximum size is 5MB',
        color: 'danger',
        duration: 3000,
      });
      return;
    }

    // Check file type
    const validTypes = ['application/pdf', 'image/jpeg', 'image/png', 'text/csv', 'text/plain'];
    if (!validTypes.includes(file.type)) {
      await presentToast({
        message: 'Invalid file type. Please upload PDF, image, CSV, or text file',
        color: 'danger',
        duration: 3000,
      });
      return;
    }

    await processFile(file);
  };

  const processFile = async (file: File) => {
    setIsProcessing(true);
    
    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('budgetItems', JSON.stringify(budgetItems.map(item => ({
        id: item.id,
        name: item.nm,
        bnk: item.bnk,
        amount: item.sch?.[0]?.amt || 0,
        frequency: item.sch?.[0]?.weekly ? 'weekly' : 'monthly',
      }))));
      formData.append('plannerEvents', JSON.stringify(plannerEvents));

      const response = await fetch('/api/transactions/analyze', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${await getAuthToken()}`,
        },
        body: formData,
      });

      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || 'Failed to analyze transactions');
      }

      const result = await response.json();
      onTransactionsAnalyzed(result.transactions || [], result.matches || []);
      onClose();
    } catch (error) {
      console.error('Error processing file:', error);
      await presentToast({
        message: error instanceof Error ? error.message : 'Failed to process file',
        color: 'danger',
        duration: 3000,
      });
    } finally {
      setIsProcessing(false);
      // Clear file input
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleTextSubmit = async () => {
    if (!textInput.trim()) {
      await presentToast({
        message: 'Please enter transaction data',
        color: 'warning',
        duration: 2000,
      });
      return;
    }

    setIsProcessing(true);
    
    try {
      const formData = new FormData();
      formData.append('text', textInput);
      formData.append('budgetItems', JSON.stringify(budgetItems.map(item => ({
        id: item.id,
        name: item.nm,
        bnk: item.bnk,
        amount: item.sch?.[0]?.amt || 0,
        frequency: item.sch?.[0]?.weekly ? 'weekly' : 'monthly',
      }))));
      formData.append('plannerEvents', JSON.stringify(plannerEvents));

      const response = await fetch('/api/transactions/analyze', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${await getAuthToken()}`,
        },
        body: formData,
      });

      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || 'Failed to analyze transactions');
      }

      const result = await response.json();
      onTransactionsAnalyzed(result.transactions || [], result.matches || []);
      onClose();
    } catch (error) {
      console.error('Error processing text:', error);
      await presentToast({
        message: error instanceof Error ? error.message : 'Failed to process transactions',
        color: 'danger',
        duration: 3000,
      });
    } finally {
      setIsProcessing(false);
    }
  };

  const getAuthToken = async (): Promise<string> => {
    // This would get the Firebase auth token
    // For now, returning empty string as placeholder
    return '';
  };

  return (
    <IonModal isOpen={isOpen} onDidDismiss={onClose}>
      <IonHeader>
        <IonToolbar>
          <IonTitle>Import Bank Transactions</IonTitle>
          <IonButtons slot="end">
            <IonButton onClick={onClose}>
              <IonIcon icon={close} />
            </IonButton>
          </IonButtons>
        </IonToolbar>
      </IonHeader>
      
      <IonContent className="ion-padding">
        <IonCard>
          <IonCardHeader>
            <IonCardTitle>Upload Bank Statement</IonCardTitle>
          </IonCardHeader>
          <IonCardContent>
            <IonText color="medium">
              <p>Upload a PDF or image of your bank statement, or a CSV export from your bank.</p>
            </IonText>
            
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,.jpg,.jpeg,.png,.csv,.txt"
              onChange={handleFileSelect}
              style={{ display: 'none' }}
            />
            
            <IonButton
              expand="block"
              onClick={() => fileInputRef.current?.click()}
              disabled={isProcessing}
            >
              <IonIcon icon={cloudUpload} slot="start" />
              Choose File
            </IonButton>
          </IonCardContent>
        </IonCard>

        <IonCard>
          <IonCardHeader>
            <IonCardTitle>Or Paste Transactions</IonCardTitle>
          </IonCardHeader>
          <IonCardContent>
            <IonText color="medium">
              <p>Copy transactions from your online banking and paste them here.</p>
            </IonText>
            
            <IonItem>
              <IonLabel position="stacked">Transaction Data</IonLabel>
              <IonTextarea
                value={textInput}
                onIonInput={(e) => setTextInput(e.detail.value!)}
                placeholder="Date, Description, Amount&#10;01/15/2024, STREAMING-SVC, -15.99&#10;01/14/2024, SHOPPING-PRIME, -14.99"
                rows={8}
                disabled={isProcessing}
              />
            </IonItem>
            
            <IonButton
              expand="block"
              onClick={handleTextSubmit}
              disabled={isProcessing || !textInput.trim()}
            >
              <IonIcon icon={clipboard} slot="start" />
              Analyze Transactions
            </IonButton>
          </IonCardContent>
        </IonCard>

        {isProcessing && (
          <div style={{ 
            display: 'flex', 
            flexDirection: 'column', 
            alignItems: 'center', 
            padding: '20px' 
          }}>
            <IonSpinner />
            <IonText color="medium" style={{ marginTop: '10px' }}>
              <p>Analyzing transactions...</p>
            </IonText>
          </div>
        )}

        <IonCard color="light">
          <IonCardContent>
            <IonText color="medium">
              <p style={{ fontSize: '0.9em' }}>
                <strong>Privacy Note:</strong> Your transaction data is processed securely and is never stored. 
                All data is deleted immediately after analysis.
              </p>
            </IonText>
          </IonCardContent>
        </IonCard>
      </IonContent>
    </IonModal>
  );
};

export default TransactionImporter;