import React from 'react';
import {
  IonCard,
  IonCardHeader,
  IonCardTitle,
  IonCardContent,
  IonText,
  IonProgressBar,
} from '@ionic/react';
import { rocketOutline } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import './MysteryFeatureCard.scss';

interface MysteryFeatureCardProps {
  progress: number;
  stage: 'development' | 'testing' | 'finalizing';
}

const STAGE_CONFIG = {
  development: {
    title: 'Summits without the mountain',
    color: 'primary',
  },
  testing: {
    title: 'Thermal ghosts from every purchase',
    color: 'primary',
  },
  finalizing: {
    title: 'Battle plans drawn at home',
    color: 'primary',
  },
};

const MysteryFeatureCard: React.FC<MysteryFeatureCardProps> = ({
  progress,
  stage,
}) => {
  const config = STAGE_CONFIG[stage];

  return (
    <IonCard className="home-card mystery-feature-card">
      <IonCardHeader>
        <IonCardTitle>
          <Icon ionIcon={rocketOutline} className="card-header-icon" />
          Mystery Feature
        </IonCardTitle>
      </IonCardHeader>
      <IonCardContent>
        <div className="mystery-content">
          <div className="mystery-icon-container">
            <Icon
              ionIcon={rocketOutline}
              className="mystery-icon"
              color={`var(--ion-color-${config.color})`}
            />
          </div>
          <IonText color="dark">
            <h3 className="mystery-title">{config.title}</h3>
          </IonText>
          <div className="progress-section">
            <IonProgressBar value={progress} color={config.color} />
            <IonText color="medium">
              <p className="progress-text">
                {Math.round(progress * 100)}% Complete
              </p>
            </IonText>
          </div>
        </div>
      </IonCardContent>
    </IonCard>
  );
};

export default MysteryFeatureCard;
