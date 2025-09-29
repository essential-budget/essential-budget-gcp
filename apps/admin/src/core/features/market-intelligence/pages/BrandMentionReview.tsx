/**
 * Brand Mention Review Page
 *
 * Displays brand mentions requiring review with urgency indicators.
 * Allows admins to respond, mark as reviewed, or ignore mentions.
 */

import React, { useState } from 'react';
import { useHistory } from 'react-router-dom';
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
  IonSegment,
  IonSegmentButton,
  IonLabel,
  IonButton,
  IonIcon,
  IonBadge,
  IonGrid,
  IonRow,
  IonCol,
  IonTextarea,
  IonProgressBar,
  IonButtons,
  IonText,
  IonChip,
  IonToast,
} from '@ionic/react';
import {
  warningOutline,
  alertCircleOutline,
  helpCircleOutline,
  bulbOutline,
  linkOutline,
  copyOutline,
  checkmarkOutline,
  arrowBack,
  logoReddit,
  logoYoutube,
  globeOutline,
} from 'ionicons/icons';
import { useBrandMentions } from '../hooks/useBrandMentions';
import type { BrandMention } from '../types';

const BrandMentionReview: React.FC = () => {
  const history = useHistory();
  const [urgencyFilter, setUrgencyFilter] = useState<'all' | 'urgent' | 'high' | 'medium' | 'low'>('all');
  const [showToast, setShowToast] = useState(false);
  const [toastMessage, setToastMessage] = useState('');
  const [internalNotes, setInternalNotes] = useState<Record<string, string>>({});

  const {
    mentions,
    pagination,
    isLoading,
    error,
    markAsReviewed,
    markAsResponded,
    copyResponseTemplate,
    isUpdating,
  } = useBrandMentions({
    urgency: urgencyFilter === 'all' ? undefined : urgencyFilter,
  });

  const getUrgencyIcon = (urgency?: string) => {
    switch (urgency) {
      case 'urgent':
        return alertCircleOutline;
      case 'high':
        return warningOutline;
      case 'medium':
        return helpCircleOutline;
      case 'low':
        return bulbOutline;
      default:
        return helpCircleOutline;
    }
  };

  const getUrgencyColor = (urgency?: string) => {
    switch (urgency) {
      case 'urgent':
        return 'danger';
      case 'high':
        return 'warning';
      case 'medium':
        return 'tertiary';
      case 'low':
        return 'medium';
      default:
        return 'medium';
    }
  };

  const getCategoryLabel = (category?: string) => {
    switch (category) {
      case 'direct_feedback':
        return 'Direct Feedback';
      case 'comparison':
        return 'Comparison';
      case 'question':
        return 'Question';
      case 'recommendation_request':
        return 'Seeking Recommendations';
      default:
        return 'General Mention';
    }
  };

  const getPlatformIcon = (contentType: string) => {
    switch (contentType) {
      case 'reddit_post':
        return logoReddit;
      case 'youtube_video':
        return logoYoutube;
      default:
        return globeOutline;
    }
  };

  const handleMarkAsReviewed = async (mention: BrandMention) => {
    try {
      await markAsReviewed(mention.id, internalNotes[mention.id]);
      setToastMessage('Marked as reviewed');
      setShowToast(true);
    } catch {
      setToastMessage('Failed to mark as reviewed');
      setShowToast(true);
    }
  };

  const handleMarkAsResponded = async (mention: BrandMention) => {
    const responseUrl = prompt('Enter the URL of your response:');
    if (responseUrl) {
      try {
        await markAsResponded(mention.id, responseUrl);
        setToastMessage('Marked as responded');
        setShowToast(true);
      } catch {
        setToastMessage('Failed to mark as responded');
        setShowToast(true);
      }
    }
  };

  const handleCopyResponse = (text: string) => {
    copyResponseTemplate(text);
    setToastMessage('Response template copied to clipboard');
    setShowToast(true);
  };

  const formatDate = (date: Date | string) => {
    const d = new Date(date);
    return d.toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  const renderMentionCard = (mention: BrandMention) => {
    const isResponded = mention.responseStatus === 'responded';
    const isReviewed = mention.responseStatus === 'reviewed';

    return (
      <IonCard
        key={mention.id}
        className={`mention-card ${isResponded ? 'responded' : ''} ${isReviewed ? 'reviewed' : ''}`}
      >
        <IonCardHeader>
          <IonGrid>
            <IonRow className="ion-align-items-center">
              <IonCol size="auto">
                <IonIcon
                  icon={getPlatformIcon(mention.contentType)}
                  className={`platform-icon ${mention.contentType}`}
                />
              </IonCol>
              <IonCol>
                <IonCardSubtitle>
                  {mention.contentType.replace('_', ' ').toUpperCase()} •{' '}
                  {formatDate(mention.publishedDate)}
                  {mention.author && ` • by ${mention.author}`}
                </IonCardSubtitle>
                <IonCardTitle>{mention.title || 'Brand Mention'}</IonCardTitle>
              </IonCol>
              <IonCol size="auto">
                <IonBadge color={getUrgencyColor(mention.urgencyLevel)}>
                  <IonIcon icon={getUrgencyIcon(mention.urgencyLevel)} slot="start" />
                  {mention.urgencyLevel?.toUpperCase()}
                </IonBadge>
              </IonCol>
            </IonRow>
          </IonGrid>
        </IonCardHeader>

        <IonCardContent>
          {/* Category Badge */}
          {mention.category && (
            <IonChip color="primary" outline>
              {getCategoryLabel(mention.category)}
            </IonChip>
          )}

          {/* Engagement Opportunity Badge */}
          {mention.engagementOpportunity && (
            <IonChip color="success">
              Engagement Opportunity
            </IonChip>
          )}

          {/* Content */}
          <div className="mention-content">
            <h4>Content</h4>
            <IonText>
              <p>{mention.rawContent?.substring(0, 500) || 'No content available'}...</p>
            </IonText>
          </div>

          {/* AI Analysis */}
          {mention.aiSummary && (
            <div className="ai-analysis">
              <h4>AI Analysis</h4>
              <p>{mention.aiSummary}</p>
            </div>
          )}

          {/* Suggested Response */}
          {mention.suggestedResponse && (
            <div className="suggested-response">
              <h4>Suggested Response</h4>
              <IonCard color="light">
                <IonCardContent>
                  <p>{mention.suggestedResponse}</p>
                  <IonButton
                    fill="outline"
                    size="small"
                    onClick={() => handleCopyResponse(mention.suggestedResponse!)}
                  >
                    <IonIcon icon={copyOutline} slot="start" />
                    Copy Response Template
                  </IonButton>
                </IonCardContent>
              </IonCard>
            </div>
          )}

          {/* Internal Notes */}
          <div className="internal-notes">
            <h4>Internal Notes</h4>
            <IonTextarea
              placeholder="Add notes about this mention..."
              value={internalNotes[mention.id] || mention.internalNotes || ''}
              onIonChange={(e) => setInternalNotes({
                ...internalNotes,
                [mention.id]: e.detail.value!,
              })}
              rows={3}
            />
          </div>

          {/* Action Buttons */}
          <div className="action-buttons">
            <IonButton
              fill="outline"
              href={mention.directLink || mention.url}
              target="_blank"
            >
              <IonIcon icon={linkOutline} slot="start" />
              View Original
            </IonButton>

            {!isResponded && !isReviewed && (
              <>
                <IonButton
                  fill="solid"
                  color="success"
                  onClick={() => handleMarkAsResponded(mention)}
                  disabled={isUpdating}
                >
                  <IonIcon icon={checkmarkOutline} slot="start" />
                  Mark as Responded
                </IonButton>

                <IonButton
                  fill="outline"
                  onClick={() => handleMarkAsReviewed(mention)}
                  disabled={isUpdating}
                >
                  <IonIcon icon={checkmarkOutline} slot="start" />
                  Mark as Reviewed
                </IonButton>
              </>
            )}

            {(isResponded || isReviewed) && (
              <IonBadge color="success">
                {isResponded ? 'Responded' : 'Reviewed'}
              </IonBadge>
            )}
          </div>
        </IonCardContent>
      </IonCard>
    );
  };

  const urgentCount = mentions.filter((m: BrandMention) => m.urgencyLevel === 'urgent').length;
  const highCount = mentions.filter((m: BrandMention) => m.urgencyLevel === 'high').length;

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
          <IonTitle>Brand Mention Review</IonTitle>
          {(urgentCount > 0 || highCount > 0) && (
            <IonBadge slot="end" color="danger" style={{ marginRight: '16px' }}>
              {urgentCount > 0 && `${urgentCount} urgent`}
              {urgentCount > 0 && highCount > 0 && ' • '}
              {highCount > 0 && `${highCount} high`}
            </IonBadge>
          )}
        </IonToolbar>
      </IonHeader>

      <IonContent>
        {isLoading && <IonProgressBar type="indeterminate" />}

        {/* Urgency Filter */}
        <IonSegment
          value={urgencyFilter}
          onIonChange={(e) => setUrgencyFilter(e.detail.value as 'all' | 'urgent' | 'high' | 'medium' | 'low')}
        >
          <IonSegmentButton value="all">
            <IonLabel>All</IonLabel>
          </IonSegmentButton>
          <IonSegmentButton value="urgent">
            <IonLabel>Urgent</IonLabel>
          </IonSegmentButton>
          <IonSegmentButton value="high">
            <IonLabel>High</IonLabel>
          </IonSegmentButton>
          <IonSegmentButton value="medium">
            <IonLabel>Medium</IonLabel>
          </IonSegmentButton>
          <IonSegmentButton value="low">
            <IonLabel>Low</IonLabel>
          </IonSegmentButton>
        </IonSegment>

        {/* Mentions List */}
        {mentions.length > 0 ? (
          mentions.map(renderMentionCard)
        ) : (
          <IonCard>
            <IonCardContent>
              <p>No brand mentions found for the selected filter.</p>
            </IonCardContent>
          </IonCard>
        )}

        {/* Pagination */}
        {pagination && pagination.totalPages > 1 && (
          <IonCard>
            <IonCardContent>
              <IonGrid>
                <IonRow className="ion-align-items-center ion-justify-content-center">
                  <IonCol size="auto">
                    Page {pagination.page} of {pagination.totalPages}
                  </IonCol>
                </IonRow>
              </IonGrid>
            </IonCardContent>
          </IonCard>
        )}

        {error && (
          <IonCard color="danger">
            <IonCardContent>
              <p>Error loading mentions: {error.message}</p>
            </IonCardContent>
          </IonCard>
        )}

        <IonToast
          isOpen={showToast}
          onDidDismiss={() => setShowToast(false)}
          message={toastMessage}
          duration={2000}
        />
      </IonContent>
    </IonPage>
  );
};

export default BrandMentionReview;