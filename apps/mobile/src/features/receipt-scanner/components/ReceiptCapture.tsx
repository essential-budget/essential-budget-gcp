/**
 * Receipt Capture Component
 * 
 * Provides UI for capturing receipt images with:
 * - Camera capture button
 * - Gallery selection option
 * - Image quality feedback
 * - Preview before processing
 */

import React, { useState } from 'react';
import {
  IonButton,
  IonCard,
  IonCardContent,
  IonCardHeader,
  IonCardTitle,
  IonIcon,
  IonImg,
  IonItem,
  IonLabel,
  IonList,
  IonProgressBar,
  IonText,
  IonChip,
  IonAlert,
  IonSpinner,
  IonGrid,
  IonRow,
  IonCol
} from '@ionic/react';
import {
  camera,
  images,
  checkmarkCircle,
  warningOutline,
  closeCircle,
  refreshOutline
} from 'ionicons/icons';
import { cameraService, CaptureResult, ImageQualityError, PermissionError } from '../services/CameraService';

interface ReceiptCaptureProps {
  onCapture: (imageBase64: string, metadata?: CaptureResult) => void;
  onCancel?: () => void;
  showPreview?: boolean;
}

export const ReceiptCapture: React.FC<ReceiptCaptureProps> = ({
  onCapture,
  onCancel,
  showPreview = true
}) => {
  const [capturedImage, setCapturedImage] = useState<string | null>(null);
  const [captureResult, setCaptureResult] = useState<CaptureResult | null>(null);
  const [isCapturing, setIsCapturing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showPermissionAlert, setShowPermissionAlert] = useState(false);

  /**
   * Handle camera capture
   */
  const handleCameraCapture = async () => {
    setIsCapturing(true);
    setError(null);
    
    try {
      const result = await cameraService.captureAndOptimizeReceipt();
      
      if (showPreview) {
        setCapturedImage(result.original);
        setCaptureResult(result);
      } else {
        onCapture(result.original, result);
      }
    } catch (error) {
      if (error instanceof PermissionError) {
        setShowPermissionAlert(true);
      } else if (error instanceof ImageQualityError) {
        setError(error.message);
        // Still show the image if quality is low
        if (error.quality) {
          setCapturedImage(''); // Will need to retry
        }
      } else {
        setError('Failed to capture image. Please try again.');
      }
      console.error('Capture error:', error);
    } finally {
      setIsCapturing(false);
    }
  };

  /**
   * Handle gallery selection
   */
  const handleGallerySelect = async () => {
    setIsCapturing(true);
    setError(null);
    
    try {
      const base64Image = await cameraService.selectFromGallery();
      const quality = await cameraService.assessQuality(base64Image);
      
      const result: CaptureResult = {
        original: base64Image,
        quality,
        captureTime: 0,
        metadata: {
          size: cameraService['getImageSize'](base64Image),
          type: 'image/jpeg',
          timestamp: new Date().toISOString(),
          dimensions: quality.dimensions
        }
      };
      
      if (showPreview) {
        setCapturedImage(base64Image);
        setCaptureResult(result);
      } else {
        onCapture(base64Image, result);
      }
    } catch (error) {
      if (error instanceof PermissionError) {
        setShowPermissionAlert(true);
      } else {
        setError('Failed to select image. Please try again.');
      }
      console.error('Gallery selection error:', error);
    } finally {
      setIsCapturing(false);
    }
  };

  /**
   * Confirm captured image
   */
  const handleConfirm = () => {
    if (capturedImage && captureResult) {
      onCapture(capturedImage, captureResult);
    }
  };

  /**
   * Retry capture
   */
  const handleRetry = () => {
    setCapturedImage(null);
    setCaptureResult(null);
    setError(null);
  };

  /**
   * Get quality score color
   */
  const getQualityColor = (score: number): string => {
    if (score >= 0.8) return 'success';
    if (score >= 0.5) return 'warning';
    return 'danger';
  };

  /**
   * Render capture buttons
   */
  const renderCaptureButtons = () => (
    <IonGrid>
      <IonRow>
        <IonCol>
          <IonButton
            expand="block"
            size="large"
            onClick={handleCameraCapture}
            disabled={isCapturing}
          >
            <IonIcon slot="start" icon={camera} />
            Take Photo
          </IonButton>
        </IonCol>
      </IonRow>
      <IonRow>
        <IonCol>
          <IonButton
            expand="block"
            fill="outline"
            onClick={handleGallerySelect}
            disabled={isCapturing}
          >
            <IonIcon slot="start" icon={images} />
            Choose from Gallery
          </IonButton>
        </IonCol>
      </IonRow>
      {onCancel && (
        <IonRow>
          <IonCol>
            <IonButton
              expand="block"
              fill="clear"
              color="medium"
              onClick={onCancel}
              disabled={isCapturing}
            >
              Cancel
            </IonButton>
          </IonCol>
        </IonRow>
      )}
    </IonGrid>
  );

  /**
   * Render image preview
   */
  const renderPreview = () => {
    if (!capturedImage || !captureResult) return null;

    return (
      <IonCard>
        <IonCardHeader>
          <IonCardTitle>Receipt Preview</IonCardTitle>
        </IonCardHeader>
        <IonCardContent>
          <IonImg
            src={`data:image/jpeg;base64,${capturedImage}`}
            alt="Captured receipt"
            style={{ maxHeight: '400px', objectFit: 'contain' }}
          />
          
          {/* Quality Assessment */}
          <IonItem lines="none" className="ion-margin-top">
            <IonLabel>
              <h3>Image Quality</h3>
              <IonProgressBar
                value={captureResult.quality.score}
                color={getQualityColor(captureResult.quality.score)}
              />
              <p>{captureResult.quality.recommendation}</p>
            </IonLabel>
          </IonItem>

          {/* Quality Issues */}
          {captureResult.quality.issues.length > 0 && (
            <IonList>
              {captureResult.quality.issues.map((issue, index) => (
                <IonItem key={index} lines="none">
                  <IonIcon icon={warningOutline} slot="start" color="warning" />
                  <IonLabel>{issue}</IonLabel>
                </IonItem>
              ))}
            </IonList>
          )}

          {/* Image Details */}
          <div className="ion-padding-top">
            <IonChip color="primary">
              <IonLabel>
                {captureResult.quality.dimensions.width} x {captureResult.quality.dimensions.height}
              </IonLabel>
            </IonChip>
            <IonChip color="secondary">
              <IonLabel>
                {(captureResult.quality.fileSize / 1024).toFixed(0)} KB
              </IonLabel>
            </IonChip>
          </div>

          {/* Action Buttons */}
          <IonGrid className="ion-margin-top">
            <IonRow>
              <IonCol>
                <IonButton
                  expand="block"
                  onClick={handleConfirm}
                  disabled={captureResult.quality.score < 0.3}
                >
                  <IonIcon slot="start" icon={checkmarkCircle} />
                  Use This Image
                </IonButton>
              </IonCol>
            </IonRow>
            <IonRow>
              <IonCol>
                <IonButton
                  expand="block"
                  fill="outline"
                  onClick={handleRetry}
                >
                  <IonIcon slot="start" icon={refreshOutline} />
                  Retake Photo
                </IonButton>
              </IonCol>
            </IonRow>
          </IonGrid>
        </IonCardContent>
      </IonCard>
    );
  };

  return (
    <>
      {isCapturing && (
        <div className="ion-text-center ion-padding">
          <IonSpinner />
          <IonText>
            <p>Processing image...</p>
          </IonText>
        </div>
      )}

      {error && (
        <IonCard color="danger">
          <IonCardContent>
            <IonItem lines="none" color="danger">
              <IonIcon icon={closeCircle} slot="start" />
              <IonLabel>{error}</IonLabel>
            </IonItem>
          </IonCardContent>
        </IonCard>
      )}

      {!capturedImage && !isCapturing && renderCaptureButtons()}
      {capturedImage && showPreview && renderPreview()}

      {/* Permission Alert */}
      <IonAlert
        isOpen={showPermissionAlert}
        onDidDismiss={() => setShowPermissionAlert(false)}
        header="Camera Permission Required"
        message="Please enable camera permissions in your device settings to scan receipts."
        buttons={[
          {
            text: 'OK',
            role: 'confirm'
          }
        ]}
      />
    </>
  );
};