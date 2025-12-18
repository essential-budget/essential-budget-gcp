/**
 * CommunitySortSelect - Shared sort selector for community content
 *
 * Used by:
 * - ThemesPage (community tab)
 * - IconSetsPage (community tab)
 * - ProfilePage (all tabs)
 */

import React from 'react';
import { IonSelect, IonSelectOption } from '@ionic/react';

export type CommunitySortOption = 'popular' | 'downloads' | 'recent' | 'likes';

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
  return (
    <IonSelect
      value={value}
      onIonChange={(e) => onChange(e.detail.value)}
      interface="popover"
      className="sort-select"
      disabled={disabled}
    >
      <IonSelectOption value="popular">Most Popular</IonSelectOption>
      <IonSelectOption value="downloads">Most Downloads</IonSelectOption>
      <IonSelectOption value="recent">Most Recent</IonSelectOption>
      <IonSelectOption value="likes">Most Liked</IonSelectOption>
    </IonSelect>
  );
};

export default CommunitySortSelect;
