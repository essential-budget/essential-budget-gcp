/**
 * CommunitySortSelect - Shared filter menu for community content
 *
 * Used by:
 * - ThemesPage (community tab)
 * - IconSetsPage (community tab)
 * - ProfilePage (all tabs)
 */

import React, { useState, useId } from 'react';
import { IonPopover, IonList, IonItem, IonLabel } from '@ionic/react';
import { filterOutline, checkmarkOutline } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import { IconButton } from '@/core/components/IconButton';
import './CommunitySortSelect.scss';

export type CommunitySortOption =
  | 'all'
  | 'popular'
  | 'downloads'
  | 'recent'
  | 'likes'
  | 'bookmarked';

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
  const triggerId = useId().replace(/:/g, '-');

  const handleOptionClick = (option: CommunitySortOption) => {
    onChange(option);
    setPopoverOpen(false);
  };

  // Show filter icon as active (primary color) when not on 'all'
  const isFiltered = value !== 'all';

  return (
    <>
      <IconButton
        id={`filter-trigger-${triggerId}`}
        ionIcon={filterOutline}
        onClick={() => setPopoverOpen(true)}
        disabled={disabled}
        ariaLabel="Filter"
        title="Filter"
        style={{ color: isFiltered ? 'var(--ion-color-primary)' : undefined }}
      />
      <IonPopover
        isOpen={popoverOpen}
        trigger={`filter-trigger-${triggerId}`}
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
                <Icon
                  slot="end"
                  ionIcon={checkmarkOutline}
                  color="var(--ion-color-primary)"
                />
              )}
            </IonItem>
          ))}
        </IonList>
      </IonPopover>
    </>
  );
};

export default CommunitySortSelect;
