/**
 * useCurrentUserProfile - Hook for loading and managing the current user's profile
 *
 * Features:
 * - Loads current user's profile (username, bio, avatar, displayName)
 * - Tracks whether user has a username (for gating)
 * - Provides methods to update profile and avatar
 * - Handles loading and error states
 */

import { useState, useEffect, useCallback, useRef } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { ApiUserRepository } from '../repositories/ApiUserRepository';

export interface CurrentUserProfile {
  username: string | null;
  bio: string | null;
  avatar: string | null;
  displayName: string | null;
}

export interface UseCurrentUserProfileResult {
  profile: CurrentUserProfile | null;
  loading: boolean;
  error: string | null;
  hasUsername: boolean;
  refresh: () => Promise<void>;
  updateProfile: (updates: { un?: string; bio?: string | null }) => Promise<{
    success: boolean;
    error?: string;
    code?: string;
  }>;
  uploadAvatar: (imageBlob: Blob) => Promise<{
    success: boolean;
    avatarUrl?: string;
    error?: string;
    code?: string;
  }>;
  deleteAvatar: () => Promise<{ success: boolean; error?: string }>;
}

export function useCurrentUserProfile(): UseCurrentUserProfileResult {
  const { user } = useAuth();
  const [profile, setProfile] = useState<CurrentUserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const userRepoRef = useRef(new ApiUserRepository());

  const fetchProfile = useCallback(async () => {
    if (!user) {
      setProfile(null);
      setLoading(false);
      return;
    }

    try {
      setLoading(true);
      setError(null);

      const profileData = await userRepoRef.current.getMyProfile();
      setProfile(profileData);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load profile');
      setProfile(null);
    } finally {
      setLoading(false);
    }
  }, [user]);

  const updateProfile = useCallback(
    async (updates: { un?: string; bio?: string | null }) => {
      const result = await userRepoRef.current.updateMyProfile(updates);

      if (result.success) {
        // Refresh profile data after successful update
        await fetchProfile();
      }

      return result;
    },
    [fetchProfile],
  );

  const uploadAvatar = useCallback(
    async (imageBlob: Blob) => {
      const result = await userRepoRef.current.uploadAvatar(imageBlob);

      if (result.success) {
        // Refresh profile data after successful upload
        await fetchProfile();
      }

      return result;
    },
    [fetchProfile],
  );

  const deleteAvatar = useCallback(async () => {
    const result = await userRepoRef.current.deleteAvatar();

    if (result.success) {
      // Refresh profile data after successful deletion
      await fetchProfile();
    }

    return result;
  }, [fetchProfile]);

  useEffect(() => {
    fetchProfile();
  }, [fetchProfile]);

  return {
    profile,
    loading,
    error,
    hasUsername: !!profile?.username,
    refresh: fetchProfile,
    updateProfile,
    uploadAvatar,
    deleteAvatar,
  };
}
