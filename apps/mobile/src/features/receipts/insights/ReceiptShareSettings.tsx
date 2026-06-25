/**
 * Community Prices settings (Plan 2.5). Lives in the Settings page; the Shared
 * Receipts panel links here rather than embedding controls. Owns the share
 * opt-in toggle and the user's community area (state / city / ZIP), persisted
 * via the existing useReceiptSharing hook. No fabricated data; backend
 * unchanged.
 */

import React, { useState } from 'react';
import {
  IonButton,
  IonInput,
  IonItem,
  IonLabel,
  IonNote,
  IonSelect,
  IonSelectOption,
  IonSpinner,
  IonToggle,
} from '@ionic/react';
import { US_STATES } from './usStates';
import type { ReceiptShareArea } from '@my-eb-app/shared/schemas/budget-tracker';
import { useReceiptSharing } from './useReceiptSharing';
import InfoPopover from '@/core/components/InfoPopover';
import FieldLabel from '@/core/components/FieldLabel';

/** Privacy + deletion explainer shown in the Contribute info popover. */
const CONTRIBUTE_INFO =
  'Community Prices uses only anonymized prices from your receipts to show how ' +
  'your spending compares with shoppers near you. We never share your receipt ' +
  'images, your name, or anything that identifies you, and prices appear only ' +
  'combined with many other shoppers, so they cannot be traced back to you. ' +
  'Turn this off any time to stop contributing new prices. If you delete your ' +
  'account, your receipt images are deleted too, unless a receipt is in a ' +
  'budget you share with other people, where it stays for them.';

/** Lets the user set their area at any granularity: a ZIP, a city, a state, or
 * any combination. The comparison uses whatever they provide. */
const AreaForm: React.FC<{
  initial: ReceiptShareArea;
  onSave: (area: ReceiptShareArea) => Promise<unknown>;
}> = ({ initial, onSave }) => {
  const [stateVal, setStateVal] = useState(initial.state ?? '');
  const [city, setCity] = useState(initial.city ?? '');
  const [postal, setPostal] = useState(initial.postal ?? '');
  const [saving, setSaving] = useState(false);
  const clean = (v: string) => (v.trim() === '' ? null : v.trim());
  const canSave =
    !!(clean(stateVal) || clean(city) || clean(postal)) && !saving;

  const save = async () => {
    setSaving(true);
    await onSave({
      country: 'US',
      state: clean(stateVal),
      city: clean(city),
      postal: clean(postal),
    });
    setSaving(false);
  };

  return (
    <div className="share-settings__area" data-testid="shared-area-form">
      <IonItem lines="none">
        <div style={{ width: '100%' }}>
          <FieldLabel label="State" />
          <IonSelect
            aria-label="State"
            placeholder="Select a state"
            interface="popover"
            value={stateVal}
            data-testid="area-state"
            onIonChange={(e) => setStateVal(e.detail.value ?? '')}
          >
            {US_STATES.map((s) => (
              <IonSelectOption key={s.code} value={s.code}>
                {s.name}
              </IonSelectOption>
            ))}
          </IonSelect>
        </div>
      </IonItem>
      <IonItem lines="none">
        <div style={{ width: '100%' }}>
          <FieldLabel label="City" />
          <IonInput
            className="no-underline"
            aria-label="City"
            placeholder="e.g. Sacramento"
            value={city}
            data-testid="area-city"
            onIonInput={(e) => setCity(e.detail.value ?? '')}
          />
        </div>
      </IonItem>
      <IonItem lines="none">
        <div style={{ width: '100%' }}>
          <FieldLabel label="ZIP code" />
          <IonInput
            className="no-underline"
            aria-label="ZIP code"
            placeholder="e.g. 95814"
            value={postal}
            data-testid="area-postal"
            onIonInput={(e) => setPostal(e.detail.value ?? '')}
          />
        </div>
      </IonItem>
      <IonButton
        disabled={!canSave}
        data-testid="area-save"
        onClick={() => void save()}
      >
        Save my area
      </IonButton>
    </div>
  );
};

const ReceiptShareSettings: React.FC = () => {
  const { settings, isLoading, setEnabled, setArea } = useReceiptSharing();

  if (isLoading || !settings) {
    return (
      <div
        className="share-settings__loading"
        data-testid="share-settings-loading"
      >
        <IonSpinner />
      </div>
    );
  }

  const sharing = settings.enabled;

  return (
    <div className="share-settings" data-testid="receipt-share-settings">
      <IonItem lines="none">
        <IonLabel>
          <div
            className="share-settings__heading"
            style={{ display: 'flex', alignItems: 'center', gap: '6px' }}
          >
            <h3 style={{ margin: 0 }}>Contribute to Community Prices</h3>
            <InfoPopover content={CONTRIBUTE_INFO} iconSize={18} />
          </div>
          <p>
            Contribute anonymized prices so you can compare what you pay with
            shoppers in your area.
          </p>
        </IonLabel>
        <IonToggle
          slot="end"
          checked={sharing}
          data-testid="share-toggle"
          aria-label="Contribute to Community Prices"
          onIonChange={(e) => void setEnabled(e.detail.checked)}
        />
      </IonItem>

      {sharing && <AreaForm initial={settings.area} onSave={setArea} />}

      <IonNote className="share-settings__note">
        Only anonymized prices are ever contributed, never your receipt images
        or any personal information. You can turn this off any time.
      </IonNote>
    </div>
  );
};

export default ReceiptShareSettings;
