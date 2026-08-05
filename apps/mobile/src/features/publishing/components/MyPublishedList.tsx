/**
 * "My published lists & recipes" - the owner's management surface for everything
 * they have published, surfaced on their profile (the public profile page, owner
 * only tab). Budget-agnostic: reads via `PublishingApiService.listOwnPublished`
 * and unpublishes via the owner-scoped `/api/published-by-me` endpoint, so it
 * needs no budget context. Each row opens the public snapshot at
 * `/published/:slug`, shares its link, or unpublishes (slide action).
 *
 * Self-contained (own fetch + state) so it can drop into the profile page without
 * threading data through that page's segment/grid machinery.
 */
import React, { useCallback, useEffect, useState } from 'react';
import {
  IonButton,
  IonIcon,
  IonItem,
  IonItemOption,
  IonItemOptions,
  IonItemSliding,
  IonLabel,
  IonList,
  IonNote,
  IonText,
} from '@ionic/react';
import { globeOutline, openOutline, shareOutline } from 'ionicons/icons';
import { useNavigation } from '@/core/hooks/useNavigation';
import { useApiRequest } from '@/core/hooks/useApiRequest';
import { useAppToast } from '@/core/hooks/useAppToast';
import { ROUTES } from '@/core/features/app/Routes';
import DelayedSpinner from '@/core/components/DelayedSpinner';
import type { PublishedItemSet } from '@my-eb-app/shared/schemas/budget-tracker';
import { publishingApiService } from '../services/PublishingApiService';
import { sharePublicLink } from '../publicLink';
import '@/features/shopping/components/shopping.scss';
import '../publishing.scss';

const MyPublishedList: React.FC = () => {
  const { navigate } = useNavigation();
  const { request } = useApiRequest();
  const { presentSuccess, presentError } = useAppToast();

  const [published, setPublished] = useState<PublishedItemSet[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const openPublicView = (slug: string) =>
    navigate(ROUTES.PUBLISHED_VIEW.replace(':slug', slug));

  const load = useCallback(async () => {
    setError(null);
    try {
      setPublished(await publishingApiService.listOwnPublished());
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Same feedback contract as the publish dialog's Share link button: the
  // OS share sheet is its own confirmation, but the clipboard fallback is
  // silent without a toast.
  const handleShare = async (item: PublishedItemSet) => {
    const result = await sharePublicLink(item.title, item.slug);
    if (result === 'copied') presentSuccess('Link copied');
    else if (result === 'failed')
      presentError('Could not share the link', 'share link');
  };

  const handleUnpublish = async (item: PublishedItemSet) => {
    // Optimistically drop the row; reconcile via refetch if the server rejects
    // (unpublish is idempotent server-side).
    setPublished((prev) => prev?.filter((p) => p.id !== item.id) ?? prev);
    const result = await request(
      (opts) => publishingApiService.unpublishOwn(item.id, opts),
      {
        context: 'unpublish',
        sseRequiresBudget: false,
        successMessage: 'Unpublished',
      },
    );
    if (!result.ok) void load();
  };

  const row = (item: PublishedItemSet) => (
    <IonItemSliding key={item.id}>
      <IonItem>
        <IonIcon
          slot="start"
          icon={globeOutline}
          aria-hidden="true"
          className="published-row__icon"
        />
        <IonLabel>
          {item.title}
          <IonNote className="published-row__kind">
            {' '}
            {item.kind === 'recipe' ? 'Recipe' : 'List'}
          </IonNote>
        </IonLabel>
        <IonButton
          slot="end"
          fill="clear"
          size="small"
          onClick={() => openPublicView(item.slug)}
          aria-label={`Open ${item.title}`}
        >
          <IonIcon slot="icon-only" icon={openOutline} />
        </IonButton>
        <IonButton
          slot="end"
          fill="clear"
          size="small"
          onClick={() => void handleShare(item)}
          aria-label={`Share ${item.title}`}
        >
          <IonIcon slot="icon-only" icon={shareOutline} />
        </IonButton>
      </IonItem>
      <IonItemOptions side="end">
        <IonItemOption
          color="danger"
          onClick={() => void handleUnpublish(item)}
          aria-label={`Unpublish ${item.title}`}
        >
          Unpublish
        </IonItemOption>
      </IonItemOptions>
    </IonItemSliding>
  );

  if (published === null && !error) {
    return <DelayedSpinner delay={0} />;
  }

  if (error) {
    return (
      <div className="shopping-empty">
        <IonText color="medium">
          <p>{error}</p>
        </IonText>
        <IonButton fill="outline" onClick={() => void load()}>
          Try again
        </IonButton>
      </div>
    );
  }

  if ((published?.length ?? 0) === 0) {
    return (
      <div className="shopping-empty">
        <IonIcon icon={globeOutline} className="shopping-empty__icon" />
        <h2>Nothing published yet</h2>
        <IonText color="medium">
          <p>
            Publish a shopping list or recipe to share it with a link. Anyone
            who opens it can add it to their own budget, priced for their
            kitchen.
          </p>
        </IonText>
      </div>
    );
  }

  return <IonList>{published?.map(row)}</IonList>;
};

export default MyPublishedList;
