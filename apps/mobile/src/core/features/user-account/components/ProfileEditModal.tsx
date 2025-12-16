/**
 * ProfileEditModal - Modal for editing user profile
 *
 * Features:
 * - Edit username with validation
 * - Handles validation errors from server
 */

import React, { useState, useCallback, useEffect } from 'react';
import {
  IonList,
  IonItem,
  IonLabel,
  IonInput,
  IonText,
  IonNote,
  IonToggle,
  useIonToast,
} from '@ionic/react';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import { UsernameSchema } from '@my-eb-app/shared/schemas/budget-tracker';
import './ProfileEditModal.scss';

interface ProfileEditModalProps {
  isOpen: boolean;
  onClose: () => void;
  profile: {
    username: string | null;
    vis?: boolean;
  } | null;
  onSave: (updates: { un?: string; vis?: boolean }) => Promise<{
    success: boolean;
    error?: string;
    code?: string;
  }>;
  isFirstTimeSetup?: boolean;
}

export function ProfileEditModal({
  isOpen,
  onClose,
  profile,
  onSave,
  isFirstTimeSetup = false,
}: ProfileEditModalProps) {
  const [presentToast] = useIonToast();

  // Form state
  const [username, setUsername] = useState('');
  const [profileVisible, setProfileVisible] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Validation
  const [usernameError, setUsernameError] = useState<string | null>(null);

  // Initialize form when profile changes or modal opens
  useEffect(() => {
    if (isOpen && profile) {
      setUsername(profile.username || '');
      setProfileVisible(profile.vis ?? true);
      setError(null);
      setUsernameError(null);
    }
  }, [isOpen, profile]);

  // Validate username
  const validateUsername = useCallback((value: string): boolean => {
    if (!value.trim()) {
      setUsernameError('Username is required');
      return false;
    }

    const result = UsernameSchema.safeParse(value);
    if (!result.success) {
      setUsernameError(result.error.issues[0]?.message || 'Invalid username');
      return false;
    }

    setUsernameError(null);
    return true;
  }, []);

  // Handle save
  const handleSave = useCallback(async () => {
    // Validate
    const isUsernameValid = validateUsername(username);

    if (!isUsernameValid) {
      return;
    }

    setIsSaving(true);
    setError(null);

    try {
      const updates: { un?: string; vis?: boolean } = {};

      // Only include changed fields
      if (username !== profile?.username) {
        updates.un = username;
      }

      // Include visibility if changed
      if (profileVisible !== (profile?.vis ?? true)) {
        updates.vis = profileVisible;
      }

      // Skip API call if nothing changed
      if (Object.keys(updates).length === 0) {
        onClose();
        return;
      }

      const result = await onSave(updates);

      if (result.success) {
        presentToast({
          message: 'Profile updated',
          duration: 2000,
          color: 'success',
        });
        onClose();
      } else {
        // Handle specific error codes
        if (result.code === 'USERNAME_TAKEN') {
          setUsernameError('Username is already taken');
        } else if (result.code === 'USERNAME_INAPPROPRIATE') {
          setUsernameError('Username contains inappropriate content');
        } else if (result.code === 'PROFILE_MONTHLY_LIMIT_EXCEEDED') {
          setError('Monthly profile update limit reached. Please try again next month.');
        } else {
          setError(result.error || 'Failed to save profile');
        }
      }
    } catch (err) {
      console.error('Failed to save profile:', err);
      setError('Failed to save profile');
    } finally {
      setIsSaving(false);
    }
  }, [username, profile, validateUsername, onSave, onClose, presentToast]);

  // Check if form can be submitted
  const canSubmit = username.trim().length > 0 && !isSaving;

  const modalTitle = isFirstTimeSetup ? 'Set Up Your Profile' : 'Edit Profile';

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title={modalTitle}
      onSave={handleSave}
      saveDisabled={!canSubmit}
      canDismiss={!isSaving}
    >
      <div className="profile-edit-modal">
        {/* Form fields */}
        <IonList>
          <IonItem className={usernameError ? 'ion-invalid' : ''}>
            <IonLabel position="stacked">
              Username <span className="required">*</span>
            </IonLabel>
            <IonInput
              value={username}
              onIonInput={(e) => {
                const value = e.detail.value || '';
                setUsername(value);
                if (usernameError) validateUsername(value);
              }}
              onIonBlur={() => validateUsername(username)}
              placeholder="Choose a unique username"
              maxlength={30}
              disabled={isSaving}
            />
            {usernameError && (
              <IonNote slot="error" color="danger">
                {usernameError}
              </IonNote>
            )}
            <IonNote slot="helper">
              3-30 characters, letters, numbers, and hyphens only
            </IonNote>
          </IonItem>

          {/* Profile visibility toggle - only show after first-time setup */}
          {!isFirstTimeSetup && (
            <IonItem>
              <IonLabel>
                <h3>Allow budget invites</h3>
                <p>When disabled, other users cannot find you by username to send budget sharing invites</p>
              </IonLabel>
              <IonToggle
                checked={profileVisible}
                onIonChange={(e) => setProfileVisible(e.detail.checked)}
                disabled={isSaving}
              />
            </IonItem>
          )}
        </IonList>

        {/* General error */}
        {error && (
          <div className="profile-edit-modal__error">
            <IonText color="danger">{error}</IonText>
          </div>
        )}

        {/* First-time setup hint */}
        {isFirstTimeSetup && (
          <div className="profile-edit-modal__hint">
            <IonText color="medium">
              Your username keeps your email private and will be displayed on any public budgets, themes, or icon sets you share with the community.
            </IonText>
          </div>
        )}
      </div>
    </StandardModalLayout>
  );
}

export default ProfileEditModal;
