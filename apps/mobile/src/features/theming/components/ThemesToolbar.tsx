import React from 'react';
import {
  IonToolbar,
  IonButtons,
  IonButton,
  IonIcon,
  IonSpinner,
  IonSelect,
  IonSelectOption,
} from '@ionic/react';
import { add, refreshOutline } from 'ionicons/icons';

type ThemeSegment = 'my' | 'templates' | 'community';
type SortOption = 'popular' | 'copies' | 'likes' | 'recent';

interface ThemesToolbarProps {
  segment: ThemeSegment;
  sortBy: SortOption;
  loading: boolean;
  onSortChange: (sort: SortOption) => void;
  onRefresh: () => void;
  onCreate: () => void;
}

const ThemesToolbar: React.FC<ThemesToolbarProps> = ({
  segment,
  sortBy,
  loading,
  onSortChange,
  onRefresh,
  onCreate,
}) => {
  return (
    <IonToolbar>
      <IonButtons slot="start">
        {loading && <IonSpinner name="crescent" />}
        {segment === 'community' && (
          <IonSelect
            value={sortBy}
            onIonChange={(e) => onSortChange(e.detail.value)}
            interface="popover"
            className="sort-select"
          >
            <IonSelectOption value="popular">Most Popular</IonSelectOption>
            <IonSelectOption value="recent">Most Recent</IonSelectOption>
            <IonSelectOption value="likes">Most Liked</IonSelectOption>
            <IonSelectOption value="copies">Most Copied</IonSelectOption>
          </IonSelect>
        )}
      </IonButtons>
      <IonButtons slot="end">
        {segment === 'my' && (
          <IonButton onClick={onCreate} title="New Theme">
            <IonIcon slot="icon-only" icon={add} />
          </IonButton>
        )}
        <IonButton onClick={onRefresh} title="Refresh">
          <IonIcon slot="icon-only" icon={refreshOutline} />
        </IonButton>
      </IonButtons>
    </IonToolbar>
  );
};

export default ThemesToolbar;
