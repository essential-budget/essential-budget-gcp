import React from 'react';
import {
  IonCard,
  IonCardHeader,
  IonCardTitle,
  IonCardContent,
  IonList,
  IonItem,
  IonLabel,
  IonBadge,
} from '@ionic/react';
import { chevronForwardOutline, settingsOutline } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import { IconButton } from '@/core/components/IconButton';
import DelayedSpinner from '@/core/components/DelayedSpinner';
import EmptyCardPlaceholder from './EmptyCardPlaceholder';
import './HomeCard.scss';

export interface HomeCardItem {
  id: string;
  label: string;
}

interface HomeCardProps {
  title: string;
  icon: string;
  count: number;
  items: HomeCardItem[] | null;
  emptyTitle: string;
  emptyMessage: string;
  onItemClick: (item: HomeCardItem) => void;
  onHeaderClick: () => void;
  ariaLabel: string;
  /** Optional settings button handler - when provided, shows a gear icon button */
  onSettingsClick?: () => void;
}

const HomeCard: React.FC<HomeCardProps> = ({
  title,
  icon,
  count,
  items,
  emptyTitle,
  emptyMessage,
  onItemClick,
  onHeaderClick,
  ariaLabel,
  onSettingsClick,
}) => {
  const isLoading = items === null;
  const isEmpty = items !== null && items.length === 0;

  return (
    <IonCard className="home-card">
      <IonCardHeader class="card-header">
        <IonCardTitle>
          <Icon ionIcon={icon} className="card-header-icon" />
          <div className="card-title-group">
            <span className="card-title-text">{title}</span>
            <IonBadge color="medium" className="card-title-badge">
              {count}
            </IonBadge>
          </div>
          {onSettingsClick && (
            <IconButton
              ionIcon={settingsOutline}
              className="card-header-settings"
              onClick={onSettingsClick}
              ariaLabel="Settings"
            />
          )}
          <IconButton
            ionIcon={chevronForwardOutline}
            className="card-header-arrow"
            onClick={onHeaderClick}
            ariaLabel={ariaLabel}
          />
        </IonCardTitle>
      </IonCardHeader>
      <IonCardContent>
        <div className="card-content-wrapper">
          {isLoading ? (
            <DelayedSpinner delay={200} />
          ) : isEmpty ? (
            <EmptyCardPlaceholder title={emptyTitle} message={emptyMessage} />
          ) : (
            <IonList>
              {items.map((item) => (
                <IonItem key={item.id} button onClick={() => onItemClick(item)}>
                  <IonLabel>{item.label}</IonLabel>
                </IonItem>
              ))}
            </IonList>
          )}
        </div>
      </IonCardContent>
    </IonCard>
  );
};

export default HomeCard;
