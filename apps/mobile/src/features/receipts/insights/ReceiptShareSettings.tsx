/**
 * Community Prices settings (Plan 2.5). Lives in the Settings page; the Shared
 * Receipts panel links here rather than embedding controls. Owns the share
 * opt-in toggle and, as a visually distinct sub-section, the user's comparison
 * area (state / city / ZIP). The two are deliberately separated: the toggle
 * controls whether you contribute, while the area only chooses which community
 * prices your charts compare against. The area never changes how your scanned
 * receipts are located (those are always tagged from the store address printed
 * on the receipt). Persisted via the existing useReceiptSharing hook. No
 * fabricated data; backend unchanged.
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

/** Why the area is separate from contributing: it only changes what you SEE,
 *  never what you contribute. Directly answers the common worry that picking an
 *  area re-tags the receipts you scan. */
const AREA_INFO =
  'This only sets which area you compare against in your charts. It never ' +
  'changes what you contribute: every receipt you scan is counted under the ' +
  'store location printed on the receipt, no matter where you are when you ' +
  'scan it. Enter a ZIP, a city, a state, or any combination, and the ' +
  'comparison uses whatever you provide.';

/** Section title with its own info popover. Both sub-sections (contribute vs
 *  comparison area) render through it so each reads as a distinct setting. */
const SectionHeading: React.FC<{ title: string; info: string }> = ({
  title,
  info,
}) => (
  <div
    className="share-settings__heading"
    style={{ display: 'flex', alignItems: 'center', gap: '6px' }}
  >
    <h3 style={{ margin: 0 }}>{title}</h3>
    <InfoPopover content={info} iconSize={18} />
  </div>
);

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
          <FieldLabel
            label="State"
            info="The state we use to compare your prices against nearby shoppers. This is your area, not the store printed on a receipt."
          />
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
          <FieldLabel
            label="City"
            info="The city we use to find local price comparisons. Leave it blank to compare by state only."
          />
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
          <FieldLabel
            label="ZIP code"
            info="Your ZIP code, for the most local price comparisons we can show. Optional."
          />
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
      <section className="share-settings__section">
        <IonItem lines="none">
          <IonLabel>
            <SectionHeading
              title="Contribute to Community Prices"
              info={CONTRIBUTE_INFO}
            />
            <p>
              Add anonymized prices from your receipts to the community pool.
              This is what unlocks the price comparisons below.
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
      </section>

      {sharing && (
        <section
          className="share-settings__section share-settings__section--area"
          data-testid="share-area-section"
        >
          <SectionHeading title="Your area for comparison" info={AREA_INFO} />
          <p className="share-settings__section-desc">
            Pick the area whose prices your comparison charts use. This only
            changes what you see; it never affects how the receipts you scan are
            counted.
          </p>
          <AreaForm initial={settings.area} onSave={setArea} />
        </section>
      )}

      <IonNote className="share-settings__note">
        Only anonymized prices are ever contributed, never your receipt images
        or any personal information. You can turn this off any time.
      </IonNote>
    </div>
  );
};

export default ReceiptShareSettings;
