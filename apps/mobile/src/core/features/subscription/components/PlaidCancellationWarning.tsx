import React from 'react';
import { Icon } from '@/core/components/Icon';
import { alertCircleOutline } from 'ionicons/icons';

/**
 * Warning banner shown in subscription management when user has Plaid-connected bank accounts.
 * Warns that cancelling will disconnect all linked bank accounts.
 *
 * The alert carries a border colour and NO background fill, per the house rule.
 * It used to paint `warning-tint` under `warning-shade` text: both are drawn
 * from the same token family, so they move together in every palette and the
 * pair measured 1.36:1 in light AND dark. No palette change could ever separate
 * them - it was broken by construction, not by a missed dark-mode value.
 *
 * With the fill gone the text returns to `--ion-text-color`, which
 * `ensureContrastOnSurfaces` guarantees against every theme surface (D-037), so
 * this reads correctly in both palettes and in custom themes the generator has
 * not seen. The icon keeps the semantic colour: it is redundant with the
 * sentence beside it, so WCAG 1.4.11 does not require 3:1 of it.
 */
export const PlaidCancellationWarning: React.FC = () => (
  <div
    style={{
      display: 'flex',
      alignItems: 'flex-start',
      gap: '8px',
      padding: '10px 12px',
      border: '1px solid var(--ion-color-warning)',
      borderRadius: '8px',
      fontSize: '0.85rem',
      lineHeight: '1.4',
      color: 'var(--ion-text-color)',
    }}
  >
    <Icon
      ionIcon={alertCircleOutline}
      size="1.1rem"
      color="var(--ion-color-warning-shade)"
    />
    <span>
      Cancelling your subscription will disconnect all linked bank accounts. To
      reconnect, you would need to create a new budget from Plaid after
      resubscribing.
    </span>
  </div>
);
