/**
 * CommunitySortSelect - Shared filter menu for community content
 *
 * Used by:
 * - ThemesPage (community tab)
 * - IconSetsPage (community tab)
 * - ProfilePage (all tabs)
 */

import React, { useState } from 'react';
import {
  IonButton,
  IonIcon,
  IonPopover,
  IonList,
  IonItem,
  IonLabel,
} from '@ionic/react';
import { filterOutline, checkmark } from 'ionicons/icons';
import './CommunitySortSelect.scss';

export type CommunitySortOption = 'all' | 'popular' | 'downloads' | 'recent' | 'likes' | 'bookmarked';

const OPTIONS: { value: CommunitySortOption; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'popular', label: 'Most Popular' },
  { value: 'downloads', label: 'Most Downloads' },
  { value: 'recent', label: 'Most Recent' },
  { value: 'likes', label: 'Most Liked' },
  { value: 'bookmarked', label: 'Bookmarked' },
];

interface CommunitySortSelectProps {
  value: CommunitySortOption;
  onChange: (value: CommunitySortOption) => void;
  disabled?: boolean;
}

const CommunitySortSelect: React.FC<CommunitySortSelectProps> = ({
  value,
  onChange,
  disabled = false,
}) => {
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [popoverEvent, setPopoverEvent] = useState<Event | undefined>(undefined);

  const handleButtonClick = (e: React.MouseEvent) => {
    setPopoverEvent(e.nativeEvent);
    setPopoverOpen(true);
  };

  const handleOptionClick = (option: CommunitySortOption) => {
    onChange(option);
    setPopoverOpen(false);
  };

  // Show filter icon as active (primary color) when not on 'all'
  const isFiltered = value !== 'all';

  return (
    <>
      <IonButton
        onClick={handleButtonClick}
        disabled={disabled}
        color={isFiltered ? 'primary' : undefined}
        title="Filter"
        aria-label="Filter"
      >
        <IonIcon slot="icon-only" icon={filterOutline} />
      </IonButton>
      <IonPopover
        isOpen={popoverOpen}
        event={popoverEvent}
        onDidDismiss={() => setPopoverOpen(false)}
        dismissOnSelect
        className="community-sort-popover"
      >
        <IonList>
          {OPTIONS.map((option) => (
            <IonItem
              key={option.value}
              button
              onClick={() => handleOptionClick(option.value)}
              detail={false}
            >
              <IonLabel>{option.label}</IonLabel>
              {value === option.value && (
                <IonIcon slot="end" icon={checkmark} color="primary" />
              )}
            </IonItem>
          ))}
        </IonList>
      </IonPopover>
    </>
  );
};

export default CommunitySortSelect;
