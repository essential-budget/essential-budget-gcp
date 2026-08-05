/**
 * A recipe's photo gallery (recipe photos plan, slice P.8b).
 *
 * Built on the shared scroll-snap deck (`core/components/ImageCarousel`), not a
 * second carousel, with overlay arrows, a Primary badge, a Make Primary action
 * and a delete control.
 *
 * ADDING LIVES IN THE PAGE TOOLBAR, not here. An empty gallery renders nothing
 * at all: most recipes have no photos, and a permanent "No photos yet" block
 * above the ingredients made the absence of a secondary feature outrank the
 * recipe itself.
 *
 * Viewing is free for anyone with budget access; the premium gate is on adding
 * and lives with the toolbar action. `canEdit={false}` gives the same deck with
 * no controls at all, which is what the PUBLIC published page renders: arrows,
 * dots, counter and fullscreen intact, nothing that mutates.
 *
 * Uploads are NOT optimistic (see the hook). A photo does not exist until the
 * server has processed and moderated it, so a spinner shows rather than a
 * thumbnail that moderation may then withdraw.
 */

import React, { useRef, useState } from 'react';
import { IonButton, IonSpinner } from '@ionic/react';
import { starOutline, trashOutline } from 'ionicons/icons';
import { IconButton } from '@/core/components/IconButton';
import { ImageCarousel } from '@/core/components/ImageCarousel';
import ZoomableImage from '@/core/components/ZoomableImage';
import { useFullscreenOverlay } from '@/core/contexts/FullscreenOverlayContext';
/**
 * All the deck needs of a photo: which object to fetch, and whether to show the
 * Primary badge. Narrower than `RecipeImage` on purpose, so the PUBLIC page can
 * pass a published snapshot's images without fabricating a sha256, a byte count
 * and a creation time it does not have and the gallery never reads.
 * `RecipeImage` is structurally assignable to it, so the owner's page passes its
 * own rows unchanged.
 */
export interface GalleryImage {
  id: string;
  prim: boolean;
}

export interface RecipeImageGalleryProps {
  images: GalleryImage[];
  /** Byte URL for a photo, built from ids by the service. */
  imageUrl: (imageId: string, variant: 'image' | 'thumb') => string;
  /**
   * Whether the viewer may change the gallery. False on the PUBLIC published
   * page, where there is nothing to mutate and no one authenticated to do it.
   */
  canEdit?: boolean;
  /** Omitted on a read-only gallery, which has no mutation to wire. */
  onDelete?: (imageId: string) => void;
  onSetPrimary?: (imageId: string) => void;
  isUploading?: boolean;
}

export const RecipeImageGallery: React.FC<RecipeImageGalleryProps> = ({
  images,
  imageUrl,
  canEdit = true,
  onDelete,
  onSetPrimary,
  isUploading = false,
}) => {
  const { showFullscreen, hideFullscreen } = useFullscreenOverlay();
  const wrapRef = useRef<HTMLDivElement>(null);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);

  // A recipe with no photos renders NOTHING. Adding lives in the toolbar
  // beside Edit, Publish and Delete, so an empty gallery has nothing to say and
  // would otherwise push the recipe itself down the page on every recipe that
  // has no pictures, which is most of them.
  if (images.length === 0) {
    return isUploading ? (
      <div className="recipe-gallery recipe-gallery--uploading">
        <IonSpinner name="crescent" data-testid="recipe-photo-uploading" />
      </div>
    ) : null;
  }

  const openFullscreen = (url: string) =>
    showFullscreen(
      <ZoomableImage
        src={url}
        alt="Recipe photo"
        testId="recipe-photo-fullscreen"
        onSwipeDown={hideFullscreen}
      />,
      wrapRef.current,
    );

  const overlay = (i: number) => {
    const image = images[i];
    if (!image) return null;
    return (
      <div className="recipe-gallery__overlay">
        {image.prim ? (
          <span
            className="recipe-gallery__badge"
            data-testid={`recipe-photo-primary-badge-${image.id}`}
          >
            Primary
          </span>
        ) : (
          canEdit && (
            <IconButton
              ionIcon={starOutline}
              onClick={() => onSetPrimary?.(image.id)}
              ariaLabel="Make this the primary photo"
              className="recipe-gallery__action"
              testId={`recipe-photo-make-primary-${image.id}`}
            />
          )
        )}
        {canEdit &&
          (confirmingId === image.id ? (
            <IonButton
              size="small"
              color="danger"
              onClick={() => {
                setConfirmingId(null);
                onDelete?.(image.id);
              }}
              data-testid={`recipe-photo-delete-confirm-${image.id}`}
            >
              Delete Photo
            </IonButton>
          ) : (
            <IconButton
              ionIcon={trashOutline}
              onClick={() => setConfirmingId(image.id)}
              ariaLabel="Delete this photo"
              className="recipe-gallery__action"
              testId={`recipe-photo-delete-${image.id}`}
            />
          ))}
      </div>
    );
  };

  return (
    <div className="recipe-gallery">
      <ImageCarousel
        urls={images.map((i) => imageUrl(i.id, 'image'))}
        wrapRef={wrapRef}
        classPrefix="recipe-gallery-deck"
        imageClassName="recipe-gallery-image"
        showArrows
        labels={{
          slideAlt: (i, total) => `Recipe photo ${i + 1} of ${total}`,
          expandLabel: (i) => `View recipe photo ${i + 1} fullscreen`,
          dotLabel: (i) => `Go to recipe photo ${i + 1}`,
          previousLabel: 'Previous recipe photo',
          nextLabel: 'Next recipe photo',
        }}
        testIds={{
          carousel: 'recipe-photo-carousel',
          counter: 'recipe-photo-counter',
          expand: (i) => `recipe-photo-expand-${i}`,
          previous: 'recipe-photo-prev',
          next: 'recipe-photo-next',
        }}
        onExpand={(url) => openFullscreen(url)}
        renderSlideOverlay={overlay}
      />
      {isUploading && (
        <IonSpinner name="crescent" data-testid="recipe-photo-uploading" />
      )}
    </div>
  );
};

export default RecipeImageGallery;
