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
import EmptyListMessage from '@/core/components/EmptyListMessage';
import './HomeCard.scss';

export interface HomeCardItem {
  id: string;
  label: string;
  /** Optional icon to display before the label */
  icon?: string;
  /** Optional secondary line under the label (e.g. which budget an item is from) */
  sublabel?: string;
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
  /** Optional CTA button label for empty state */
  emptyActionLabel?: string;
  /** Optional CTA button click handler for empty state */
  onEmptyAction?: () => void;
  /** Optional error state shown instead of loading/empty/items */
  errorTitle?: string;
  errorMessage?: string;
  /** Optional retry handler for error state */
  onRetry?: () => void;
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
  emptyActionLabel,
  onEmptyAction,
  errorTitle,
  errorMessage,
  onRetry,
}) => {
  const isLoading = items === null;
  const isEmpty = items !== null && items.length === 0;
  const hasError = Boolean(errorMessage);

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
          {hasError ? (
            <EmptyListMessage
              inline
              delay={0}
              listName={title}
              title={errorTitle ?? 'Could not load'}
              description={errorMessage!}
              showToolbarTip={false}
              action={
                onRetry ? { label: 'Try again', onClick: onRetry } : undefined
              }
              testId="home-card-error"
            />
          ) : isLoading ? (
            <DelayedSpinner delay={200} inline />
          ) : isEmpty ? (
            <EmptyListMessage
              inline
              delay={0}
              listName={title}
              title={emptyTitle}
              description={emptyMessage}
              showToolbarTip={false}
              action={
                emptyActionLabel && onEmptyAction
                  ? { label: emptyActionLabel, onClick: onEmptyAction }
                  : undefined
              }
              testId="home-card-empty"
            />
          ) : (
            <IonList lines="full">
              {items.map((item) => (
                <IonItem key={item.id} button onClick={() => onItemClick(item)}>
                  {item.icon && (
                    <Icon
                      ionIcon={item.icon}
                      slot="start"
                      size="1.25rem"
                      className="home-card-item-icon"
                    />
                  )}
                  <IonLabel>
                    {item.label}
                    {item.sublabel && <p>{item.sublabel}</p>}
                  </IonLabel>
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
