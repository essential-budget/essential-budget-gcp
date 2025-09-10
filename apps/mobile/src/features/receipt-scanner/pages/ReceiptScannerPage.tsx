/**
 * Receipt Scanner Page
 * 
 * Main page for receipt scanning functionality
 * Handles the complete flow from capture to saving
 */

import React, { useState } from 'react';
import {
  IonContent,
  IonHeader,
  IonPage,
  IonTitle,
  IonToolbar,
  IonButtons,
  IonBackButton,
  IonButton,
  IonIcon,
  IonCard,
  IonCardContent,
  IonCardHeader,
  IonCardTitle,
  IonItem,
  IonLabel,
  IonList,
  IonText,
  IonProgressBar,
  IonChip,
  IonSpinner,
  IonToast,
  IonGrid,
  IonRow,
  IonCol,
  IonSegment,
  IonSegmentButton
} from '@ionic/react';
import {
  saveOutline,
  trashOutline,
  createOutline,
  checkmarkCircle,
  helpCircleOutline
} from 'ionicons/icons';
import { useHistory } from 'react-router-dom';
import { ReceiptCapture } from '../components/ReceiptCapture';
import { receiptScanner, Receipt } from '../services/ReceiptScannerService';
import { CaptureResult } from '../services/CameraService';
import { featureGate } from '@/features/legal-compliance/services/FeatureGate';
import { consentManager } from '@/features/legal-compliance/services/ConsentManager';
import { AIDisclaimer } from '@/features/legal-compliance/components/AIDisclaimer';

type ScanStep = 'capture' | 'processing' | 'review' | 'complete';

export const ReceiptScannerPage: React.FC = () => {
  const history = useHistory();
  const [currentStep, setCurrentStep] = useState<ScanStep>('capture');
  const [capturedImage, setCapturedImage] = useState<string | null>(null);
  const [captureMetadata, setCaptureMetadata] = useState<CaptureResult | null>(null);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showToast, setShowToast] = useState(false);
  const [toastMessage, setToastMessage] = useState('');
  const [showAIDisclaimer, setShowAIDisclaimer] = useState(false);

  /**
   * Handle image capture
   */
  const handleImageCapture = async (imageBase64: string, metadata?: CaptureResult) => {
    setCapturedImage(imageBase64);
    setCaptureMetadata(metadata || null);
    
    // Check if user has premium features
    const isPremium = await featureGate.checkFeature('receipt-ai-parsing');
    
    if (!isPremium) {
      setShowAIDisclaimer(true);
      setToastMessage('AI receipt parsing is a premium feature. Showing extracted text only.');
      setShowToast(true);
    }
    
    // Move to processing step
    setCurrentStep('processing');
    processReceipt(imageBase64);
  };

  /**
   * Process the captured receipt
   */
  const processReceipt = async (imageBase64: string) => {
    setIsProcessing(true);
    setError(null);
    
    try {
      // Record consent for AI processing
      await consentManager.recordConsent(
        'receipt-ocr',
        'Receipt OCR Processing',
        true
      );
      
      // Check if premium user for AI parsing
      const isPremium = await featureGate.checkFeature('receipt-ai-parsing');
      
      if (isPremium) {
        // Full AI-powered receipt scanning
        const scannedReceipt = await receiptScanner.scanReceipt(imageBase64, {
          shareAnonymously: false, // User can opt-in later
          reasoningLevel: 'medium'
        });
        
        setReceipt(scannedReceipt);
        setCurrentStep('review');
      } else {
        // Free tier - OCR text extraction only
        const extractedText = await receiptScanner.extractReceiptText(imageBase64);
        
        // Create a basic receipt structure with extracted text
        const basicReceipt: Receipt = {
          id: Date.now().toString(),
          merchant: {
            name: 'Unknown Store',
            category: 'general'
          },
          transaction: {
            date: new Date().toISOString(),
            total: 0
          },
          items: [],
          imageUrl: imageBase64,
          confidence: 0.5,
          createdAt: new Date()
        };
        
        setReceipt(basicReceipt);
        setToastMessage('Text extracted. Upgrade to premium for full receipt parsing.');
        setShowToast(true);
        setCurrentStep('review');
      }
    } catch (error) {
      console.error('Receipt processing failed:', error);
      setError('Failed to process receipt. Please try again.');
      setCurrentStep('capture');
    } finally {
      setIsProcessing(false);
    }
  };

  /**
   * Save the receipt
   */
  const handleSaveReceipt = async () => {
    if (!receipt) return;
    
    try {
      // Here we would save to Firebase
      // For now, just show success
      setToastMessage('Receipt saved successfully!');
      setShowToast(true);
      setCurrentStep('complete');
      
      // Navigate back after a delay
      setTimeout(() => {
        history.goBack();
      }, 2000);
    } catch (error) {
      console.error('Failed to save receipt:', error);
      setError('Failed to save receipt. Please try again.');
    }
  };

  /**
   * Reset and start over
   */
  const handleReset = () => {
    setCurrentStep('capture');
    setCapturedImage(null);
    setCaptureMetadata(null);
    setReceipt(null);
    setError(null);
  };

  /**
   * Render step indicator
   */
  const renderStepIndicator = () => (
    <IonSegment value={currentStep} disabled>
      <IonSegmentButton value="capture">
        <IonLabel>Capture</IonLabel>
      </IonSegmentButton>
      <IonSegmentButton value="processing">
        <IonLabel>Process</IonLabel>
      </IonSegmentButton>
      <IonSegmentButton value="review">
        <IonLabel>Review</IonLabel>
      </IonSegmentButton>
      <IonSegmentButton value="complete">
        <IonLabel>Complete</IonLabel>
      </IonSegmentButton>
    </IonSegment>
  );

  /**
   * Render processing step
   */
  const renderProcessing = () => (
    <IonCard>
      <IonCardHeader>
        <IonCardTitle>Processing Receipt</IonCardTitle>
      </IonCardHeader>
      <IonCardContent className="ion-text-center">
        <IonSpinner name="crescent" />
        <IonText>
          <p>Extracting text from receipt...</p>
          <p className="ion-text-wrap">
            <small>This may take a few seconds</small>
          </p>
        </IonText>
      </IonCardContent>
    </IonCard>
  );

  /**
   * Render review step
   */
  const renderReview = () => {
    if (!receipt) return null;
    
    return (
      <>
        <IonCard>
          <IonCardHeader>
            <IonCardTitle>Receipt Details</IonCardTitle>
            <IonChip color={receipt.confidence > 0.8 ? 'success' : 'warning'}>
              <IonLabel>
                {(receipt.confidence * 100).toFixed(0)}% Confidence
              </IonLabel>
            </IonChip>
          </IonCardHeader>
          <IonCardContent>
            <IonList>
              <IonItem>
                <IonLabel>
                  <h3>Store</h3>
                  <p>{receipt.merchant.name}</p>
                </IonLabel>
                <IonButton fill="clear" slot="end">
                  <IonIcon icon={createOutline} />
                </IonButton>
              </IonItem>
              
              <IonItem>
                <IonLabel>
                  <h3>Date</h3>
                  <p>{new Date(receipt.transaction.date).toLocaleDateString()}</p>
                </IonLabel>
                <IonButton fill="clear" slot="end">
                  <IonIcon icon={createOutline} />
                </IonButton>
              </IonItem>
              
              <IonItem>
                <IonLabel>
                  <h3>Total</h3>
                  <p className="ion-text-wrap">
                    <strong>${receipt.transaction.total.toFixed(2)}</strong>
                  </p>
                </IonLabel>
                <IonButton fill="clear" slot="end">
                  <IonIcon icon={createOutline} />
                </IonButton>
              </IonItem>
              
              <IonItem>
                <IonLabel>
                  <h3>Items</h3>
                  <p>{receipt.items.length} items detected</p>
                </IonLabel>
              </IonItem>
            </IonList>

            {receipt.items.length > 0 && (
              <>
                <IonText>
                  <h4>Receipt Items</h4>
                </IonText>
                <IonList>
                  {receipt.items.slice(0, 5).map((item, index) => (
                    <IonItem key={index}>
                      <IonLabel>
                        <p>{item.name}</p>
                      </IonLabel>
                      <IonLabel slot="end" className="ion-text-end">
                        ${item.price.toFixed(2)}
                      </IonLabel>
                    </IonItem>
                  ))}
                  {receipt.items.length > 5 && (
                    <IonItem>
                      <IonLabel>
                        <p className="ion-text-wrap">
                          <small>... and {receipt.items.length - 5} more items</small>
                        </p>
                      </IonLabel>
                    </IonItem>
                  )}
                </IonList>
              </>
            )}

            <IonGrid className="ion-margin-top">
              <IonRow>
                <IonCol>
                  <IonButton expand="block" onClick={handleSaveReceipt}>
                    <IonIcon slot="start" icon={saveOutline} />
                    Save Receipt
                  </IonButton>
                </IonCol>
              </IonRow>
              <IonRow>
                <IonCol>
                  <IonButton expand="block" fill="outline" color="danger" onClick={handleReset}>
                    <IonIcon slot="start" icon={trashOutline} />
                    Discard & Retry
                  </IonButton>
                </IonCol>
              </IonRow>
            </IonGrid>
          </IonCardContent>
        </IonCard>

        {capturedImage && (
          <IonCard>
            <IonCardHeader>
              <IonCardTitle>Original Receipt</IonCardTitle>
            </IonCardHeader>
            <IonCardContent>
              <img
                src={`data:image/jpeg;base64,${capturedImage}`}
                alt="Receipt"
                style={{ width: '100%', maxHeight: '300px', objectFit: 'contain' }}
              />
            </IonCardContent>
          </IonCard>
        )}
      </>
    );
  };

  /**
   * Render complete step
   */
  const renderComplete = () => (
    <IonCard>
      <IonCardContent className="ion-text-center ion-padding">
        <IonIcon
          icon={checkmarkCircle}
          style={{ fontSize: '64px' }}
          color="success"
        />
        <IonText>
          <h2>Receipt Saved!</h2>
          <p>Your receipt has been saved successfully.</p>
        </IonText>
      </IonCardContent>
    </IonCard>
  );

  return (
    <IonPage>
      <IonHeader>
        <IonToolbar>
          <IonButtons slot="start">
            <IonBackButton defaultHref="/tracker" />
          </IonButtons>
          <IonTitle>Scan Receipt</IonTitle>
          <IonButtons slot="end">
            <IonButton>
              <IonIcon icon={helpCircleOutline} />
            </IonButton>
          </IonButtons>
        </IonToolbar>
      </IonHeader>
      
      <IonContent className="ion-padding">
        {renderStepIndicator()}
        
        <div className="ion-margin-top">
          {error && (
            <IonCard color="danger">
              <IonCardContent>
                <IonText color="danger">
                  <p>{error}</p>
                </IonText>
              </IonCardContent>
            </IonCard>
          )}
          
          {currentStep === 'capture' && (
            <ReceiptCapture
              onCapture={handleImageCapture}
              showPreview={true}
            />
          )}
          
          {currentStep === 'processing' && renderProcessing()}
          {currentStep === 'review' && renderReview()}
          {currentStep === 'complete' && renderComplete()}
        </div>

        {showAIDisclaimer && (
          <AIDisclaimer
            isOpen={showAIDisclaimer}
            onDismiss={() => setShowAIDisclaimer(false)}
            featureName="AI Receipt Parsing"
            disclaimer="This feature uses AI to automatically extract and categorize receipt information."
          />
        )}

        <IonToast
          isOpen={showToast}
          onDidDismiss={() => setShowToast(false)}
          message={toastMessage}
          duration={3000}
          position="bottom"
        />
      </IonContent>
    </IonPage>
  );
};