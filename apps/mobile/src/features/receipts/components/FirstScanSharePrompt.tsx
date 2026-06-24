/**
 * First-scan sharing consent prompt (Plan 2 decision 7).
 *
 * The "share my receipts" toggle is OFF by default, so to keep it from being
 * silently off and forgotten the user is asked to make an ACTIVE choice on
 * their first scan. This is a genuine choice, NOT a pre-ticked / defaulted-on
 * box: two equally-weighted options, "Share my receipts" and "Not now", with
 * neither pre-selected, so the consent stays valid. Either choice is recorded
 * (so it never re-prompts); dismissing without choosing leaves the decision
 * open and asks again after a later scan.
 */

import React from 'react';
import { IonActionSheet } from '@ionic/react';

interface FirstScanSharePromptProps {
  isOpen: boolean;
  /** The user made an explicit choice: true = Share, false = Not now. */
  onChoice: (share: boolean) => void;
  /** Dismissed without choosing (backdrop) - no decision recorded. */
  onDismiss: () => void;
}

const FirstScanSharePrompt: React.FC<FirstScanSharePromptProps> = ({
  isOpen,
  onChoice,
  onDismiss,
}) => (
  <IonActionSheet
    isOpen={isOpen}
    data-testid="first-scan-share-prompt"
    header="Contribute to Community Prices?"
    subHeader="Contribute anonymized prices to unlock community comparisons (you vs your area). Only prices are contributed, never your receipt images or any personal info, and you can change this any time."
    onDidDismiss={onDismiss}
    buttons={[
      {
        text: 'Contribute',
        // No `role`, so neither button is styled as the default choice.
        handler: () => onChoice(true),
        cssClass: 'first-scan-share-prompt__share',
      },
      {
        text: 'Not now',
        handler: () => onChoice(false),
        cssClass: 'first-scan-share-prompt__decline',
      },
    ]}
  />
);

export default FirstScanSharePrompt;
