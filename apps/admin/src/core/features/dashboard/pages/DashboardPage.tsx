import React, { useState, useEffect } from 'react';
import { useHistory } from 'react-router-dom';
import {
  IonContent,
  IonHeader,
  IonPage,
  IonTitle,
  IonToolbar,
  IonGrid,
  IonRow,
  IonCol,
  IonCard,
  IonCardHeader,
  IonCardTitle,
  IonCardSubtitle,
  IonCardContent,
  IonIcon,
  IonButtons,
  IonMenuButton,
  IonRefresher,
  IonRefresherContent,
  RefresherEventDetail,
  IonSkeletonText,
  IonBadge,
} from '@ionic/react';
import {
  peopleOutline,
  statsChartOutline,
  cashOutline,
  alertCircleOutline,
  chatbubbleEllipsesOutline,
  bulbOutline,
  trendingUpOutline,
  trendingDownOutline,
} from 'ionicons/icons';
import { ROUTES } from '../../app/Routes';

interface DashboardMetric {
  title: string;
  subtitle: string;
  value: string | number;
  trend?: {
    direction: 'up' | 'down' | 'neutral';
    percentage: number;
  };
  icon: string;
  color: string;
  route: string;
  badge?: {
    value: string | number;
    color: string;
  };
}

const DashboardPage: React.FC = () => {
  const history = useHistory();
  const [loading, setLoading] = useState(true);
  const [metrics, setMetrics] = useState<DashboardMetric[]>([]);

  useEffect(() => {
    loadDashboardData();
  }, []);

  const loadDashboardData = async () => {
    setLoading(true);
    try {
      // TODO: Fetch real data from backend API
      // For now, using mock data
      const mockMetrics: DashboardMetric[] = [
        {
          title: 'User Metrics',
          subtitle: 'Active users this month',
          value: '1,234',
          trend: { direction: 'up', percentage: 12.5 },
          icon: peopleOutline,
          color: 'primary',
          route: ROUTES.USERS,
          badge: { value: '+45', color: 'success' },
        },
        {
          title: 'AI Usage & Cost',
          subtitle: 'Monthly cost estimate',
          value: '$892.45',
          trend: { direction: 'up', percentage: 8.2 },
          icon: statsChartOutline,
          color: 'secondary',
          route: ROUTES.AI_ANALYTICS,
        },
        {
          title: 'System Health',
          subtitle: 'Uptime & performance',
          value: '99.9%',
          trend: { direction: 'neutral', percentage: 0 },
          icon: alertCircleOutline,
          color: 'success',
          route: ROUTES.SYSTEM,
        },
        {
          title: 'Feedback Pulse',
          subtitle: 'Average sentiment',
          value: '4.2/5',
          trend: { direction: 'up', percentage: 5.1 },
          icon: chatbubbleEllipsesOutline,
          color: 'tertiary',
          route: ROUTES.FEEDBACK,
          badge: { value: '12 new', color: 'warning' },
        },
        {
          title: 'Market Intelligence',
          subtitle: 'New insights this week',
          value: '23',
          icon: bulbOutline,
          color: 'warning',
          route: ROUTES.MARKET_INTELLIGENCE,
          badge: { value: '3 critical', color: 'danger' },
        },
        {
          title: 'Subscription Revenue',
          subtitle: 'Monthly recurring revenue',
          value: '$4,567',
          trend: { direction: 'up', percentage: 15.3 },
          icon: cashOutline,
          color: 'success',
          route: ROUTES.USERS,
        },
      ];

      setMetrics(mockMetrics);
    } catch (error) {
      console.error('Error loading dashboard data:', error);
    } finally {
      setLoading(false);
    }
  };

  const handleRefresh = async (event: CustomEvent<RefresherEventDetail>) => {
    await loadDashboardData();
    event.detail.complete();
  };

  const navigateToDetail = (route: string) => {
    history.push(route);
  };

  const getTrendIcon = (direction: 'up' | 'down' | 'neutral') => {
    switch (direction) {
      case 'up':
        return trendingUpOutline;
      case 'down':
        return trendingDownOutline;
      default:
        return null;
    }
  };

  const getTrendColor = (direction: 'up' | 'down' | 'neutral') => {
    switch (direction) {
      case 'up':
        return 'success';
      case 'down':
        return 'danger';
      default:
        return 'medium';
    }
  };

  return (
    <IonPage>
      <IonHeader>
        <IonToolbar>
          <IonButtons slot="start">
            <IonMenuButton />
          </IonButtons>
          <IonTitle>Admin Dashboard</IonTitle>
        </IonToolbar>
      </IonHeader>
      <IonContent fullscreen>
        <IonRefresher slot="fixed" onIonRefresh={handleRefresh}>
          <IonRefresherContent></IonRefresherContent>
        </IonRefresher>

        <IonHeader collapse="condense">
          <IonToolbar>
            <IonTitle size="large">Dashboard</IonTitle>
          </IonToolbar>
        </IonHeader>

        <IonGrid className="ion-padding">
          <IonRow>
            {loading ? (
              // Loading skeletons
              [...Array(6)].map((_, index) => (
                <IonCol key={index} size="12" sizeMd="6" sizeLg="4">
                  <IonCard>
                    <IonCardHeader>
                      <IonSkeletonText animated style={{ width: '60%', height: '20px' }} />
                      <IonSkeletonText animated style={{ width: '40%', height: '16px' }} />
                    </IonCardHeader>
                    <IonCardContent>
                      <IonSkeletonText animated style={{ width: '80%', height: '32px' }} />
                    </IonCardContent>
                  </IonCard>
                </IonCol>
              ))
            ) : (
              // Actual metric cards
              metrics.map((metric, index) => (
                <IonCol key={index} size="12" sizeMd="6" sizeLg="4">
                  <IonCard
                    className="dashboard-card"
                    onClick={() => navigateToDetail(metric.route)}
                    style={{ cursor: 'pointer' }}
                  >
                    <IonCardHeader>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                        <div style={{ flex: 1 }}>
                          <IonCardTitle>{metric.title}</IonCardTitle>
                          <IonCardSubtitle>{metric.subtitle}</IonCardSubtitle>
                        </div>
                        <IonIcon
                          icon={metric.icon}
                          color={metric.color}
                          style={{ fontSize: '2rem' }}
                        />
                      </div>
                    </IonCardHeader>
                    <IonCardContent>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                        <div style={{ display: 'flex', alignItems: 'baseline', gap: '0.5rem' }}>
                          <span style={{ fontSize: '1.75rem', fontWeight: 'bold' }}>
                            {metric.value}
                          </span>
                          {metric.trend && (
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                              {metric.trend.direction !== 'neutral' && (
                                <IonIcon
                                  icon={getTrendIcon(metric.trend.direction)!}
                                  color={getTrendColor(metric.trend.direction)}
                                  style={{ fontSize: '1rem' }}
                                />
                              )}
                              <span style={{
                                fontSize: '0.875rem',
                                color: `var(--ion-color-${getTrendColor(metric.trend.direction)})`
                              }}>
                                {metric.trend.percentage > 0 ? '+' : ''}{metric.trend.percentage}%
                              </span>
                            </div>
                          )}
                        </div>
                        {metric.badge && (
                          <IonBadge color={metric.badge.color}>
                            {metric.badge.value}
                          </IonBadge>
                        )}
                      </div>
                    </IonCardContent>
                  </IonCard>
                </IonCol>
              ))
            )}
          </IonRow>

          {/* Recent Activity Section */}
          <IonRow>
            <IonCol size="12">
              <IonCard>
                <IonCardHeader>
                  <IonCardTitle>Recent Activity</IonCardTitle>
                  <IonCardSubtitle>Last 24 hours</IonCardSubtitle>
                </IonCardHeader>
                <IonCardContent>
                  {loading ? (
                    <>
                      <IonSkeletonText animated style={{ width: '100%', height: '20px', marginBottom: '8px' }} />
                      <IonSkeletonText animated style={{ width: '100%', height: '20px', marginBottom: '8px' }} />
                      <IonSkeletonText animated style={{ width: '100%', height: '20px' }} />
                    </>
                  ) : (
                    <div>
                      <p>• 45 new user registrations</p>
                      <p>• 892 AI API calls processed</p>
                      <p>• 12 new feedback submissions</p>
                      <p>• 3 critical market insights identified</p>
                      <p>• System health check completed</p>
                    </div>
                  )}
                </IonCardContent>
              </IonCard>
            </IonCol>
          </IonRow>
        </IonGrid>
      </IonContent>
    </IonPage>
  );
};

export default DashboardPage;