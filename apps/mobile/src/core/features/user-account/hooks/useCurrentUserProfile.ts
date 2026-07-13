/**
 * useCurrentUserProfile - Hook for loading and managing the current user's profile
 *
 * Features:
 * - Loads current user's profile (username)
 * - Tracks whether user has a username (for gating)
 * - Provides methods to update profile
 * - Handles loading and error states
 */

import { useState, useEffect, useCallback, useRef } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { ApiUserRepository } from '../repositories/ApiUserRepository';

export interface CurrentUserProfile {
  username: string | null;
  vis?: boolean;
  visBudgets?: boolean;
  visThemes?: boolean;
  visIconSets?: boolean;
}

export interface UseCurrentUserProfileResult {
  profile: CurrentUserProfile | null;
  loading: boolean;
  error: string | null;
  hasUsername: boolean;
  refresh: () => Promise<void>;
  updateProfile: (updates: {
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
}

export function useCurrentUserProfile(
  enabled = true,
): UseCurrentUserProfileResult {
  const { user, refreshUsername } = useAuth();
  const [profile, setProfile] = useState<CurrentUserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const userRepoRef = useRef(new ApiUserRepository());

  const fetchProfile = useCallback(async () => {
    if (!enabled) {
      setLoading(false);
      return;
    }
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
  }, [enabled, user]);

  const updateProfile = useCallback(
    async (updates: {
      un?: string;
      vis?: boolean;
      visBudgets?: boolean;
      visThemes?: boolean;
      visIconSets?: boolean;
    }) => {
      const result = await userRepoRef.current.updateMyProfile(updates);

      if (result.success) {
        // Refresh profile data after successful update
        await fetchProfile();

        // If username was updated, refresh the cached username in AuthContext
        if (updates.un !== undefined) {
          refreshUsername();
        }
      }

      return result;
    },
    [fetchProfile, refreshUsername],
  );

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
  };
}
