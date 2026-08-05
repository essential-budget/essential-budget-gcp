/**
 * PublishConfirmationModal - Confirm publishing a theme/icon set under CC0 license
 *
 * Publishing is permanent and one-way:
 * - Releases the work under CC0 (Public Domain)
 * - Revokes edit permissions (becomes read-only for everyone)
 * - Moves from "My" tab to "Community" tab permanently
 *
 * Requires a username for attribution. If username is not set,
 * shows a message with an "Edit Profile" button to create one.
 */

import React, { useState } from 'react';
import {
  IonButton,
  IonList,
  IonItem,
  IonLabel,
  IonContent,
} from '@ionic/react';
import {
  globeOutline,
  openOutline,
  alertCircleOutline,
  lockClosedOutline,
  personOutline,
  gridOutline,
} from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import { Browser } from '@capacitor/browser';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import { ProfileEditModal } from '@/core/features/user-account/components/ProfileEditModal';
import { useCurrentUserProfile } from '@/core/features/user-account/hooks/useCurrentUserProfile';
import { SubscriptionView } from '@/core/features/subscription/components/SubscriptionView';
import { subscriptionService } from '@/core/features/subscription/services/SubscriptionService';

/** Minimum number of icons required to publish an icon set */
const MIN_ICONS_FOR_PUBLISH = 20;

interface PublishConfirmationModalProps {
  isOpen: boolean;
  onDismiss: () => void;
  resourceType: 'theme' | 'icon set';
  resourceName: string;
  onPublish: () => Promise<void>;
  /** If null, shows "username required" message instead of publish confirmation */
  username: string | null;
  /** Whether the resource is already revoked */
  isRevoked?: boolean;
  /** Number of icons in the icon set (only required for icon sets) */
  iconCount?: number;
}

const CC0_LICENSE_URL = 'https://creativecommons.org/publicdomain/zero/1.0/';

export const PublishConfirmationModal: React.FC<
  PublishConfirmationModalProps
> = ({
  isOpen,
  onDismiss,
  resourceType,
  resourceName,
  onPublish,
  username: _usernameProp, // Unused - we use the hook for live updates
  isRevoked = false,
  iconCount,
}) => {
  const [isPublishing, setIsPublishing] = useState(false);
  const [isProfileEditOpen, setIsProfileEditOpen] = useState(false);
  const userIsPremium = subscriptionService.isPremium();
  const {
    profile: userProfile,
    hasUsername,
    updateProfile: updateUserProfile,
  } = useCurrentUserProfile();

  // Use username from hook for live updates after profile edit
  const username = userProfile?.username ?? null;

  const handlePublish = async () => {
    setIsPublishing(true);
    try {
      await onPublish();
      onDismiss();
    } finally {
      setIsPublishing(false);
    }
  };

  const handleOpenLicense = async () => {
    await Browser.open({ url: CC0_LICENSE_URL });
  };

  const handleEditProfile = () => {
    setIsProfileEditOpen(true);
  };

  const capitalizedType =
    resourceType.charAt(0).toUpperCase() + resourceType.slice(1);

  // Check if icon set has enough icons (only applies to icon sets, not themes)
  const hasEnoughIcons =
    resourceType !== 'icon set' ||
    iconCount === undefined ||
    iconCount >= MIN_ICONS_FOR_PUBLISH;

  // Community Publishing is premium for both resource types. Both backends
  // enforce it with a 403; without this branch that surfaces as a bare error
  // toast, which is the one Premium surface in the app that never offered an
  // upgrade path. Checked before the username and icon-count states, since
  // neither is worth asking for until the user can actually publish.
  if (!userIsPremium) {
    return (
      <StandardModalLayout
        isOpen={isOpen}
        onClose={onDismiss}
        title={`Publish ${capitalizedType}`}
        hideSave
        useReadableFonts
      >
        <IonContent>
          <SubscriptionView onClose={onDismiss} />
        </IonContent>
      </StandardModalLayout>
    );
  }

  // Username required - show message instead of publish confirmation
  if (!username) {
    return (
      <StandardModalLayout
        isOpen={isOpen}
        onClose={onDismiss}
        title={`Publish ${capitalizedType}`}
        hideSave
        useReadableFonts
      >
        <IonContent>
          <div style={{ padding: '16px' }}>
            {/* Info Header */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '12px',
                marginBottom: '16px',
              }}
            >
              <Icon
                ionIcon={personOutline}
                style={{ fontSize: '32px', color: 'var(--ion-color-primary)' }}
              />
              <div>
                <h3 style={{ margin: 0, color: 'var(--ion-color-primary)' }}>
                  Username Required
                </h3>
                <p
                  style={{
                    margin: '4px 0 0 0',
                    color: 'var(--ion-text-color)',
                  }}
                >
                  You need to set a username before publishing.
                </p>
              </div>
            </div>

            {/* Explanation */}
            <p style={{ color: 'var(--ion-color-medium)', lineHeight: '1.5' }}>
              When you publish a {resourceType}, your username is attached to it
              for attribution. This lets others know who created the work.
            </p>

            <p
              style={{
                color: 'var(--ion-color-medium)',
                lineHeight: '1.5',
                marginTop: '12px',
              }}
            >
              Click the button below to create a username. Usernames must be
              unique and can include letters, numbers, and hyphens.
            </p>

            {/* Actions */}
            <div className="modal-action-buttons" style={{ marginTop: '24px' }}>
              <IonButton color="primary" onClick={handleEditProfile}>
                <Icon ionIcon={personOutline} slot="start" />
                Edit Profile
              </IonButton>
            </div>

            {/* Profile Edit Modal */}
            <ProfileEditModal
              isOpen={isProfileEditOpen}
              onClose={() => setIsProfileEditOpen(false)}
              profile={userProfile}
              onSave={updateUserProfile}
              isFirstTimeSetup={!hasUsername}
            />
          </div>
        </IonContent>
      </StandardModalLayout>
    );
  }

  // Not enough icons - show message requiring minimum icons
  if (!hasEnoughIcons) {
    const currentCount = iconCount ?? 0;
    const remaining = MIN_ICONS_FOR_PUBLISH - currentCount;
    return (
      <StandardModalLayout
        isOpen={isOpen}
        onClose={onDismiss}
        title={`Publish ${capitalizedType}`}
        hideSave
        useReadableFonts
      >
        <IonContent>
          <div style={{ padding: '16px' }}>
            {/* Info Header */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '12px',
                marginBottom: '16px',
              }}
            >
              <Icon
                ionIcon={gridOutline}
                style={{ fontSize: '32px', color: 'var(--ion-color-primary)' }}
              />
              <div>
                <h3 style={{ margin: 0, color: 'var(--ion-color-primary)' }}>
                  More Icons Needed
                </h3>
                <p
                  style={{
                    margin: '4px 0 0 0',
                    color: 'var(--ion-text-color)',
                  }}
                >
                  {currentCount} of {MIN_ICONS_FOR_PUBLISH} icons
                </p>
              </div>
            </div>

            {/* Explanation */}
            <p style={{ color: 'var(--ion-color-medium)', lineHeight: '1.5' }}>
              Icon sets must have at least {MIN_ICONS_FOR_PUBLISH} icons before
              they can be published to the community. This ensures that
              published icon sets provide meaningful value to other users.
            </p>

            <p
              style={{
                color: 'var(--ion-color-medium)',
                lineHeight: '1.5',
                marginTop: '12px',
              }}
            >
              Add {remaining} more icon{remaining === 1 ? '' : 's'} to{' '}
              <strong>{resourceName}</strong> to enable publishing.
            </p>
          </div>
        </IonContent>
      </StandardModalLayout>
    );
  }

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onDismiss}
      title={`Publish ${capitalizedType}`}
      hideSave
      isLoading={isPublishing}
      useReadableFonts
    >
      <IonContent>
        <div style={{ padding: '16px' }}>
          {/* Warning Header */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '12px',
              marginBottom: '16px',
            }}
          >
            <Icon
              ionIcon={alertCircleOutline}
              style={{ fontSize: '32px', color: 'var(--ion-color-warning)' }}
            />
            <div>
              <p style={{ margin: 0, color: 'var(--ion-color-warning)' }}>
                This Cannot Be Undone
              </p>
              <p
                style={{ margin: '4px 0 0 0', color: 'var(--ion-text-color)' }}
              >
                Publishing <strong>{resourceName}</strong> is permanent.
              </p>
            </div>
          </div>

          {/* Attribution Info */}
          <div
            style={{
              backgroundColor: 'var(--ion-color-light)',
              padding: '12px',
              borderRadius: '8px',
              marginBottom: '16px',
            }}
          >
            <p style={{ margin: 0, color: 'var(--ion-text-color)' }}>
              This {resourceType} will be published under your username:{' '}
              <strong>@{username}</strong>
            </p>
          </div>

          {/* What happens */}
          <h4 style={{ marginBottom: '12px' }}>
            What happens when you publish:
          </h4>
          <IonList>
            <IonItem lines="none">
              <Icon
                ionIcon={globeOutline}
                slot="start"
                color="var(--ion-color-medium)"
              />
              <IonLabel className="ion-text-wrap">
                <p>
                  <strong>Released under CC0</strong> - Anyone can use, modify,
                  and share your {resourceType} freely without restrictions.
                </p>
              </IonLabel>
            </IonItem>
            <IonItem lines="none">
              <Icon
                ionIcon={lockClosedOutline}
                slot="start"
                color="var(--ion-color-medium)"
              />
              <IonLabel className="ion-text-wrap">
                <p>
                  <strong>Revoked</strong> -{' '}
                  {isRevoked
                    ? `This ${resourceType} is already revoked. No additional restrictions apply.`
                    : `You will no longer be able to edit or delete this ${resourceType}.`}
                </p>
              </IonLabel>
            </IonItem>
            <IonItem lines="none">
              <Icon
                src="/assets/icons/share-2.svg"
                slot="start"
                color="var(--ion-color-medium)"
              />
              <IonLabel className="ion-text-wrap">
                <p>
                  <strong>Moves to Community</strong> - This {resourceType} will
                  appear in the Community tab and on your public profile.
                </p>
              </IonLabel>
            </IonItem>
            <IonItem lines="none">
              <Icon icon="Trash" slot="start" color="var(--ion-color-medium)" />
              <IonLabel className="ion-text-wrap">
                <p>
                  <strong>Permanent</strong> - If you delete your account, this{' '}
                  {resourceType} will remain in the community as &quot;Unknown
                  User&quot;.
                </p>
              </IonLabel>
            </IonItem>
          </IonList>

          {/* License Link */}
          <IonButton
            fill="clear"
            size="small"
            onClick={handleOpenLicense}
            style={{ marginTop: '8px', marginLeft: '-8px' }}
          >
            <Icon ionIcon={openOutline} slot="start" />
            Read the full CC0 license
          </IonButton>

          {/* Actions */}
          <div className="modal-action-buttons" style={{ marginTop: '24px' }}>
            <IonButton
              color="warning"
              onClick={handlePublish}
              disabled={isPublishing}
            >
              <Icon ionIcon={globeOutline} slot="start" />
              Publish Permanently
            </IonButton>
          </div>
        </div>
      </IonContent>
    </StandardModalLayout>
  );
};

export default PublishConfirmationModal;
