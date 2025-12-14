/**
 * UserProfilePage - User profile management page
 *
 * Handles the profile gating flow:
 * - If user has no username, shows ProfileEditModal for first-time setup
 * - If user has a username, redirects to their public profile page
 */

import React, { useEffect, useState } from 'react';
import { IonContent } from '@ionic/react';
import { useHistory } from 'react-router-dom';
import { useAppHeaderConfig } from '@/core/components/AppHeader/AppHeaderContext';
import { useCurrentUserProfile } from '../hooks/useCurrentUserProfile';
import { ProfileEditModal } from '../components/ProfileEditModal';
import { ROUTES } from '@/core/features/app/Routes';
import DelayedSpinner from '@/core/components/DelayedSpinner';

const UserProfilePage: React.FC = () => {
  const history = useHistory();
  const { setConfig } = useAppHeaderConfig();
  const {
    profile,
    loading,
    hasUsername,
    refresh,
    updateProfile,
    uploadAvatar,
    deleteAvatar,
  } = useCurrentUserProfile();

  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [hasRedirected, setHasRedirected] = useState(false);

  // Configure header
  useEffect(() => {
    setConfig({
      featureName: 'Profile',
      contextName: undefined,
      onSearch: undefined,
    });

    return () => {
      setConfig({});
    };
  }, [setConfig]);

  // Handle profile gating and redirection
  useEffect(() => {
    if (loading || hasRedirected) return;

    if (hasUsername && profile?.username) {
      // User has a username - redirect to their public profile
      setHasRedirected(true);
      history.replace(ROUTES.PROFILE.replace(':username', profile.username));
    } else if (!hasUsername && !isEditModalOpen) {
      // No username - open the setup modal
      setIsEditModalOpen(true);
    }
  }, [loading, hasUsername, profile?.username, history, hasRedirected, isEditModalOpen]);

  // Handle modal close
  const handleModalClose = async () => {
    setIsEditModalOpen(false);
    await refresh();

    // After closing, if they now have a username, redirect
    // The useEffect will handle this on next render
  };

  // Handle successful profile save
  const handleProfileSave = async (updates: { un?: string; bio?: string | null }) => {
    const result = await updateProfile(updates);

    if (result.success) {
      // Refresh and let useEffect handle redirect
      await refresh();
    }

    return result;
  };

  // Show loading while fetching profile
  if (loading) {
    return (
      <IonContent>
        <DelayedSpinner delay={200} />
      </IonContent>
    );
  }

  return (
    <IonContent>
      {/* Show loading while redirecting */}
      {hasUsername && <DelayedSpinner delay={0} />}

      {/* Profile Edit Modal for first-time setup */}
      <ProfileEditModal
        isOpen={isEditModalOpen}
        onClose={handleModalClose}
        profile={profile}
        onSave={handleProfileSave}
        onUploadAvatar={uploadAvatar}
        onDeleteAvatar={deleteAvatar}
        isFirstTimeSetup={!hasUsername}
      />
    </IonContent>
  );
};

export default UserProfilePage;
