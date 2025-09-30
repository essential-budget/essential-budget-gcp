/**
 * Drilldown View Page
 *
 * Displays detailed source content when drilling down from aggregate charts.
 * Provides direct links to original content and detailed analysis.
 */

import React from 'react';
import { useLocation, useHistory } from 'react-router-dom';
import {
  IonPage,
  IonHeader,
  IonToolbar,
  IonTitle,
  IonContent,
  IonCard,
  IonCardHeader,
  IonCardTitle,
  IonCardSubtitle,
  IonCardContent,
  IonGrid,
  IonRow,
  IonCol,
  IonButton,
  IonIcon,
  IonBadge,
  IonButtons,
  IonList,
  IonItem,
  IonLabel,
  IonProgressBar,
  IonText,
} from '@ionic/react';
import {
  linkOutline,
  personOutline,
  copyOutline,
  chevronDownOutline,
  chevronUpOutline,
  downloadOutline,
  calendarOutline,
  logoYoutube,
  logoReddit,
  logoGithub,
  globeOutline,
  arrowBack,
} from 'ionicons/icons';
import { useDrilldown } from '../hooks/useDrilldown';
import type { DrilldownViewState, MarketIntelligence } from '../types';

const DrilldownView: React.FC = () => {
  const location = useLocation<DrilldownViewState>();
  const history = useHistory();
  const { title, sourceIds, type } = location.state || {};

  const {
    sources,
    isLoading,
    error,
    expandedId,
    toggleExpanded,
    copyContent,
    exportCurrentView,
    statistics,
  } = useDrilldown({
    type,
    identifier: title,
    sourceIds,
  });

  if (!location.state) {
    return (
      <IonPage>
        <IonHeader>
          <IonToolbar>
            <IonTitle>Invalid Navigation</IonTitle>
          </IonToolbar>
        </IonHeader>
        <IonContent>
          <IonCard>
            <IonCardContent>
              <p>No drilldown data provided. Please navigate from the dashboard.</p>
              <IonButton onClick={() => history.push('/admin/market-intelligence')}>
                Back to Dashboard
              </IonButton>
            </IonCardContent>
          </IonCard>
        </IonContent>
      </IonPage>
    );
  }

  const getPlatformIcon = (contentType: string) => {
    switch (contentType) {
      case 'reddit_post':
        return logoReddit;
      case 'youtube_video':
        return logoYoutube;
      case 'github_issue':
        return logoGithub;
      default:
        return globeOutline;
    }
  };

  const getSentimentColor = (sentiment?: number): string => {
    if (!sentiment) return 'medium';
    if (sentiment >= 4) return 'success';
    if (sentiment >= 3) return 'primary';
    if (sentiment >= 2) return 'warning';
    return 'danger';
  };

  const formatDate = (date: Date | string) => {
    const d = new Date(date);
    return d.toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  };

  const renderSourceCard = (source: MarketIntelligence) => {
    const isExpanded = expandedId === source.id;

    return (
      <IonCard key={source.id} className="source-card">
        <IonCardHeader
          onClick={() => toggleExpanded(source.id)}
          style={{ cursor: 'pointer' }}
        >
          <IonGrid>
            <IonRow className="ion-align-items-center">
              <IonCol size="1">
                <IonIcon
                  icon={getPlatformIcon(source.contentType)}
                  className={`platform-icon ${source.contentType}`}
                />
              </IonCol>
              <IonCol size="8">
                <IonCardSubtitle>
                  {source.contentType.replace('_', ' ').toUpperCase()} •{' '}
                  {formatDate(source.publishedDate)}
                  {source.author && ` • by ${source.author}`}
                </IonCardSubtitle>
                <IonCardTitle>{source.title || 'Untitled Content'}</IonCardTitle>
              </IonCol>
              <IonCol size="2" className="ion-text-center">
                {source.aiSentiment && (
                  <IonBadge color={getSentimentColor(source.aiSentiment)}>
                    {source.aiSentiment.toFixed(1)}/5
                  </IonBadge>
                )}
              </IonCol>
              <IonCol size="1" className="ion-text-end">
                <IonIcon icon={isExpanded ? chevronUpOutline : chevronDownOutline} />
              </IonCol>
            </IonRow>
          </IonGrid>
        </IonCardHeader>

        {isExpanded && (
          <IonCardContent className="expanded-content">
            {/* Content Preview */}
            <div className="content-section">
              <h4>Content</h4>
              <IonText className="content-text">
                <p>{source.rawContent?.substring(0, 500) || 'No content available'}...</p>
              </IonText>
            </div>

            {/* AI Analysis */}
            {source.aiSummary && (
              <div className="analysis-section">
                <h4>AI Analysis</h4>
                <p>{source.aiSummary}</p>
              </div>
            )}

            {/* Type-specific highlights */}
            <div className="highlight-section">
              {type === 'pain_point' && source.aiPainPoints && source.aiPainPoints.length > 0 && (
                <>
                  <h4>Pain Points Mentioned</h4>
                  <IonList>
                    {source.aiPainPoints.map((point, idx) => (
                      <IonItem key={idx} lines="none">
                        <IonLabel>
                          <p className="highlight">{point}</p>
                        </IonLabel>
                      </IonItem>
                    ))}
                  </IonList>
                </>
              )}

              {type === 'feature_request' && source.aiFeatureRequests && source.aiFeatureRequests.length > 0 && (
                <>
                  <h4>Features Requested</h4>
                  <IonList>
                    {source.aiFeatureRequests.map((feature, idx) => (
                      <IonItem key={idx} lines="none">
                        <IonLabel>
                          <p className="highlight">{feature}</p>
                        </IonLabel>
                      </IonItem>
                    ))}
                  </IonList>
                </>
              )}

              {type === 'competitor' && source.aiCompetitorMentions && Object.keys(source.aiCompetitorMentions).length > 0 && (
                <>
                  <h4>Competitors Mentioned</h4>
                  <IonList>
                    {Object.entries(source.aiCompetitorMentions).map(([competitor, context]) => (
                      <IonItem key={competitor} lines="none">
                        <IonLabel>
                          <h3>{competitor}</h3>
                          <p>{context}</p>
                        </IonLabel>
                      </IonItem>
                    ))}
                  </IonList>
                </>
              )}
            </div>

            {/* Metadata */}
            <div className="metadata-section">
              <IonGrid>
                <IonRow>
                  <IonCol size="6">
                    <small>
                      <IonIcon icon={calendarOutline} /> Collected:{' '}
                      {formatDate(source.collectedAt)}
                    </small>
                  </IonCol>
                  <IonCol size="6">
                    <small>
                      {source.metadata?.viewCount ? (
                        <>👁 {String(source.metadata.viewCount)} views</>
                      ) : null}
                      {source.metadata?.score ? (
                        <> • ⬆ {String(source.metadata.score)} score</>
                      ) : null}
                    </small>
                  </IonCol>
                </IonRow>
              </IonGrid>
            </div>

            {/* Action Buttons */}
            <div className="action-buttons">
              <IonButton
                fill="outline"
                size="small"
                href={source.directLink || source.url}
                target="_blank"
              >
                <IonIcon icon={linkOutline} slot="start" />
                View Original
              </IonButton>

              {source.authorLink && (
                <IonButton
                  fill="outline"
                  size="small"
                  href={source.authorLink}
                  target="_blank"
                >
                  <IonIcon icon={personOutline} slot="start" />
                  View Author
              </IonButton>
              )}

              <IonButton
                fill="outline"
                size="small"
                onClick={() => copyContent(source.rawContent || '')}
              >
                <IonIcon icon={copyOutline} slot="start" />
                Copy Text
              </IonButton>
            </div>
          </IonCardContent>
        )}
      </IonCard>
    );
  };

  return (
    <IonPage>
      <IonHeader>
        <IonToolbar>
          <IonButtons slot="start">
            <IonButton fill="outline" onClick={() => history.goBack()}>
              <IonIcon icon={arrowBack} slot="start" />
              Back
            </IonButton>
          </IonButtons>
          <IonTitle>Drilldown: {title}</IonTitle>
          <IonBadge slot="end" style={{ marginRight: '16px' }}>
            {sources.length} sources
          </IonBadge>
        </IonToolbar>
      </IonHeader>

      <IonContent>
        {isLoading && <IonProgressBar type="indeterminate" />}

        {/* Summary Header */}
        {statistics && (
          <IonCard>
            <IonCardHeader>
              <IonCardTitle>{title}</IonCardTitle>
              <IonCardSubtitle>
                {type?.replace('_', ' ').toUpperCase()} • {sources.length} mentions
              </IonCardSubtitle>
            </IonCardHeader>
            <IonCardContent>
              <IonGrid>
                <IonRow>
                  <IonCol size="4">
                    <div className="stat-box">
                      <h4>Platforms</h4>
                      <p>{statistics.platforms.join(', ')}</p>
                    </div>
                  </IonCol>
                  <IonCol size="4">
                    <div className="stat-box">
                      <h4>Date Range</h4>
                      <p>
                        {statistics.dateRange.min && statistics.dateRange.max
                          ? `${formatDate(statistics.dateRange.min)} - ${formatDate(statistics.dateRange.max)}`
                          : 'N/A'}
                      </p>
                    </div>
                  </IonCol>
                  <IonCol size="4">
                    <div className="stat-box">
                      <h4>Avg Sentiment</h4>
                      <IonBadge color={getSentimentColor(statistics.avgSentiment)}>
                        {statistics.avgSentiment.toFixed(1)}/5
                      </IonBadge>
                    </div>
                  </IonCol>
                </IonRow>
              </IonGrid>
            </IonCardContent>
          </IonCard>
        )}

        {/* Source List */}
        {sources.map(renderSourceCard)}

        {/* Export Button */}
        <IonCard>
          <IonCardContent>
            <IonButton expand="block" onClick={exportCurrentView}>
              <IonIcon icon={downloadOutline} slot="start" />
              Export These Sources as CSV
            </IonButton>
          </IonCardContent>
        </IonCard>

        {error && (
          <IonCard color="danger">
            <IonCardContent>
              <p>Error loading sources: {error.message}</p>
            </IonCardContent>
          </IonCard>
        )}
      </IonContent>
    </IonPage>
  );
};

export default DrilldownView;