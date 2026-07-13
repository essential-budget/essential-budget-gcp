/**
 * UserProfilePage - User profile management page
 *
 * Handles the profile gating flow:
 * - If user has no username, shows ProfileEditModal for first-time setup
 * - If user dismisses the modal without setting up, shows a placeholder
 * - If user has a username, redirects to their public profile page
 */

import React, { useEffect, useState, useRef } from 'react';
import { IonContent, IonButton } from '@ionic/react';
import { useHistory } from 'react-router-dom';
import { useSetAppHeaderConfig } from '@/core/components/AppHeader/AppHeaderContext';
import { useCurrentUserProfile } from '../hooks/useCurrentUserProfile';
import { ProfileEditModal } from '../components/ProfileEditModal';
import { ROUTES } from '@/core/features/app/Routes';
import DelayedSpinner from '@/core/components/DelayedSpinner';
import { useAuth } from '../contexts/AuthContext';

const UserProfilePage: React.FC = () => {
  const history = useHistory();
  const setConfig = useSetAppHeaderConfig();
  const { username } = useAuth();
  const { profile, loading, hasUsername, refresh, updateProfile } =
    useCurrentUserProfile(username === null);

  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [hasRedirected, setHasRedirected] = useState(false);
  // Track if user has dismissed the setup modal - don't auto-reopen
  const hasDismissedSetupRef = useRef(false);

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
    if (hasRedirected) return;

    const destinationUsername = username ?? profile?.username;
    if (destinationUsername) {
      // User has a username - redirect to their public profile
      setHasRedirected(true);
      history.replace(ROUTES.PROFILE.replace(':username', destinationUsername));
    } else if (loading) {
      return;
    } else if (
      !hasUsername &&
      !isEditModalOpen &&
      !hasDismissedSetupRef.current
    ) {
      // No username and hasn't dismissed setup - open the setup modal
      setIsEditModalOpen(true);
    }
  }, [
    loading,
    username,
    hasUsername,
    profile?.username,
    history,
    hasRedirected,
    isEditModalOpen,
  ]);

  // Handle modal close
  const handleModalClose = async () => {
    setIsEditModalOpen(false);
    // Mark as dismissed so we don't auto-reopen
    hasDismissedSetupRef.current = true;
    await refresh();

    // After closing, if they now have a username, redirect
    // The useEffect will handle this on next render
  };

  // Handle "Set Up Profile" button click
  const handleSetupClick = () => {
    setIsEditModalOpen(true);
  };

  // Handle successful profile save
  const handleProfileSave = async (updates: { un?: string }) => {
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

  // Show placeholder if user dismissed setup without creating profile
  const showPlaceholder =
    !hasUsername && !isEditModalOpen && hasDismissedSetupRef.current;

  return (
    <IonContent>
      {/* Show loading while redirecting */}
      {hasUsername && <DelayedSpinner delay={0} />}

      {/* Placeholder for users who dismissed the setup modal */}
      {showPlaceholder && (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            height: '100%',
            padding: '2rem',
            textAlign: 'center',
            gap: '1rem',
          }}
        >
          <h2 style={{ margin: 0, color: 'var(--ion-text-color)' }}>
            Profile Not Set Up
          </h2>
          <p style={{ margin: 0, color: 'var(--ion-color-medium)' }}>
            Set up your profile to share themes with the community.
          </p>
          <IonButton onClick={handleSetupClick}>Set Up Profile</IonButton>
        </div>
      )}

      {/* Profile Edit Modal for first-time setup */}
      <ProfileEditModal
        isOpen={isEditModalOpen}
        onClose={handleModalClose}
        profile={profile}
        onSave={handleProfileSave}
        isFirstTimeSetup={!hasUsername}
      />
    </IonContent>
  );
};

export default UserProfilePage;
