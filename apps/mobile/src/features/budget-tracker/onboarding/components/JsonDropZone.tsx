import React, { useState, useRef } from 'react';
import {
  IonCard,
  IonCardHeader,
  IonCardTitle,
  IonCardContent,
  IonButton,
  IonTextarea,
  IonItem,
  IonLabel,
  IonIcon,
  IonAlert,
  IonList,
} from '@ionic/react';
import { cloudUpload, warning, checkmarkCircle } from 'ionicons/icons';
import {
  AIResponseValidator,
  ValidationResult,
} from '../services/AIResponseValidator';
import { PromptService } from '../services/PromptService';
import type { AIResponse } from '../services/AIResponseValidator';

interface JsonDropZoneProps {
  prompt: string;
  onComplete: (data: AIResponse) => void;
  onBack: () => void;
}

const JsonDropZone: React.FC<JsonDropZoneProps> = ({
  prompt,
  onComplete,
  onBack,
}) => {
  const [jsonInput, setJsonInput] = useState<string>('');
  const [validation, setValidation] = useState<ValidationResult | null>(null);
  const [showAlert, setShowAlert] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleValidateJson = () => {
    // Try to extract JSON from the input
    const extractedJson = PromptService.extractJsonFromResponse(jsonInput);

    if (!extractedJson) {
      setValidation({
        isValid: false,
        errors: [
          'Could not find valid JSON in the response. Make sure to copy the entire AI response.',
        ],
        warnings: [],
      });
      return;
    }

    // Validate the extracted JSON
    const result = AIResponseValidator.validateAIResponse(extractedJson);
    setValidation(result);

    if (result.isValid && result.data) {
      // Sanitize and proceed
      const sanitized = AIResponseValidator.sanitizeResponse(result.data);
      onComplete(sanitized);
    }
  };

  const handleFileUpload = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onload = (e) => {
        const content = e.target?.result as string;
        setJsonInput(content);
      };
      reader.readAsText(file);
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);

    const file = e.dataTransfer.files[0];
    if (file && file.type === 'application/json') {
      const reader = new FileReader();
      reader.onload = (event) => {
        const content = event.target?.result as string;
        setJsonInput(content);
      };
      reader.readAsText(file);
    }
  };

  return (
    <div className="json-drop-zone">
      <IonCard>
        <IonCardHeader>
          <IonCardTitle>Paste AI Response</IonCardTitle>
        </IonCardHeader>
        <IonCardContent>
          <div className="instructions">
            <h3>Instructions:</h3>
            <ol>
              <li>Open your AI assistant in a new tab:
                <ul style={{ marginTop: '0.5rem', marginBottom: '0.5rem' }}>
                  <li><strong>Gemini 2.5 Pro</strong> (subscription required) - Best performance</li>
                  <li><strong>Claude Opus 4.1</strong> (free) - Excellent accuracy</li>
                </ul>
              </li>
              <li>Paste the prompt you copied</li>
              <li>Copy the AI's complete response</li>
              <li>Paste it below</li>
            </ol>
          </div>

          <div
            className={`drop-area ${isDragging ? 'dragging' : ''}`}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
          >
            <IonItem lines="none">
              <IonLabel>
                <IonTextarea
                  placeholder="Paste the AI response here (including any JSON)..."
                  value={jsonInput}
                  onIonInput={(e) => setJsonInput(e.detail.value!)}
                  rows={10}
                  className="json-input"
                />
              </IonLabel>
            </IonItem>

            <div className="upload-area">
              <IonIcon icon={cloudUpload} size="large" color="medium" />
              <p>Or drag and drop a JSON file here</p>
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,application/json"
                onChange={handleFileUpload}
                style={{ display: 'none' }}
              />
              <IonButton
                fill="clear"
                size="small"
                onClick={() => fileInputRef.current?.click()}
              >
                Browse Files
              </IonButton>
            </div>
          </div>

          {validation && (
            <div className="validation-results">
              {validation.isValid ? (
                <div className="success-message">
                  <IonIcon icon={checkmarkCircle} color="success" />
                  <span>Valid budget data detected!</span>
                </div>
              ) : (
                <div className="error-message">
                  <IonIcon icon={warning} color="danger" />
                  <span>Validation Issues:</span>
                  <IonList>
                    {validation.errors.map((error, index) => (
                      <IonItem key={index} lines="none">
                        <IonLabel className="error-text">{error}</IonLabel>
                      </IonItem>
                    ))}
                  </IonList>
                </div>
              )}

              {validation.warnings.length > 0 && (
                <div className="warning-message">
                  <span>Warnings:</span>
                  <IonList>
                    {validation.warnings.map((warning, index) => (
                      <IonItem key={index} lines="none">
                        <IonLabel className="warning-text">{warning}</IonLabel>
                      </IonItem>
                    ))}
                  </IonList>
                </div>
              )}
            </div>
          )}

          <div className="button-group">
            <IonButton
              expand="block"
              onClick={handleValidateJson}
              disabled={!jsonInput.trim()}
              color="primary"
            >
              Validate & Continue
            </IonButton>
            <IonButton fill="clear" onClick={onBack}>
              Back
            </IonButton>
            <IonButton fill="clear" onClick={() => setShowAlert(true)}>
              Need the prompt again?
            </IonButton>
          </div>
        </IonCardContent>
      </IonCard>

      <IonAlert
        isOpen={showAlert}
        onDidDismiss={() => setShowAlert(false)}
        header="AI Prompt"
        message={prompt}
        buttons={[
          {
            text: 'Copy',
            handler: () => {
              navigator.clipboard.writeText(prompt);
              // Clear the input field when copying prompt (likely for error correction)
              setJsonInput('');
              setValidation(null);
              return true;
            },
          },
          {
            text: 'Close',
            role: 'cancel',
          },
        ]}
      />
    </div>
  );
};

export default JsonDropZone;
