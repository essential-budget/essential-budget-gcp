/**
 * Export Controls Component
 *
 * Provides export functionality for market intelligence data.
 * Supports multiple formats and filtering options.
 */

import React, { useState } from 'react';
import {
  IonButton,
  IonIcon,
  IonSelect,
  IonSelectOption,
  IonCheckbox,
  IonLabel,
  IonItem,
  IonList,
  IonGrid,
  IonRow,
  IonCol,
  IonSpinner,
} from '@ionic/react';
import { downloadOutline, documentTextOutline, codeSlashOutline, documentOutline } from 'ionicons/icons';
import type { ExportOptions } from '../types';

interface ExportControlsProps {
  onExport: (options: ExportOptions) => Promise<void>;
  timeRange?: string;
}

const ExportControls: React.FC<ExportControlsProps> = ({ onExport, timeRange }) => {
  const [format, setFormat] = useState<'csv' | 'json' | 'report'>('csv');
  const [includeAnalysis, setIncludeAnalysis] = useState(true);
  const [includeBrandMentions, setIncludeBrandMentions] = useState(true);
  const [includeCompetitors, setIncludeCompetitors] = useState(true);
  const [isExporting, setIsExporting] = useState(false);

  const handleExport = async () => {
    setIsExporting(true);
    try {
      await onExport({
        format,
        timeRange,
        filters: {
          includeAnalysis,
          includeBrandMentions,
          includeCompetitors,
        },
      });
    } catch (error) {
      console.error('Export failed:', error);
    } finally {
      setIsExporting(false);
    }
  };

  const getFormatIcon = () => {
    switch (format) {
      case 'csv':
        return documentTextOutline;
      case 'json':
        return codeSlashOutline;
      case 'report':
        return documentOutline;
      default:
        return downloadOutline;
    }
  };

  const getFormatDescription = () => {
    switch (format) {
      case 'csv':
        return 'Spreadsheet-compatible format for data analysis';
      case 'json':
        return 'Structured data format for programmatic access';
      case 'report':
        return 'Formatted markdown report with insights and recommendations';
      default:
        return '';
    }
  };

  return (
    <div className="export-controls">
      <IonGrid>
        <IonRow>
          <IonCol size="12" sizeMd="6">
            <IonItem>
              <IonLabel>Export Format</IonLabel>
              <IonSelect
                value={format}
                onIonChange={(e) => setFormat(e.detail.value)}
                interface="popover"
              >
                <IonSelectOption value="csv">CSV (Excel)</IonSelectOption>
                <IonSelectOption value="json">JSON</IonSelectOption>
                <IonSelectOption value="report">Markdown Report</IonSelectOption>
              </IonSelect>
            </IonItem>
            <p className="format-description">{getFormatDescription()}</p>
          </IonCol>

          <IonCol size="12" sizeMd="6">
            <h4>Include in Export:</h4>
            <IonList>
              <IonItem lines="none">
                <IonCheckbox
                  checked={includeAnalysis}
                  onIonChange={(e) => setIncludeAnalysis(e.detail.checked)}
                  slot="start"
                />
                <IonLabel>AI Analysis & Insights</IonLabel>
              </IonItem>
              <IonItem lines="none">
                <IonCheckbox
                  checked={includeBrandMentions}
                  onIonChange={(e) => setIncludeBrandMentions(e.detail.checked)}
                  slot="start"
                />
                <IonLabel>Brand Mentions</IonLabel>
              </IonItem>
              <IonItem lines="none">
                <IonCheckbox
                  checked={includeCompetitors}
                  onIonChange={(e) => setIncludeCompetitors(e.detail.checked)}
                  slot="start"
                />
                <IonLabel>Competitor Data</IonLabel>
              </IonItem>
            </IonList>
          </IonCol>
        </IonRow>

        <IonRow>
          <IonCol>
            <IonButton
              expand="block"
              onClick={handleExport}
              disabled={isExporting}
            >
              {isExporting ? (
                <>
                  <IonSpinner name="crescent" />
                  <span style={{ marginLeft: '8px' }}>Exporting...</span>
                </>
              ) : (
                <>
                  <IonIcon icon={getFormatIcon()} slot="start" />
                  Export as {format.toUpperCase()}
                </>
              )}
            </IonButton>
          </IonCol>
        </IonRow>
      </IonGrid>
    </div>
  );
};

export default ExportControls;