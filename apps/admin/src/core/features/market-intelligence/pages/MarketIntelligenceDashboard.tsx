/**
 * Market Intelligence Dashboard Page
 *
 * Main dashboard for viewing market intelligence analytics.
 * Displays interactive charts, statistics, and provides navigation to detailed views.
 */

import React, { useState } from 'react';
import {
  IonPage,
  IonHeader,
  IonToolbar,
  IonTitle,
  IonContent,
  IonCard,
  IonCardHeader,
  IonCardTitle,
  IonCardContent,
  IonGrid,
  IonRow,
  IonCol,
  IonButton,
  IonIcon,
  IonSegment,
  IonSegmentButton,
  IonLabel,
  IonProgressBar,
  IonBadge,
  IonRefresher,
  IonRefresherContent,
  RefresherEventDetail,
  useIonToast,
} from '@ionic/react';
import {
  alertCircleOutline,
  trendingUpOutline,
  peopleOutline,
  bulbOutline,
  warningOutline,
  downloadOutline,
} from 'ionicons/icons';
import { useHistory } from 'react-router-dom';
import { useMarketIntelligence } from '../hooks/useMarketIntelligence';
import type { IntelligenceSource } from '../types';
import PainPointsChart from '../components/PainPointsChart';
import FeatureRequestsChart from '../components/FeatureRequestsChart';
import CompetitorSentimentChart from '../components/CompetitorSentimentChart';
import ExportControls from '../components/ExportControls';

const MarketIntelligenceDashboard: React.FC = () => {
  const [timeRange, setTimeRange] = useState<'24h' | '7d' | '30d' | '90d'>('30d');
  const history = useHistory();
  const [presentToast] = useIonToast();

  const {
    analysis,
    sources,
    isLoading,
    error,
    triggerCollection,
    isCollecting,
    exportData,
    refetch,
  } = useMarketIntelligence({ timeRange });

  const handleRefresh = async (event: CustomEvent<RefresherEventDetail>) => {
    await refetch();
    event.detail.complete();
  };

  const handleCollect = async () => {
    try {
      await triggerCollection();
      await presentToast({
        message: 'Collection started - refresh data in a few minutes',
        duration: 3000,
        color: 'success',
        position: 'top',
      });
    } catch {
      // Error details not needed - just show user-friendly message
      await presentToast({
        message: 'Failed to start collection',
        duration: 3000,
        color: 'danger',
        position: 'top',
      });
    }
  };

  const handlePainPointClick = (painPoint: { point: string; sourceIds: string[] }) => {
    history.push('/admin/market-intelligence/drilldown', {
      title: painPoint.point,
      sourceIds: painPoint.sourceIds,
      type: 'pain_point',
    });
  };

  const handleFeatureClick = (feature: { request: string; sourceIds: string[] }) => {
    history.push('/admin/market-intelligence/drilldown', {
      title: feature.request,
      sourceIds: feature.sourceIds,
      type: 'feature_request',
    });
  };

  const handleCompetitorClick = (competitor: { name: string; sourceIds: string[] }) => {
    history.push('/admin/market-intelligence/drilldown', {
      title: competitor.name,
      sourceIds: competitor.sourceIds,
      type: 'competitor',
    });
  };

  const navigateToBrandMentions = () => {
    history.push('/admin/market-intelligence/brand-mentions');
  };

  const navigateToKeywords = () => {
    history.push('/admin/market-intelligence/keywords');
  };

  const statistics = analysis?.statistics || {
    totalContentAnalyzed: 0,
    sourcesActive: sources?.filter((s: IntelligenceSource) => s.isActive).length || 0,
    processingRate: 0,
    urgentMentions: 0,
  };

  return (
    <IonPage>
      <IonHeader>
        <IonToolbar>
          <IonTitle>Market Intelligence</IonTitle>
          <IonButton
            slot="end"
            fill="clear"
            onClick={handleCollect}
            disabled={isCollecting}
          >
            <IonIcon icon={downloadOutline} slot="start" />
            {isCollecting ? 'Starting...' : 'Collect Now'}
          </IonButton>
        </IonToolbar>
      </IonHeader>

      <IonContent fullscreen>
        <IonRefresher slot="fixed" onIonRefresh={handleRefresh}>
          <IonRefresherContent pullingText="Pull to refresh" refreshingText="Refreshing...">
          </IonRefresherContent>
        </IonRefresher>

        {isLoading && <IonProgressBar type="indeterminate" />}

        {/* Time Range Selector */}
        <IonSegment
          value={timeRange}
          onIonChange={e => setTimeRange(e.detail.value as '24h' | '7d' | '30d' | '90d')}
          className="market-intelligence-segment"
        >
          <IonSegmentButton value="24h">
            <IonLabel>24 Hours</IonLabel>
          </IonSegmentButton>
          <IonSegmentButton value="7d">
            <IonLabel>7 Days</IonLabel>
          </IonSegmentButton>
          <IonSegmentButton value="30d">
            <IonLabel>30 Days</IonLabel>
          </IonSegmentButton>
          <IonSegmentButton value="90d">
            <IonLabel>90 Days</IonLabel>
          </IonSegmentButton>
        </IonSegment>

        {/* Urgent Mentions Alert */}
        {statistics.urgentMentions > 0 && (
          <IonCard className="urgent-alert-card" onClick={navigateToBrandMentions}>
            <IonCardContent>
              <IonGrid>
                <IonRow className="ion-align-items-center">
                  <IonCol size="auto">
                    <IonIcon icon={warningOutline} className="urgent-icon" />
                  </IonCol>
                  <IonCol>
                    <h3>{statistics.urgentMentions} Urgent Brand Mentions</h3>
                    <p>Require immediate review and response</p>
                  </IonCol>
                  <IonCol size="auto">
                    <IonButton fill="solid" color="warning">
                      Review Now
                    </IonButton>
                  </IonCol>
                </IonRow>
              </IonGrid>
            </IonCardContent>
          </IonCard>
        )}

        {/* Statistics Cards */}
        <IonGrid>
          <IonRow>
            <IonCol size="6" sizeMd="3">
              <IonCard className="stat-card">
                <IonCardContent>
                  <IonIcon icon={trendingUpOutline} className="stat-icon" />
                  <h2>{statistics.totalContentAnalyzed}</h2>
                  <p>Content Analyzed</p>
                </IonCardContent>
              </IonCard>
            </IonCol>
            <IonCol size="6" sizeMd="3">
              <IonCard className="stat-card">
                <IonCardContent>
                  <IonIcon icon={peopleOutline} className="stat-icon" />
                  <h2>{statistics.sourcesActive}</h2>
                  <p>Active Sources</p>
                </IonCardContent>
              </IonCard>
            </IonCol>
            <IonCol size="6" sizeMd="3">
              <IonCard className="stat-card">
                <IonCardContent>
                  <IonIcon icon={bulbOutline} className="stat-icon" />
                  <h2>{analysis?.featureRequests?.length || 0}</h2>
                  <p>Feature Requests</p>
                </IonCardContent>
              </IonCard>
            </IonCol>
            <IonCol size="6" sizeMd="3">
              <IonCard className="stat-card">
                <IonCardContent>
                  <IonIcon icon={alertCircleOutline} className="stat-icon" />
                  <h2>{analysis?.painPoints?.length || 0}</h2>
                  <p>Pain Points</p>
                </IonCardContent>
              </IonCard>
            </IonCol>
          </IonRow>
        </IonGrid>

        {/* Charts Grid */}
        <IonGrid>
          <IonRow>
            <IonCol size="12" sizeMd="6">
              <IonCard>
                <IonCardHeader>
                  <IonCardTitle>Top Pain Points</IonCardTitle>
                  <p className="card-subtitle">Click bars to view source content</p>
                </IonCardHeader>
                <IonCardContent>
                  <PainPointsChart
                    data={analysis?.painPoints || []}
                    onBarClick={handlePainPointClick}
                  />
                </IonCardContent>
              </IonCard>
            </IonCol>

            <IonCol size="12" sizeMd="6">
              <IonCard>
                <IonCardHeader>
                  <IonCardTitle>Feature Requests</IonCardTitle>
                  <p className="card-subtitle">Most requested features</p>
                </IonCardHeader>
                <IonCardContent>
                  <FeatureRequestsChart
                    data={analysis?.featureRequests || []}
                    onBarClick={handleFeatureClick}
                  />
                </IonCardContent>
              </IonCard>
            </IonCol>
          </IonRow>

          <IonRow>
            <IonCol size="12">
              <IonCard>
                <IonCardHeader>
                  <IonCardTitle>Competitor Sentiment Analysis</IonCardTitle>
                  <p className="card-subtitle">Average sentiment scores and mention frequency</p>
                </IonCardHeader>
                <IonCardContent>
                  <CompetitorSentimentChart
                    data={analysis?.competitors || []}
                    onCompetitorClick={handleCompetitorClick}
                  />
                </IonCardContent>
              </IonCard>
            </IonCol>
          </IonRow>

          {/* Quick Actions */}
          <IonRow>
            <IonCol size="12">
              <IonCard>
                <IonCardHeader>
                  <IonCardTitle>Quick Actions</IonCardTitle>
                </IonCardHeader>
                <IonCardContent>
                  <IonGrid>
                    <IonRow>
                      <IonCol>
                        <IonButton
                          expand="block"
                          fill="outline"
                          onClick={navigateToBrandMentions}
                        >
                          Review Brand Mentions
                          {statistics.urgentMentions > 0 && (
                            <IonBadge color="danger" slot="end">
                              {statistics.urgentMentions}
                            </IonBadge>
                          )}
                        </IonButton>
                      </IonCol>
                      <IonCol>
                        <IonButton
                          expand="block"
                          fill="outline"
                          onClick={navigateToKeywords}
                        >
                          Manage Keywords
                        </IonButton>
                      </IonCol>
                    </IonRow>
                  </IonGrid>
                </IonCardContent>
              </IonCard>
            </IonCol>
          </IonRow>

          {/* Export Controls */}
          <IonRow>
            <IonCol size="12">
              <IonCard>
                <IonCardHeader>
                  <IonCardTitle>Export Data</IonCardTitle>
                </IonCardHeader>
                <IonCardContent>
                  <ExportControls
                    onExport={exportData}
                    timeRange={timeRange}
                  />
                </IonCardContent>
              </IonCard>
            </IonCol>
          </IonRow>
        </IonGrid>

        {error && (
          <IonCard color="danger">
            <IonCardContent>
              <p>Error loading data: {error.message}</p>
              <IonButton onClick={() => refetch()}>Retry</IonButton>
            </IonCardContent>
          </IonCard>
        )}
      </IonContent>
    </IonPage>
  );
};

export default MarketIntelligenceDashboard;