/**
 * ProfileEditModal - Modal for editing user profile
 *
 * Features:
 * - Edit username with validation
 * - Proactive username availability checking with 2s debounce
 * - Real-time feedback spinner during availability check
 * - Handles validation errors from server
 */

import React, {
  useState,
  useCallback,
  useEffect,
  useRef,
  useMemo,
} from 'react';
import {
  IonList,
  IonItem,
  IonLabel,
  IonInput,
  IonText,
  IonNote,
  IonSpinner,
} from '@ionic/react';
import { EBToggle } from '@/core/components/EBToggle';
import { useAppToast } from '@/core/hooks/useAppToast';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import { UsernameSchema } from '@my-eb-app/shared/schemas/budget-tracker';
import { ApiUserRepository } from '../repositories/ApiUserRepository';
import './ProfileEditModal.scss';

interface ProfileEditModalProps {
  isOpen: boolean;
  onClose: () => void;
  profile: {
    username: string | null;
    vis?: boolean;
    visBudgets?: boolean;
    visThemes?: boolean;
    visIconSets?: boolean;
  } | null;
  onSave: (updates: {
    un?: string;
    vis?: boolean;
    visBudgets?: boolean;
    visThemes?: boolean;
    visIconSets?: boolean;
  }) => Promise<{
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
  const { present: presentToast, presentError } = useAppToast();

  // Form state
  const [username, setUsername] = useState('');
  const [profileVisible, setProfileVisible] = useState(true);
  const [budgetsVisible, setBudgetsVisible] = useState(true);
  const [themesVisible, setThemesVisible] = useState(true);
  const [iconSetsVisible, setIconSetsVisible] = useState(true);
  const [isSaving, setIsSaving] = useState(false);

  // Username validation state
  const [usernameError, setUsernameError] = useState<string | null>(null);
  const [checkingUsername, setCheckingUsername] = useState(false);
  const [pendingValidation, setPendingValidation] = useState(false);
  const [validatedUsername, setValidatedUsername] = useState<string | null>(
    null,
  );

  // Refs for debouncing and tracking current value
  const usernameCheckTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const currentUsernameRef = useRef<string>('');
  const userRepository = useMemo(() => new ApiUserRepository(), []);

  // Cleanup timeout on unmount
  useEffect(() => {
    return () => {
      if (usernameCheckTimeoutRef.current) {
        clearTimeout(usernameCheckTimeoutRef.current);
      }
    };
  }, []);

  // Initialize form when profile changes or modal opens
  useEffect(() => {
    if (isOpen && profile) {
      const initialUsername = profile.username || '';
      setUsername(initialUsername);
      // Initialize visibility states from profile
      const initBudgets = profile.visBudgets ?? true;
      const initThemes = profile.visThemes ?? true;
      const initIconSets = profile.visIconSets ?? true;
      setBudgetsVisible(initBudgets);
      setThemesVisible(initThemes);
      setIconSetsVisible(initIconSets);
      // Profile page is visible if any nested item is visible
      setProfileVisible(initBudgets || initThemes || initIconSets);
      setUsernameError(null);
      setValidatedUsername(initialUsername || null);
      setPendingValidation(false);
      setCheckingUsername(false);
      currentUsernameRef.current = initialUsername;
    }
  }, [isOpen, profile]);

  // Handle username change with debounced availability check
  const handleUsernameChange = useCallback(
    (newUsername: string) => {
      setUsername(newUsername);
      setUsernameError(null);
      setValidatedUsername(null);
      currentUsernameRef.current = newUsername;

      // Clear any pending validation
      if (usernameCheckTimeoutRef.current) {
        clearTimeout(usernameCheckTimeoutRef.current);
        usernameCheckTimeoutRef.current = null;
      }

      // Don't validate empty or if same as saved
      if (!newUsername || newUsername === profile?.username) {
        setPendingValidation(false);
        setCheckingUsername(false);
        if (newUsername === profile?.username) {
          setValidatedUsername(newUsername);
        }
        return;
      }

      // Mark as pending validation and debounce all validation
      setPendingValidation(true);
      const usernameToCheck = newUsername;

      usernameCheckTimeoutRef.current = setTimeout(async () => {
        // Ignore if username changed during debounce
        if (currentUsernameRef.current !== usernameToCheck) {
          return;
        }

        // Validate format first
        const formatValidation = UsernameSchema.safeParse(usernameToCheck);
        if (!formatValidation.success) {
          setUsernameError(
            formatValidation.error.issues[0]?.message || 'Invalid username',
          );
          setPendingValidation(false);
          setCheckingUsername(false);
          return;
        }

        setPendingValidation(false);
        setCheckingUsername(true);

        try {
          const result =
            await userRepository.checkUsernameAvailability(usernameToCheck);

          // Ignore stale response if username changed during API call
          if (currentUsernameRef.current !== usernameToCheck) {
            return;
          }

          if (!result.available) {
            setUsernameError(result.error || 'Username is already taken');
          } else {
            setUsernameError(null);
            setValidatedUsername(usernameToCheck);
          }
        } catch (err) {
          console.error('Failed to check username availability:', err);
          setUsernameError('Failed to check availability');
        } finally {
          // Only clear checking state if this is still the current check
          if (currentUsernameRef.current === usernameToCheck) {
            setCheckingUsername(false);
          }
        }
      }, 2000);
    },
    [profile?.username, userRepository],
  );

  // Handle profile page visibility toggle (master switch)
  const handleProfileVisibleChange = useCallback((checked: boolean) => {
    setProfileVisible(checked);
    if (checked) {
      // Turning on: enable all nested switches
      setBudgetsVisible(true);
      setThemesVisible(true);
      setIconSetsVisible(true);
    } else {
      // Turning off: disable all nested switches
      setBudgetsVisible(false);
      setThemesVisible(false);
      setIconSetsVisible(false);
    }
  }, []);

  // Handle nested visibility toggles
  const handleNestedVisibilityChange = useCallback(
    (
      setter: React.Dispatch<React.SetStateAction<boolean>>,
      newValue: boolean,
      otherValues: boolean[],
    ) => {
      setter(newValue);
      // If turning on any nested switch, ensure profile page is on
      if (newValue) {
        setProfileVisible(true);
      } else {
        // If turning off and all others are also off, turn off profile page
        const allOff = otherValues.every((v) => !v);
        if (allOff) {
          setProfileVisible(false);
        }
      }
    },
    [],
  );

  // Handle save
  const handleSave = useCallback(async () => {
    // Validate: must have username and validation must be complete
    if (!username.trim()) {
      setUsernameError('Username is required');
      return;
    }

    // Check if username validation is complete (either unchanged or validated as available)
    const isUsernameUnchanged = username === profile?.username;
    const isUsernameValidated =
      validatedUsername === username && !usernameError;

    if (!isUsernameUnchanged && !isUsernameValidated) {
      // Don't save if username changed but not yet validated
      return;
    }

    setIsSaving(true);

    try {
      const updates: {
        un?: string;
        vis?: boolean;
        visBudgets?: boolean;
        visThemes?: boolean;
        visIconSets?: boolean;
      } = {};

      // Only include changed fields
      if (username !== profile?.username) {
        updates.un = username;
      }

      // Include visibility fields if changed
      const originalProfileVisible =
        (profile?.visBudgets ?? true) ||
        (profile?.visThemes ?? true) ||
        (profile?.visIconSets ?? true);
      if (profileVisible !== originalProfileVisible) {
        updates.vis = profileVisible;
      }
      if (budgetsVisible !== (profile?.visBudgets ?? true)) {
        updates.visBudgets = budgetsVisible;
      }
      if (themesVisible !== (profile?.visThemes ?? true)) {
        updates.visThemes = themesVisible;
      }
      if (iconSetsVisible !== (profile?.visIconSets ?? true)) {
        updates.visIconSets = iconSetsVisible;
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
          setValidatedUsername(null);
          presentError('Username is already taken');
        } else if (result.code === 'USERNAME_INAPPROPRIATE') {
          setUsernameError(
            result.error || 'Username contains inappropriate content',
          );
          setValidatedUsername(null);
          presentError(
            result.error || 'Username contains inappropriate content',
          );
        } else if (result.code === 'PROFILE_MONTHLY_LIMIT_EXCEEDED') {
          presentError(
            'Monthly profile update limit reached. Please try again next month.',
          );
        } else {
          presentError(result.error || 'Failed to save profile');
        }
      }
    } catch (err) {
      console.error('Failed to save profile:', err);
      presentError('Failed to save profile');
    } finally {
      setIsSaving(false);
    }
  }, [
    username,
    profile,
    validatedUsername,
    usernameError,
    profileVisible,
    budgetsVisible,
    themesVisible,
    iconSetsVisible,
    onSave,
    onClose,
    presentToast,
  ]);

  // Check if username has changed and is validated
  const isUsernameChanged =
    username !== (profile?.username || '') && username.length > 0;
  const isValidationComplete = validatedUsername === username && !usernameError;
  const canSaveUsername =
    !isUsernameChanged ||
    (isValidationComplete && !checkingUsername && !pendingValidation);

  // Check if form can be submitted
  const canSubmit = username.trim().length > 0 && !isSaving && canSaveUsername;

  const modalTitle = isFirstTimeSetup ? 'Set Up Your Profile' : 'Edit Profile';

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title={modalTitle}
      onSave={handleSave}
      saveDisabled={!canSubmit}
      canDismiss={!isSaving}
      useReadableFonts
    >
      <div className="profile-edit-modal">
        {/* Form fields */}
        <IonList>
          <IonItem>
            <IonLabel position="stacked">
              Username <span className="required">*</span>
            </IonLabel>
            <IonInput
              value={username}
              onIonInput={(e) => handleUsernameChange(e.detail.value || '')}
              placeholder="Choose a unique username"
              maxlength={30}
              disabled={isSaving}
            />
            <IonNote slot="helper">
              3-30 characters, letters, numbers, and hyphens only
            </IonNote>
          </IonItem>
          {(pendingValidation || checkingUsername) && (
            <div className="profile-edit-modal__checking">
              <IonSpinner name="dots" />
              <IonText color="medium">
                {checkingUsername
                  ? 'Checking availability...'
                  : 'Validating...'}
              </IonText>
            </div>
          )}
          {usernameError && !pendingValidation && !checkingUsername && (
            <IonText color="danger" className="profile-edit-modal__error-text">
              {usernameError}
            </IonText>
          )}
          {isValidationComplete && isUsernameChanged && (
            <IonText color="success" className="profile-edit-modal__available">
              Username is available
            </IonText>
          )}

          {/* Visibility settings - only show after first-time setup */}
          {!isFirstTimeSetup && (
            <>
              {/* Profile page visibility - master switch */}
              <IonItem>
                <IonLabel>
                  <h3>Show profile page</h3>
                  <p>
                    When disabled, your profile page is hidden from other users
                  </p>
                </IonLabel>
                <EBToggle
                  slot="end"
                  checked={profileVisible}
                  onIonChange={(e) =>
                    handleProfileVisibleChange(e.detail.checked)
                  }
                  disabled={isSaving}
                />
              </IonItem>

              {/* Nested visibility switches */}
              <IonItem className="profile-edit-modal__nested-item">
                <IonLabel>
                  <h3>Show public budgets</h3>
                  <p>Display your public budgets on your profile</p>
                </IonLabel>
                <EBToggle
                  slot="end"
                  checked={budgetsVisible}
                  onIonChange={(e) =>
                    handleNestedVisibilityChange(
                      setBudgetsVisible,
                      e.detail.checked,
                      [themesVisible, iconSetsVisible],
                    )
                  }
                  disabled={isSaving}
                />
              </IonItem>

              <IonItem className="profile-edit-modal__nested-item">
                <IonLabel>
                  <h3>Show themes</h3>
                  <p>Display your published themes on your profile</p>
                </IonLabel>
                <EBToggle
                  slot="end"
                  checked={themesVisible}
                  onIonChange={(e) =>
                    handleNestedVisibilityChange(
                      setThemesVisible,
                      e.detail.checked,
                      [budgetsVisible, iconSetsVisible],
                    )
                  }
                  disabled={isSaving}
                />
              </IonItem>

              <IonItem className="profile-edit-modal__nested-item">
                <IonLabel>
                  <h3>Show icon sets</h3>
                  <p>Display your published icon sets on your profile</p>
                </IonLabel>
                <EBToggle
                  slot="end"
                  checked={iconSetsVisible}
                  onIonChange={(e) =>
                    handleNestedVisibilityChange(
                      setIconSetsVisible,
                      e.detail.checked,
                      [budgetsVisible, themesVisible],
                    )
                  }
                  disabled={isSaving}
                />
              </IonItem>
            </>
          )}
        </IonList>

        {/* First-time setup hint */}
        {isFirstTimeSetup && (
          <div className="profile-edit-modal__hint">
            <IonText color="medium">
              Your username keeps your email private and will be displayed on
              any public budgets, themes, or icon sets you share with the
              community.
            </IonText>
          </div>
        )}
      </div>
    </StandardModalLayout>
  );
}

export default ProfileEditModal;
