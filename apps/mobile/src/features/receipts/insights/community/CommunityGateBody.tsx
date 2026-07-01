/**
 * The card-free recruiting / opt-in states shown by a community chart before it
 * has pooled data (Plan 2.5; decisions 6/8/10). Comparisons appear when MORE
 * NEIGHBORS share, never by the same user re-scanning, so every gate leads with
 * the value exchange or an invite; the area-still-filling case shows progress as
 * a coarse percentage rounded to the nearest 25% (never a raw count). Sharing is
 * configured on the Settings page, so these states link there rather than
 * embedding controls.
 */

import React from 'react';
import { IonButton, IonNote, IonProgressBar } from '@ionic/react';
import { useNavigation } from '@/core/hooks/useNavigation';
import { ROUTES } from '@/core/features/app/Routes';
import type { CommunityDashboard } from '@my-eb-app/shared/schemas/budget-tracker';
import { areaName } from '../communityLabels';
import { shareInvite } from '../shareInvite';
import { InsightsTelemetry } from '../insightsTelemetry';
import type { CommunityGateState } from './communityGate';

/** A quiet text link into the Settings page, where sharing is configured. */
const SettingsLink: React.FC<{ label: string }> = ({ label }) => {
  const { navigate } = useNavigation();
  return (
    <button
      type="button"
      className="shared-settings-link"
      data-testid="shared-settings-link"
      onClick={() => navigate(ROUTES.USER_SETTINGS)}
    >
      {label}
    </button>
  );
};

interface CommunityGateBodyProps {
  state: Exclude<CommunityGateState, 'loading' | 'eligible'>;
  dashboard: CommunityDashboard | null;
}

const CommunityGateBody: React.FC<CommunityGateBodyProps> = ({
  state,
  dashboard,
}) => {
  const area = dashboard?.area ?? null;
  // Coarse percentage (nearest 25%); 100 only when the area is unlocked (k
  // reached), so it doubles as the "your area is live" signal.
  const areaProgress = dashboard?.areaProgressPercent ?? 0;
  const areaActive = areaProgress === 100;

  const handleInvite = async () => {
    const name = areaName(area);
    const outcome = await shareInvite({
      title: 'Build community grocery prices',
      text: `Help build grocery prices for ${name}. The more people near me share their receipts, the better we all see what a fair price is.`,
    });
    InsightsTelemetry.buildAreaShare(outcome);
  };

  return (
    <div className="community-gate" data-testid={`community-gate-${state}`}>
      {state === 'optin' && (
        <>
          <p className="shared-receipts__lead">
            See how what you pay compares to other shoppers near you. The more
            people share, the sharper the picture gets for everyone in your
            area.
          </p>
          <SettingsLink label="Turn on community prices in Settings" />
        </>
      )}

      {state === 'relock' && (
        <p className="shared-receipts__lead">
          Scan a receipt to keep community prices. Community Prices stays open
          while you are contributing (one receipt every 30 days).
        </p>
      )}

      {state === 'setarea' && (
        <>
          <p className="shared-receipts__lead">
            Add an optional ZIP to see local comparison charts. It only changes
            what you see; it does not affect which receipt prices you
            contribute.
          </p>
          <SettingsLink label="Add ZIP in Settings" />
        </>
      )}

      {state === 'buildarea' &&
        (areaActive ? (
          <>
            <p
              className="shared-receipts__lead"
              data-testid="buildarea-products"
            >
              Community prices for {areaName(area)} are live. A few more
              neighbors need to share these products before your comparison
              shows up here. Invite shoppers near you to fill them in.
            </p>
            <IonButton
              className="shared-receipts__cta"
              data-testid="buildarea-share"
              onClick={() => void handleInvite()}
            >
              Invite neighbors
            </IonButton>
          </>
        ) : (
          <>
            <p className="shared-receipts__lead">
              {areaName(area)} is building toward community prices. Invite
              neighbors to share their receipts and unlock comparisons for
              everyone here.
            </p>
            <div className="shared-buildarea" data-testid="buildarea-progress">
              <IonProgressBar value={areaProgress / 100} />
              <IonNote className="shared-buildarea__pct">
                {areaProgress}% of the way to unlocking {areaName(area)}
              </IonNote>
            </div>
            <IonButton
              className="shared-receipts__cta"
              data-testid="buildarea-share"
              onClick={() => void handleInvite()}
            >
              Invite neighbors
            </IonButton>
          </>
        ))}

      {/* optin + setarea carry their own Settings link above; relock + buildarea
          get the generic "Manage sharing" link + the provenance note here. */}
      {(state === 'relock' || state === 'buildarea') && (
        <>
          <SettingsLink label="Manage sharing in Settings" />
          <IonNote className="shared-receipts__note">
            Compared to anonymized prices from shoppers near you.
          </IonNote>
        </>
      )}
    </div>
  );
};

export default CommunityGateBody;
