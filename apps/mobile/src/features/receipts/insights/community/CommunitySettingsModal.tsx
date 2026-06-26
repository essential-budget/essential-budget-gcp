/**
 * The community charts' options menu, opened from the Reports toolbar gear (not
 * inline segments). Single-select radio lists for the area level (National /
 * State / City / ZIP, disabled where the area has no published data) and, for
 * the over-time chart, the product. Matches the budget charts' settings-modal
 * pattern (StandardModalLayout + IonList).
 */

import React from 'react';
import {
  IonItem,
  IonLabel,
  IonList,
  IonListHeader,
  IonRadio,
  IonRadioGroup,
} from '@ionic/react';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import InfoPopover from '@/core/components/InfoPopover';
import type {
  CommunityArea,
  CommunityGeoLevel,
} from '@my-eb-app/shared/schemas/budget-tracker';

const GEO_OPTIONS: { level: CommunityGeoLevel; label: string }[] = [
  { level: 'N', label: 'National' },
  { level: 'S', label: 'Your state' },
  { level: 'C', label: 'Your city' },
  { level: 'P', label: 'Your ZIP' },
];

interface CommunitySettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  geo: CommunityGeoLevel;
  availableLevels: CommunityGeoLevel[];
  onGeoChange: (level: CommunityGeoLevel) => void;
  area: CommunityArea | null;
  /** Over-time chart only: pick which product the trend shows. */
  products?: { prod: string; name: string }[];
  product?: string | null;
  onProductChange?: (prod: string) => void;
}

const CommunitySettingsModal: React.FC<CommunitySettingsModalProps> = ({
  isOpen,
  onClose,
  geo,
  availableLevels,
  onGeoChange,
  area,
  products,
  product,
  onProductChange,
}) => (
  <StandardModalLayout
    isOpen={isOpen}
    onClose={onClose}
    title="Chart options"
    hideSave
  >
    <IonList data-testid="community-settings">
      {products && products.length > 0 && onProductChange && (
        <>
          <IonListHeader>Product</IonListHeader>
          <IonRadioGroup
            value={product ?? undefined}
            onIonChange={(e) => onProductChange(e.detail.value)}
          >
            {products.map((p) => (
              <IonItem key={p.prod} data-testid={`community-product-${p.prod}`}>
                <IonLabel>{p.name}</IonLabel>
                <IonRadio slot="end" value={p.prod} />
              </IonItem>
            ))}
          </IonRadioGroup>
        </>
      )}

      <IonListHeader style={{ marginTop: products ? '8px' : undefined }}>
        <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
          Area level
          <InfoPopover
            content="Choose how local the comparison is. National compares across the whole country; the others compare against the state, city, or ZIP you saved. Levels marked still building do not have enough nearby data yet."
            iconSize={18}
          />
        </span>
      </IonListHeader>
      <IonRadioGroup
        value={geo}
        onIonChange={(e) => onGeoChange(e.detail.value as CommunityGeoLevel)}
      >
        {GEO_OPTIONS.map((o) => {
          const enabled = availableLevels.includes(o.level);
          const label = o.level === 'C' && area?.city ? area.city : o.label;
          return (
            <IonItem
              key={o.level}
              disabled={!enabled}
              data-testid={`community-geo-${o.level}`}
            >
              <IonLabel className="ion-text-wrap">
                {label}
                {!enabled && (
                  <p style={{ fontSize: '0.8rem' }}>still building</p>
                )}
              </IonLabel>
              <IonRadio slot="end" value={o.level} disabled={!enabled} />
            </IonItem>
          );
        })}
      </IonRadioGroup>
    </IonList>
  </StandardModalLayout>
);

export default CommunitySettingsModal;
