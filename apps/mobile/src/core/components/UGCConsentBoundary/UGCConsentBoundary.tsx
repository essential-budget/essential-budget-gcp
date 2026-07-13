import React from 'react';
import { IonButton } from '@ionic/react';
import DelayedSpinner from '@/core/components/DelayedSpinner';
import EmptyListMessage from '@/core/components/EmptyListMessage';
import { UGCConsentInline } from '@/core/components/UGCConsentInline';
import type { UGCConsentStatus } from '@/services/api/entities/UGCConsentApiService';

interface UGCConsentBoundaryProps {
  status: Exclude<UGCConsentStatus, 'accepted'>;
  onRetry: () => void;
}

export const UGCConsentBoundary: React.FC<UGCConsentBoundaryProps> = ({
  status,
  onRetry,
}) => {
  if (status === 'required') {
    return <UGCConsentInline />;
  }

  if (status === 'error') {
    return (
      <div className="ion-padding ion-text-center">
        <EmptyListMessage
          listName="Community Content"
          description="We could not verify your community-content access."
          showToolbarTip={false}
        />
        <IonButton fill="outline" onClick={onRetry}>
          Try again
        </IonButton>
      </div>
    );
  }

  return <DelayedSpinner delay={300} />;
};
