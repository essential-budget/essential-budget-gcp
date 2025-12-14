/**
 * ProfileEditModal - Modal for editing user profile
 *
 * Features:
 * - Edit username with validation
 * - Edit bio with character limit
 * - Upload avatar with crop/zoom/centering
 * - Delete avatar
 * - Handles validation errors from server
 */

import React, { useState, useCallback, useRef, useEffect } from 'react';
import {
  IonList,
  IonItem,
  IonLabel,
  IonInput,
  IonTextarea,
  IonButton,
  IonIcon,
  IonText,
  IonSpinner,
  IonNote,
  useIonToast,
} from '@ionic/react';
import { cameraOutline, trashOutline, personCircleOutline } from 'ionicons/icons';
import Cropper, { Area } from 'react-easy-crop';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import { UsernameSchema, BioSchema } from '@my-eb-app/shared/schemas/budget-tracker';
import './ProfileEditModal.scss';

interface ProfileEditModalProps {
  isOpen: boolean;
  onClose: () => void;
  profile: {
    username: string | null;
    bio: string | null;
    avatar: string | null;
    displayName: string | null;
  } | null;
  onSave: (updates: { un?: string; bio?: string | null }) => Promise<{
    success: boolean;
    error?: string;
    code?: string;
  }>;
  onUploadAvatar: (imageBlob: Blob) => Promise<{
    success: boolean;
    avatarUrl?: string;
    error?: string;
    code?: string;
  }>;
  onDeleteAvatar: () => Promise<{ success: boolean; error?: string }>;
  isFirstTimeSetup?: boolean;
}

function getCroppedImg(
  imageSrc: string,
  pixelCrop: Area,
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.onload = () => {
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');

      if (!ctx) {
        reject(new Error('Failed to get canvas context'));
        return;
      }

      // Set canvas to cropped size (will be resized on server)
      canvas.width = pixelCrop.width;
      canvas.height = pixelCrop.height;

      ctx.drawImage(
        image,
        pixelCrop.x,
        pixelCrop.y,
        pixelCrop.width,
        pixelCrop.height,
        0,
        0,
        pixelCrop.width,
        pixelCrop.height,
      );

      canvas.toBlob(
        (blob) => {
          if (blob) {
            resolve(blob);
          } else {
            reject(new Error('Failed to create blob'));
          }
        },
        'image/webp',
        0.9,
      );
    };
    image.onerror = () => reject(new Error('Failed to load image'));
    image.src = imageSrc;
  });
}

export function ProfileEditModal({
  isOpen,
  onClose,
  profile,
  onSave,
  onUploadAvatar,
  onDeleteAvatar,
  isFirstTimeSetup = false,
}: ProfileEditModalProps) {
  const [presentToast] = useIonToast();
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Form state
  const [username, setUsername] = useState('');
  const [bio, setBio] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Avatar state
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [isUploadingAvatar, setIsUploadingAvatar] = useState(false);
  const [isDeletingAvatar, setIsDeletingAvatar] = useState(false);

  // Cropper state
  const [cropperImage, setCropperImage] = useState<string | null>(null);
  const [crop, setCrop] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [croppedAreaPixels, setCroppedAreaPixels] = useState<Area | null>(null);

  // Validation
  const [usernameError, setUsernameError] = useState<string | null>(null);
  const [bioError, setBioError] = useState<string | null>(null);

  // Initialize form when profile changes or modal opens
  useEffect(() => {
    if (isOpen && profile) {
      setUsername(profile.username || '');
      setBio(profile.bio || '');
      setAvatarUrl(profile.avatar);
      setError(null);
      setUsernameError(null);
      setBioError(null);
      setCropperImage(null);
      setCrop({ x: 0, y: 0 });
      setZoom(1);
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

  // Validate bio
  const validateBio = useCallback((value: string): boolean => {
    const result = BioSchema.safeParse(value);
    if (!result.success) {
      setBioError(result.error.issues[0]?.message || 'Invalid bio');
      return false;
    }

    setBioError(null);
    return true;
  }, []);

  // Handle file selection
  const handleFileSelect = useCallback((event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    // Validate file type
    if (!file.type.startsWith('image/')) {
      presentToast({
        message: 'Please select an image file',
        duration: 3000,
        color: 'danger',
      });
      return;
    }

    // Validate file size (max 5MB)
    if (file.size > 5 * 1024 * 1024) {
      presentToast({
        message: 'Image must be less than 5MB',
        duration: 3000,
        color: 'danger',
      });
      return;
    }

    // Read file and show cropper
    const reader = new FileReader();
    reader.onload = () => {
      setCropperImage(reader.result as string);
      setCrop({ x: 0, y: 0 });
      setZoom(1);
    };
    reader.readAsDataURL(file);

    // Reset input
    event.target.value = '';
  }, [presentToast]);

  // Handle crop complete
  const onCropComplete = useCallback((_croppedArea: Area, croppedAreaPixels: Area) => {
    setCroppedAreaPixels(croppedAreaPixels);
  }, []);

  // Save cropped avatar
  const handleSaveCroppedAvatar = useCallback(async () => {
    if (!cropperImage || !croppedAreaPixels) return;

    setIsUploadingAvatar(true);
    try {
      const croppedBlob = await getCroppedImg(cropperImage, croppedAreaPixels);
      const result = await onUploadAvatar(croppedBlob);

      if (result.success) {
        setAvatarUrl(result.avatarUrl || null);
        setCropperImage(null);
        presentToast({
          message: 'Avatar updated',
          duration: 2000,
          color: 'success',
        });
      } else {
        presentToast({
          message: result.error || 'Failed to upload avatar',
          duration: 3000,
          color: 'danger',
        });
      }
    } catch (err) {
      console.error('Failed to upload avatar:', err);
      presentToast({
        message: 'Failed to upload avatar',
        duration: 3000,
        color: 'danger',
      });
    } finally {
      setIsUploadingAvatar(false);
    }
  }, [cropperImage, croppedAreaPixels, onUploadAvatar, presentToast]);

  // Cancel cropping
  const handleCancelCrop = useCallback(() => {
    setCropperImage(null);
    setCrop({ x: 0, y: 0 });
    setZoom(1);
  }, []);

  // Delete avatar
  const handleDeleteAvatar = useCallback(async () => {
    setIsDeletingAvatar(true);
    try {
      const result = await onDeleteAvatar();

      if (result.success) {
        setAvatarUrl(null);
        presentToast({
          message: 'Avatar removed',
          duration: 2000,
          color: 'success',
        });
      } else {
        presentToast({
          message: result.error || 'Failed to remove avatar',
          duration: 3000,
          color: 'danger',
        });
      }
    } catch (err) {
      console.error('Failed to delete avatar:', err);
      presentToast({
        message: 'Failed to remove avatar',
        duration: 3000,
        color: 'danger',
      });
    } finally {
      setIsDeletingAvatar(false);
    }
  }, [onDeleteAvatar, presentToast]);

  // Handle save
  const handleSave = useCallback(async () => {
    // Validate
    const isUsernameValid = validateUsername(username);
    const isBioValid = validateBio(bio);

    if (!isUsernameValid || !isBioValid) {
      return;
    }

    setIsSaving(true);
    setError(null);

    try {
      const updates: { un?: string; bio?: string | null } = {};

      // Only include changed fields
      if (username !== profile?.username) {
        updates.un = username;
      }
      if (bio !== (profile?.bio || '')) {
        updates.bio = bio || null;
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
        } else if (result.code === 'BIO_INAPPROPRIATE') {
          setBioError('Bio contains inappropriate content');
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
  }, [username, bio, profile, validateUsername, validateBio, onSave, onClose, presentToast]);

  // Check if form can be submitted
  const canSubmit = username.trim().length > 0 && !isSaving && !isUploadingAvatar;

  const modalTitle = isFirstTimeSetup ? 'Set Up Your Profile' : 'Edit Profile';

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title={modalTitle}
      onSave={handleSave}
      saveDisabled={!canSubmit}
      canDismiss={!isSaving && !isUploadingAvatar && !isDeletingAvatar}
    >
      <div className="profile-edit-modal">
        {/* Hidden file input */}
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          onChange={handleFileSelect}
          style={{ display: 'none' }}
        />

        {/* Avatar section */}
        <div className="profile-edit-modal__avatar-section">
          {cropperImage ? (
            // Cropper view
            <div className="profile-edit-modal__cropper-container">
              <div className="profile-edit-modal__cropper">
                <Cropper
                  image={cropperImage}
                  crop={crop}
                  zoom={zoom}
                  aspect={1}
                  cropShape="round"
                  onCropChange={setCrop}
                  onZoomChange={setZoom}
                  onCropComplete={onCropComplete}
                />
              </div>
              <div className="profile-edit-modal__cropper-controls">
                <IonLabel>Zoom</IonLabel>
                <input
                  type="range"
                  min={1}
                  max={3}
                  step={0.1}
                  value={zoom}
                  onChange={(e) => setZoom(Number(e.target.value))}
                  className="profile-edit-modal__zoom-slider"
                />
              </div>
              <div className="profile-edit-modal__cropper-actions">
                <IonButton
                  fill="outline"
                  onClick={handleCancelCrop}
                  disabled={isUploadingAvatar}
                >
                  Cancel
                </IonButton>
                <IonButton
                  onClick={handleSaveCroppedAvatar}
                  disabled={isUploadingAvatar}
                >
                  {isUploadingAvatar ? <IonSpinner name="crescent" /> : 'Save Avatar'}
                </IonButton>
              </div>
            </div>
          ) : (
            // Avatar preview view
            <div className="profile-edit-modal__avatar-preview">
              <div className="profile-edit-modal__avatar-image">
                {avatarUrl ? (
                  <img src={avatarUrl} alt="Avatar" />
                ) : (
                  <IonIcon icon={personCircleOutline} />
                )}
              </div>
              <div className="profile-edit-modal__avatar-actions">
                <IonButton
                  fill="outline"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={isUploadingAvatar || isDeletingAvatar}
                >
                  <IonIcon slot="start" icon={cameraOutline} />
                  {avatarUrl ? 'Change' : 'Upload'}
                </IonButton>
                {avatarUrl && (
                  <IonButton
                    fill="outline"
                    color="danger"
                    onClick={handleDeleteAvatar}
                    disabled={isUploadingAvatar || isDeletingAvatar}
                  >
                    {isDeletingAvatar ? (
                      <IonSpinner name="crescent" />
                    ) : (
                      <>
                        <IonIcon slot="start" icon={trashOutline} />
                        Remove
                      </>
                    )}
                  </IonButton>
                )}
              </div>
            </div>
          )}
        </div>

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

          <IonItem className={bioError ? 'ion-invalid' : ''}>
            <IonLabel position="stacked">Bio</IonLabel>
            <IonTextarea
              value={bio}
              onIonInput={(e) => {
                const value = e.detail.value || '';
                setBio(value);
                if (bioError) validateBio(value);
              }}
              onIonBlur={() => validateBio(bio)}
              placeholder="Tell others about yourself"
              maxlength={500}
              autoGrow
              rows={3}
              disabled={isSaving}
            />
            {bioError && (
              <IonNote slot="error" color="danger">
                {bioError}
              </IonNote>
            )}
            <IonNote slot="helper">{bio.length}/500</IonNote>
          </IonItem>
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
              Your username will be visible on any themes or icon sets you share with the community.
            </IonText>
          </div>
        )}
      </div>
    </StandardModalLayout>
  );
}

export default ProfileEditModal;
