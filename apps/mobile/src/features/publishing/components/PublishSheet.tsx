/**
 * PublishSheet - publish (or re-publish) a shopping list or recipe to the owner's
 * public profile (shopping-list + recipes plan, sections 8, 11; D8). The viral
 * loop's entry point.
 *
 * Two in-place steps in one StandardModalLayout (the layout does not auto-close on
 * save, so the parent keeps it open and we swap the body):
 *   1. Configure: an explanation of what publishing shares (the price-free
 *      snapshot, NEVER your prices or stores, D8) + the one optional opt-in, a
 *      rounded headline total to disclose (off by default). Save publishes.
 *   2. Result: the public link with a Share / Copy button, then Done.
 *
 * It is generic over lists and recipes: the parent passes `onPublish` (which calls
 * the right `publishList`/`publishRecipe`) and `onShare`, so this component owns no
 * entity knowledge beyond `kind` (for wording) and `sourceId` (to detect an
 * existing published snapshot for re-publish wording). `onPublish` THROWS on
 * failure and
 * StandardModalLayout surfaces it and keeps the sheet open (CLAUDE.md modal rule);
 * no try/catch here.
 */

import React, { useEffect, useState } from 'react';
import {
  IonItem,
  IonInput,
  IonToggle,
  IonNote,
  IonText,
  IonButton,
  IonIcon,
} from '@ionic/react';
import { shareOutline } from 'ionicons/icons';
import { NumberUtils } from '@my-eb-app/shared';
import type {
  PublishedItemSet,
  PublishHeadline,
} from '@my-eb-app/shared/schemas/budget-tracker';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import InfoPopover from '@/core/components/InfoPopover';
import { publishingApiService } from '../services/PublishingApiService';
import '../publishing.scss';

interface PublishSheetProps {
  isOpen: boolean;
  onClose: () => void;
  /** 'list' or 'recipe' - wording only. */
  kind: 'list' | 'recipe';
  /** Source entity id in the owner's budget; used to detect an existing published snapshot (re-publish wording). */
  sourceId: string;
  /** Publish with the chosen opt-ins. Throws on failure (layout shows it). */
  onPublish: (opts: PublishHeadline) => Promise<PublishedItemSet>;
  /** Share/copy the published artifact's public link. */
  onShare: (published: Pick<PublishedItemSet, 'slug' | 'title'>) => void;
}

const PublishSheet: React.FC<PublishSheetProps> = ({
  isOpen,
  onClose,
  kind,
  sourceId,
  onPublish,
  onShare,
}) => {
  const [discloseTotal, setDiscloseTotal] = useState(false);
  const [totalText, setTotalText] = useState('');
  const [published, setPublished] = useState<PublishedItemSet | null>(null);
  const [alreadyPublished, setAlreadyPublished] = useState(false);

  // Reset to the configure step each time the sheet opens.
  useEffect(() => {
    if (isOpen) {
      setDiscloseTotal(false);
      setTotalText('');
      setPublished(null);
    }
  }, [isOpen]);

  // Detect an existing published snapshot of this entity so re-publishing says
  // "Update" / "The link stays the same" instead of reading like a first
  // publish. Detection failing (offline, server error) just keeps the
  // first-publish wording; publishing itself is unaffected.
  useEffect(() => {
    if (!isOpen) return;
    setAlreadyPublished(false);
    let cancelled = false;
    publishingApiService
      .listOwnPublished()
      .then((items) => {
        if (cancelled) return;
        setAlreadyPublished(
          items.some((item) =>
            kind === 'recipe'
              ? item.srcRecipeId === sourceId
              : item.srcListId === sourceId,
          ),
        );
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isOpen, kind, sourceId]);

  // Parse the optional headline total (dollars typed) into integer cents; an
  // empty / non-numeric / negative value discloses nothing.
  const headlineCents = (() => {
    if (!discloseTotal) return undefined;
    const dollars = Number.parseFloat(totalText);
    if (!Number.isFinite(dollars) || dollars < 0) return undefined;
    return Math.round(dollars * 100);
  })();

  const noun = kind === 'recipe' ? 'recipe' : 'list';

  const handleSave = async () => {
    const result = await onPublish(
      headlineCents !== undefined ? { headlineTotal: headlineCents } : {},
    );
    // Stay open and show the link (the layout does not auto-close).
    setPublished(result);
  };

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title={
        published
          ? 'Published'
          : alreadyPublished
            ? `Update published ${noun}`
            : `Publish ${noun}`
      }
      onSave={published ? undefined : handleSave}
      hideSave={!!published}
    >
      {published ? (
        <>
          <IonText className="publish-sheet__done">
            <p>
              Your {noun} is live. Anyone with the link can view it and add it
              to their own budget, priced for their kitchen.
            </p>
          </IonText>
          <IonItem>
            <IonInput
              label="Public link"
              labelPlacement="stacked"
              readonly
              value={`${typeof window !== 'undefined' ? window.location.origin : ''}/published/${published.slug}`}
              aria-label="Public link"
            />
          </IonItem>
          <IonButton
            expand="block"
            className="publish-sheet__share"
            onClick={() => onShare(published)}
          >
            <IonIcon slot="start" icon={shareOutline} />
            Share link
          </IonButton>
        </>
      ) : (
        <>
          <IonText color="medium" className="publish-sheet__hint">
            <p>
              {alreadyPublished
                ? `Re-publish this ${noun} to refresh its public copy with the latest items. The link stays the same.`
                : `Publish this ${noun} to your profile and get a link to share. We copy the items only, never your prices or your stores.`}
            </p>
          </IonText>
          <IonItem>
            <IonToggle
              checked={discloseTotal}
              onIonChange={(e) => setDiscloseTotal(e.detail.checked)}
            >
              Show a rough total on the public copy
            </IonToggle>
            <span slot="end">
              <InfoPopover
                content="Shows a rounded, approximate total on the public copy so viewers get a sense of the cost. Your exact prices and the stores you shopped at are never shared."
                iconSize={18}
              />
            </span>
          </IonItem>
          {discloseTotal && (
            <IonItem>
              <IonInput
                label="Rough total"
                labelPlacement="stacked"
                type="number"
                inputmode="decimal"
                min="0"
                value={totalText}
                placeholder="0.00"
                aria-label="Rough total"
                onIonInput={(e) => setTotalText(e.detail.value ?? '')}
              />
            </IonItem>
          )}
          {headlineCents !== undefined && (
            <IonText color="medium" className="publish-sheet__hint">
              <IonNote>
                Viewers will see about{' '}
                {NumberUtils.formatCurrency(headlineCents, 'USD')}.
              </IonNote>
            </IonText>
          )}
        </>
      )}
    </StandardModalLayout>
  );
};

export default PublishSheet;
