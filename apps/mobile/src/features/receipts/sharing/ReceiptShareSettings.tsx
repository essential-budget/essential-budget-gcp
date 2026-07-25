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
  IonList,
  IonNote,
  IonSpinner,
} from '@ionic/react';
import type { ReceiptShareArea } from '@my-eb-app/shared/schemas/budget-tracker';
import { useReceiptSharing } from './useReceiptSharing';
import { EBToggle } from '@/core/components/EBToggle';
import FieldLabel from '@/core/components/FieldLabel';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import './ReceiptShareSettings.scss';

const CONTRIBUTION_STATEMENT =
  'By turning this on, I agree that eligible anonymized prices from all ' +
  'receipts in my account may be contributed to Community Prices and combined ' +
  'into aggregate statistics sold to businesses. Receipt images and ' +
  'identifying information are not included.';

/** Why the area is separate from contributing: it only changes what you SEE,
 *  never what you contribute. Directly answers the common worry that picking an
 *  area re-tags the receipts you scan. */
const AREA_INFO =
  'This optional ZIP only sets which area you compare against in your charts. ' +
  'It never changes what you contribute: every receipt you scan is counted ' +
  'under the store location printed on the receipt, no matter where you are ' +
  'when you scan it.';

const ContributionDetailsModal: React.FC<{
  isOpen: boolean;
  onClose: () => void;
}> = ({ isOpen, onClose }) => (
  <StandardModalLayout
    isOpen={isOpen}
    onClose={onClose}
    title="Community Prices Details"
    hideSave
    useReadableFonts
    className="share-settings__details-modal"
  >
    <div className="share-settings__details">
      <p className="share-settings__details-intro">
        Review what contributing means before you turn on Community Prices.
      </p>

      <div
        className="share-settings__details-scroll"
        data-testid="share-details-scroll"
        tabIndex={0}
      >
        <h3>What is contributed</h3>
        <p>
          When this is on, Community Prices is an account-level setting.
          Eligible item prices from all receipts in your account may be
          contributed automatically, including receipts you scanned before
          turning it on and receipts you scan later.
        </p>

        <h3>How the data may be used</h3>
        <p>
          These anonymized prices may be pooled into aggregate statistics that
          the app sells to businesses such as researchers and retailers to help
          keep the app free.
        </p>

        <h3>What is not included</h3>
        <p>
          The contribution never includes your receipt images, your name, raw
          receipt text, or anything that identifies you.
        </p>

        <h3>Privacy protections</h3>
        <p>
          Prices appear only combined with many other shoppers, so they cannot
          be traced back to you.
        </p>

        <h3>Turning it off</h3>
        <p>
          Turning this off stops new contributions. If you delete your account,
          your receipt images are deleted too, unless a receipt is in a budget
          you share with other people, where it stays for them.
        </p>
      </div>
    </div>
  </StandardModalLayout>
);

/** Optional ZIP for local comparison charts. Contribution itself does not
 * require a ZIP. */
const AreaForm: React.FC<{
  initial: ReceiptShareArea;
  onSave: (area: ReceiptShareArea) => Promise<unknown>;
}> = ({ initial, onSave }) => {
  const [postal, setPostal] = useState(initial.postal ?? '');
  const [saving, setSaving] = useState(false);
  const clean = (v: string) => (v.trim() === '' ? null : v.trim());
  const cleanPostal = clean(postal);
  const initialPostal = initial.postal ?? null;
  const hasHiddenLegacyArea = !!(initial.state || initial.city);
  const hasSavedArea = !!(initial.state || initial.city || initial.postal);
  const canSave =
    (cleanPostal !== initialPostal || hasHiddenLegacyArea) && !saving;
  const saveLabel = cleanPostal
    ? 'Save ZIP'
    : hasSavedArea
      ? 'Clear comparison area'
      : 'Save ZIP';

  const save = async () => {
    setSaving(true);
    await onSave({
      country: cleanPostal ? 'US' : null,
      state: null,
      city: null,
      postal: cleanPostal,
    });
    setSaving(false);
  };

  return (
    <div className="share-settings__area" data-testid="shared-area-form">
      <IonItem lines="none">
        <div style={{ width: '100%' }}>
          <IonInput
            className="no-underline"
            aria-label="Optional ZIP code"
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
        {saveLabel}
      </IonButton>
    </div>
  );
};

const ReceiptShareSettings: React.FC = () => {
  const { settings, isLoading, setEnabled, setArea } = useReceiptSharing();
  const [detailsOpen, setDetailsOpen] = useState(false);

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
        <IonList lines="none" className="share-settings__list">
          <IonItem lines="none" className="share-settings__toggle-item">
            <IonLabel>
              <h3>Anonymized price contribution</h3>
              <IonNote
                className="share-settings__consent"
                color="medium"
                data-testid="share-consent"
              >
                {CONTRIBUTION_STATEMENT}
              </IonNote>
            </IonLabel>
            <EBToggle
              slot="end"
              checked={sharing}
              data-testid="share-toggle"
              aria-label="Contribute to Community Prices"
              onIonChange={(e) => void setEnabled(e.detail.checked)}
            />
          </IonItem>
        </IonList>

        <div className="share-settings__details-row">
          <IonButton
            className="share-settings__details-button"
            data-testid="share-details-button"
            fill="outline"
            size="small"
            onClick={() => setDetailsOpen(true)}
          >
            Review details
          </IonButton>
        </div>
      </section>

      {sharing && (
        <section
          className="share-settings__section share-settings__section--area"
          data-testid="share-area-section"
        >
          <FieldLabel
            label="Your area for comparison"
            info={AREA_INFO}
            stacked
          />
          <p className="share-settings__section-desc">
            Add a ZIP if you want local comparison charts. This is optional and
            only changes what you see; it never affects which receipt prices you
            contribute.
          </p>
          <AreaForm initial={settings.area} onSave={setArea} />
        </section>
      )}

      <ContributionDetailsModal
        isOpen={detailsOpen}
        onClose={() => setDetailsOpen(false)}
      />
    </div>
  );
};

export default ReceiptShareSettings;
