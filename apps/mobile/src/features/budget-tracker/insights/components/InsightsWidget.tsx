/**
 * InsightsWidget
 *
 * Displays AI-generated financial insights in a professional card layout.
 * Single Responsibility: Render financial insights with proper formatting.
 */

import React from 'react';
import {
  IonCard,
  IonCardContent,
  IonSpinner,
  IonText,
  IonIcon,
} from '@ionic/react';
import {
  alertCircleOutline,
  checkmarkCircleOutline,
  informationCircleOutline,
  trendingUpOutline,
  trendingDownOutline,
} from 'ionicons/icons';
import './InsightsWidget.scss';

interface InsightsWidgetProps {
  insights: string[];
  loading?: boolean;
  error?: string | null;
}

const getInsightIcon = (insight: string) => {
  const lowerInsight = insight.toLowerCase();

  if (lowerInsight.includes('deficit') || lowerInsight.includes('exceed') || lowerInsight.includes('critical')) {
    return { icon: alertCircleOutline, color: 'danger' };
  }

  if (lowerInsight.includes('savings') && lowerInsight.includes('-')) {
    return { icon: trendingDownOutline, color: 'warning' };
  }

  if (lowerInsight.includes('opportunity') || lowerInsight.includes('could') || lowerInsight.includes('might')) {
    return { icon: informationCircleOutline, color: 'primary' };
  }

  if (lowerInsight.includes('good') || lowerInsight.includes('strong') || lowerInsight.includes('healthy')) {
    return { icon: checkmarkCircleOutline, color: 'success' };
  }

  return { icon: trendingUpOutline, color: 'medium' };
};

export const InsightsWidget: React.FC<InsightsWidgetProps> = ({
  insights,
  loading = false,
  error = null,
}) => {
  if (loading) {
    return (
      <div className="insights-widget loading">
        <IonCard>
          <IonCardContent className="loading-state">
            <IonSpinner name="crescent" />
            <p>Analyzing your financial data...</p>
          </IonCardContent>
        </IonCard>
      </div>
    );
  }

  if (error) {
    return (
      <div className="insights-widget error">
        <IonCard color="danger">
          <IonCardContent>
            <IonText color="danger">
              <h3>Unable to load insights</h3>
              <p>{error}</p>
            </IonText>
          </IonCardContent>
        </IonCard>
      </div>
    );
  }

  if (insights.length === 0) {
    return (
      <div className="insights-widget empty">
        <IonCard>
          <IonCardContent className="empty-state">
            <IonIcon icon={informationCircleOutline} color="medium" className="empty-icon" />
            <h3>No insights available yet</h3>
            <p>Add some income and expense items to your budget to see AI-powered insights.</p>
          </IonCardContent>
        </IonCard>
      </div>
    );
  }

  return (
    <div className="insights-widget">
      <div className="insights-list">
        {insights.map((insight, index) => {
          const { icon, color } = getInsightIcon(insight);

          return (
            <IonCard key={index} className="insight-card">
              <IonCardContent>
                <div className="insight-content">
                  <div className="insight-icon-container">
                    <IonIcon icon={icon} color={color} className="insight-icon" />
                  </div>
                  <div className="insight-text">
                    <p>{insight}</p>
                  </div>
                </div>
              </IonCardContent>
            </IonCard>
          );
        })}
      </div>
    </div>
  );
};

export default InsightsWidget;
