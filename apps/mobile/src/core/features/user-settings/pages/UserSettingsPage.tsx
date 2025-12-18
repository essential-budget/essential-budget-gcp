import React from 'react';
import {
  IonContent,
  IonPage,
  IonList,
  IonIcon,
  IonCard,
  IonCardContent,
  IonCardHeader,
  IonCardTitle,
  IonToast,
  IonItem,
  IonLabel,
  IonNote,
  IonSelect,
  IonSelectOption,
  IonRange,
  IonButton,
  IonBadge,
  IonSpinner,
  IonToggle,
} from '@ionic/react';
import {
  settings,
  mail,
  timeOutline,
  accessibility,
  gridOutline,
  banOutline,
  trashOutline,
} from 'ionicons/icons';
import { useTheme } from '@/core/contexts/ThemeContext';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { useAuth } from '@/core/features/user-account/contexts/AuthContext';
import { ApiUserRepository } from '@/core/features/user-account/repositories/ApiUserRepository';
import { useFontSize } from '@/core/hooks/useFontSize';
import { useDateFormatContext } from '@/core/contexts/DateFormatContext';
import { DateFormatType } from '@my-eb-app/shared';
import AppHeader from '@/core/components/AppHeader/AppHeader';
import { columnStateService } from '@/core/services/ColumnStateService';
import { notificationApi } from '@/services/api/entities/NotificationApiService';
import type { BlockedUser } from '@my-eb-app/shared/schemas';
import './UserSettingsPage.scss';

export const UserSettingsPage: React.FC = () => {
  const { isDark, toggleTheme } = useTheme();
  const { user } = useAuth();
  const { refreshSettings } = useApp();
  const { fontSize, setFontSize, isLoading: savingFontSize } = useFontSize();
  const {
    dateFormat,
    setDateFormat,
    isLoading: savingDateFormat,
  } = useDateFormatContext();
  const [localFontSize, setLocalFontSize] = React.useState(fontSize);
  const [emailPreferences, setEmailPreferences] = React.useState({
    optOut: false,
    svcUpdates: false,
    features: false,
  });
  const [timezone, setTimezone] = React.useState<string>('UTC');
  const [rememberColumnWidths, setRememberColumnWidths] = React.useState(false);
  const [savingPreferences, setSavingPreferences] = React.useState(false);
  const [savingTimezone, setSavingTimezone] = React.useState(false);
  const [savingColumnWidths, setSavingColumnWidths] = React.useState(false);
  const [showErrorToast, setShowErrorToast] = React.useState(false);
  const [showSuccessToast, setShowSuccessToast] = React.useState(false);
  const [showFontSizeToast, setShowFontSizeToast] = React.useState(false);
  const [showColumnWidthsToast, setShowColumnWidthsToast] = React.useState(false);
  const [blockedUsers, setBlockedUsers] = React.useState<BlockedUser[]>([]);
  const [loadingBlocked, setLoadingBlocked] = React.useState(false);
  const [settingsLoaded, setSettingsLoaded] = React.useState(false);
  const [unblockingUserId, setUnblockingUserId] = React.useState<string | null>(null);
  const [showUnblockToast, setShowUnblockToast] = React.useState(false);

  const fontSizeTimeoutRef = React.useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );

  const userRepository = React.useMemo(() => new ApiUserRepository(), []);

  // Sync local font size with global font size
  React.useEffect(() => {
    setLocalFontSize(fontSize);
  }, [fontSize]);

  // Cleanup timeouts on unmount
  React.useEffect(() => {
    return () => {
      if (fontSizeTimeoutRef.current) {
        clearTimeout(fontSizeTimeoutRef.current);
      }
    };
  }, []);

  // Load settings on mount
  React.useEffect(() => {
    const loadUserData = async () => {
      if (user) {
        try {
          await userRepository.setUser(user);

          // Load settings for timezone and email preferences
          const settings = await userRepository.loadSettings(user.uid);

          // Load timezone from settings
          if (settings?.tz) {
            setTimezone(settings.tz);
          } else {
            // Detect user's timezone if not set and auto-save it
            const detectedTimezone =
              Intl.DateTimeFormat().resolvedOptions().timeZone;
            const timezoneToUse = detectedTimezone || 'UTC';
            setTimezone(timezoneToUse);

            // Auto-save detected timezone to settings
            try {
              await userRepository.updateSettings({
                tz: timezoneToUse,
              });
              console.log('Auto-detected and saved timezone:', timezoneToUse);
            } catch (error) {
              console.error('Failed to auto-save timezone:', error);
            }
          }

          // Load email preferences
          if (settings?.emlPref) {
            setEmailPreferences({
              optOut: settings.emlPref.optOut || false,
              svcUpdates: settings.emlPref.svcUpdates || false,
              features: settings.emlPref.features || false,
            });
          }

          // Load remember column widths setting
          if (settings?.rmbColW !== undefined) {
            setRememberColumnWidths(settings.rmbColW);
          }

          setSettingsLoaded(true);
        } catch (error) {
          console.error('Failed to load user data:', error);
          setSettingsLoaded(true);
        }
      }
    };
    loadUserData();
  }, [user, userRepository]);

  // Load blocked users on mount
  React.useEffect(() => {
    const loadBlockedUsers = async () => {
      if (!user) return;

      try {
        setLoadingBlocked(true);
        const users = await notificationApi.getBlockedUsers();
        setBlockedUsers(users);
      } catch (error) {
        console.error('Failed to load blocked users:', error);
      } finally {
        setLoadingBlocked(false);
      }
    };
    loadBlockedUsers();
  }, [user]);

  const handleEmailPreferenceChange = async (
    preference: 'optOut' | 'svcUpdates' | 'features',
    value: boolean,
  ) => {
    try {
      setSavingPreferences(true);

      const newPreferences = {
        ...emailPreferences,
        [preference]: value,
      };

      // If opting out of all, also opt out of individual categories
      if (preference === 'optOut' && value === true) {
        newPreferences.svcUpdates = true;
        newPreferences.features = true;
      }

      setEmailPreferences(newPreferences);

      if (user) {
        await userRepository.setUser(user);
        await userRepository.updateSettings({
          emlPref: newPreferences,
        });
        // Refresh global settings
        await refreshSettings();
      }
    } catch (error) {
      console.error('Failed to save email preferences:', error);
      setShowErrorToast(true);
    } finally {
      setSavingPreferences(false);
    }
  };

  const handleTimezoneChange = async (newTimezone: string) => {
    try {
      setSavingTimezone(true);
      setTimezone(newTimezone);

      if (user) {
        await userRepository.setUser(user);
        await userRepository.updateSettings({
          tz: newTimezone,
        });
        // Refresh global settings so other pages use the updated timezone
        await refreshSettings();
        setShowSuccessToast(true);
      }
    } catch (error) {
      console.error('Failed to save timezone:', error);
      setShowErrorToast(true);
    } finally {
      setSavingTimezone(false);
    }
  };

  const handleFontSizeInput = (newSize: number) => {
    // Update local state immediately for visual feedback
    setLocalFontSize(newSize);

    // Apply to document immediately
    const baseFontSize = 16;
    const scaledSize = baseFontSize * newSize;
    document.documentElement.style.setProperty(
      '--user-font-scale',
      `${scaledSize}px`,
    );
  };

  const handleFontSizeChange = async (newSize: number) => {
    // Debounce the save to backend
    if (fontSizeTimeoutRef.current) {
      clearTimeout(fontSizeTimeoutRef.current);
    }

    fontSizeTimeoutRef.current = setTimeout(async () => {
      try {
        await setFontSize(newSize);
        setShowFontSizeToast(true);
      } catch (error) {
        console.error('Failed to save font size:', error);
        setShowErrorToast(true);
      }
    }, 500); // 500ms debounce
  };

  const handleRememberColumnWidthsChange = async (value: boolean) => {
    try {
      setSavingColumnWidths(true);
      setRememberColumnWidths(value);

      // When disabling, clear saved widths from storage (preserves column order)
      if (!value) {
        await columnStateService.clearAllColumnWidths();
      }

      if (user) {
        await userRepository.setUser(user);
        await userRepository.updateSettings({
          rmbColW: value,
        });
        // Refresh global settings so DataGrid components pick up the change
        await refreshSettings();
        setShowColumnWidthsToast(true);
      }
    } catch (error) {
      console.error('Failed to save column width preference:', error);
      setShowErrorToast(true);
    } finally {
      setSavingColumnWidths(false);
    }
  };

  const handleUnblock = async (blockedUserId: string) => {
    try {
      setUnblockingUserId(blockedUserId);
      await notificationApi.unblockUser(blockedUserId);
      setBlockedUsers((prev) => prev.filter((u) => u.blockedUserId !== blockedUserId));
      setShowUnblockToast(true);
    } catch (error) {
      console.error('Failed to unblock user:', error);
      setShowErrorToast(true);
    } finally {
      setUnblockingUserId(null);
    }
  };

  const getReasonLabel = (reason: string | null): string => {
    switch (reason) {
      case 'declined_invite':
        return 'Declined invite';
      case 'flagged_budget':
        return 'Flagged budget';
      case 'manual':
        return 'Manual';
      default:
        return '';
    }
  };

  return (
    <IonPage>
      <AppHeader featureName="Settings" />
      <IonContent>
        <div className="app-settings-page">
          <IonCard>
            <IonCardHeader>
              <IonCardTitle>
                <div className="section-header">
                  <IonIcon icon={settings} />
                  <span>Theme Variant</span>
                </div>
              </IonCardTitle>
            </IonCardHeader>
            <IonCardContent>
              <p
                style={{
                  color: 'var(--ion-color-medium)',
                  marginBottom: '16px',
                }}
              >
                Each theme has a light and dark variant. Themes can be applied per budget when creating or editing a budget.
              </p>
              <IonList lines="none">
                <IonItem lines="none">
                  <IonLabel>
                    <h3>{isDark ? 'Dark Mode' : 'Light Mode'}</h3>
                    <IonNote color="medium">Switch between light and dark variants</IonNote>
                  </IonLabel>
                  <IonToggle
                    slot="end"
                    checked={isDark}
                    onIonChange={() => toggleTheme()}
                    aria-label={isDark ? 'Dark Mode' : 'Light Mode'}
                  />
                </IonItem>
              </IonList>
            </IonCardContent>
          </IonCard>

          <IonCard>
            <IonCardHeader>
              <IonCardTitle>
                <div className="section-header">
                  <IonIcon icon={gridOutline} />
                  <span>Grid Settings</span>
                </div>
              </IonCardTitle>
            </IonCardHeader>
            <IonCardContent>
              <p
                style={{
                  color: 'var(--ion-color-medium)',
                  marginBottom: '16px',
                }}
              >
                Control how data grids behave throughout the app
              </p>
              <IonList lines="none">
                <IonItem lines="none">
                  <IonLabel>
                    <h3>Remember Column Widths</h3>
                    <IonNote color="medium">When enabled, column widths you set will be saved. When disabled, columns resize equally.</IonNote>
                  </IonLabel>
                  <IonToggle
                    key={settingsLoaded ? 'loaded' : 'loading'}
                    slot="end"
                    checked={rememberColumnWidths}
                    onIonChange={(e) => handleRememberColumnWidthsChange(e.detail.checked)}
                    disabled={savingColumnWidths}
                    aria-label="Remember Column Widths"
                  />
                </IonItem>
              </IonList>
            </IonCardContent>
          </IonCard>

          <IonCard>
            <IonCardHeader>
              <IonCardTitle>
                <div className="section-header">
                  <IonIcon icon={timeOutline} />
                  <span>Timezone</span>
                </div>
              </IonCardTitle>
            </IonCardHeader>
            <IonCardContent>
              <p
                style={{
                  color: 'var(--ion-color-medium)',
                  marginBottom: '16px',
                }}
              >
                Set your timezone to ensure dates and times display correctly
              </p>
              <IonList lines="none">
                <IonItem>
                  <IonLabel>Timezone</IonLabel>
                  <IonSelect
                    value={timezone}
                    placeholder="Select timezone"
                    onIonChange={(e) => handleTimezoneChange(e.detail.value!)}
                    disabled={savingTimezone}
                    interface="popover"
                  >
                    <IonSelectOption value="UTC">UTC</IonSelectOption>
                    <IonSelectOption value="America/New_York">
                      Eastern Time (ET)
                    </IonSelectOption>
                    <IonSelectOption value="America/Chicago">
                      Central Time (CT)
                    </IonSelectOption>
                    <IonSelectOption value="America/Denver">
                      Mountain Time (MT)
                    </IonSelectOption>
                    <IonSelectOption value="America/Phoenix">
                      Arizona Time (MST - no DST)
                    </IonSelectOption>
                    <IonSelectOption value="America/Los_Angeles">
                      Pacific Time (PT)
                    </IonSelectOption>
                    <IonSelectOption value="America/Anchorage">
                      Alaska Time (AKT)
                    </IonSelectOption>
                    <IonSelectOption value="Pacific/Honolulu">
                      Hawaii Time (HST)
                    </IonSelectOption>
                    <IonSelectOption value="Europe/London">
                      London (GMT/BST)
                    </IonSelectOption>
                    <IonSelectOption value="Europe/Paris">
                      Paris (CET/CEST)
                    </IonSelectOption>
                    <IonSelectOption value="Asia/Tokyo">
                      Tokyo (JST)
                    </IonSelectOption>
                    <IonSelectOption value="Australia/Sydney">
                      Sydney (AEDT/AEST)
                    </IonSelectOption>
                  </IonSelect>
                </IonItem>
              </IonList>
            </IonCardContent>
          </IonCard>

          <IonCard>
            <IonCardHeader>
              <IonCardTitle>
                <div className="section-header">
                  <IonIcon icon={accessibility} />
                  <span>Accessibility</span>
                </div>
              </IonCardTitle>
            </IonCardHeader>
            <IonCardContent>
              <p
                style={{
                  color: 'var(--ion-color-medium)',
                  marginBottom: '16px',
                }}
              >
                Adjust text size for better readability
              </p>
              <IonList lines="none">
                <IonItem>
                  <IonLabel position="stacked">
                    Text Size: {Math.round(localFontSize * 100)}%
                  </IonLabel>

                  <IonRange
                    min={0.75}
                    max={2.0}
                    step={0.05}
                    value={localFontSize}
                    ticks={true}
                    snaps={true}
                    onIonInput={(e) =>
                      handleFontSizeInput(e.detail.value as number)
                    }
                    onIonChange={(e) =>
                      handleFontSizeChange(e.detail.value as number)
                    }
                    disabled={savingFontSize}
                  />
                </IonItem>
              </IonList>
            </IonCardContent>
          </IonCard>

          <IonCard>
            <IonCardHeader>
              <IonCardTitle>
                <div className="section-header">
                  <IonIcon icon={settings} />
                  <span>Date Format Preferences</span>
                </div>
              </IonCardTitle>
            </IonCardHeader>
            <IonCardContent>
              <p
                style={{
                  color: 'var(--ion-color-medium)',
                  marginBottom: '16px',
                }}
              >
                Choose how dates are displayed throughout the app. All formats
                use your device's locale.
              </p>
              <IonList lines="none">
                <IonItem>
                  <IonLabel>Date Format</IonLabel>
                  <IonSelect
                    value={dateFormat}
                    placeholder="Select date format"
                    onIonChange={(e) =>
                      setDateFormat(e.detail.value! as DateFormatType)
                    }
                    disabled={savingDateFormat}
                    interface="popover"
                  >
                    <IonSelectOption value="short">
                      Short (1/15/25)
                    </IonSelectOption>
                    <IonSelectOption value="medium">
                      Medium (Jan 15, 2025)
                    </IonSelectOption>
                    <IonSelectOption value="long">
                      Long (January 15, 2025)
                    </IonSelectOption>
                  </IonSelect>
                </IonItem>
              </IonList>
            </IonCardContent>
          </IonCard>

          <IonCard>
            <IonCardHeader>
              <IonCardTitle>
                <div className="section-header">
                  <IonIcon icon={mail} />
                  <span>Email Opt-Out Preferences</span>
                </div>
              </IonCardTitle>
            </IonCardHeader>
            <IonCardContent>
              <p
                style={{
                  color: 'var(--ion-color-medium)',
                  marginBottom: '16px',
                }}
              >
                Toggle these options to stop receiving emails
              </p>
              <IonList lines="none">
                <IonItem lines="none">
                  <IonLabel>
                    <h3>Stop all emails</h3>
                    <IonNote color="medium">Opt out of all email communications</IonNote>
                  </IonLabel>
                  <IonToggle
                    slot="end"
                    checked={emailPreferences.optOut}
                    onIonChange={(e) => handleEmailPreferenceChange('optOut', e.detail.checked)}
                    disabled={savingPreferences}
                    aria-label="Stop all emails"
                  />
                </IonItem>
                <IonItem lines="none">
                  <IonLabel>
                    <h3>Stop service updates</h3>
                    <IonNote color="medium">No emails about service changes or issues</IonNote>
                  </IonLabel>
                  <IonToggle
                    slot="end"
                    checked={emailPreferences.svcUpdates || emailPreferences.optOut}
                    onIonChange={(e) => handleEmailPreferenceChange('svcUpdates', e.detail.checked)}
                    disabled={savingPreferences || emailPreferences.optOut}
                    aria-label="Stop service updates"
                  />
                </IonItem>
                <IonItem lines="none">
                  <IonLabel>
                    <h3>Stop feature announcements</h3>
                    <IonNote color="medium">No emails about new features and improvements</IonNote>
                  </IonLabel>
                  <IonToggle
                    slot="end"
                    checked={emailPreferences.features || emailPreferences.optOut}
                    onIonChange={(e) => handleEmailPreferenceChange('features', e.detail.checked)}
                    disabled={savingPreferences || emailPreferences.optOut}
                    aria-label="Stop feature announcements"
                  />
                </IonItem>
              </IonList>
            </IonCardContent>
          </IonCard>

          <IonCard>
            <IonCardHeader>
              <IonCardTitle>
                <div className="section-header">
                  <IonIcon icon={banOutline} />
                  <span>Privacy & Blocking</span>
                  {blockedUsers.length > 0 && (
                    <span
                      style={{
                        fontSize: '0.75rem',
                        fontWeight: 500,
                        backgroundColor: 'var(--ion-text-color)',
                        color: 'var(--ion-background-color)',
                        padding: blockedUsers.length < 10 ? '0.125rem 0.375rem' : '0.125rem 0.4rem',
                        borderRadius: '0.75rem',
                        minWidth: blockedUsers.length < 10 ? '1.25rem' : undefined,
                        height: '1.25rem',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        marginLeft: '0.5rem',
                      }}
                    >
                      {blockedUsers.length}
                    </span>
                  )}
                </div>
              </IonCardTitle>
            </IonCardHeader>
            <IonCardContent>
              <p
                style={{
                  color: 'var(--ion-color-medium)',
                  marginBottom: '16px',
                }}
              >
                Users you've blocked cannot send you budget invites
              </p>
              {loadingBlocked ? (
                <div style={{ textAlign: 'center', padding: '16px' }}>
                  <IonSpinner name="crescent" />
                </div>
              ) : blockedUsers.length === 0 ? (
                <p
                  style={{
                    color: 'var(--ion-color-medium)',
                    fontStyle: 'italic',
                  }}
                >
                  You haven't blocked anyone
                </p>
              ) : (
                <IonList lines="full">
                  {blockedUsers.map((blockedUser) => (
                    <IonItem key={blockedUser.id}>
                      <IonLabel>
                        <h2>
                          {blockedUser.blockedUsername || blockedUser.blockedEmail}
                        </h2>
                        {blockedUser.blockedUsername && (
                          <p>{blockedUser.blockedEmail}</p>
                        )}
                        {blockedUser.reason && (
                          <IonBadge
                            color="medium"
                            style={{ marginTop: '4px' }}
                          >
                            {getReasonLabel(blockedUser.reason)}
                          </IonBadge>
                        )}
                      </IonLabel>
                      <IonButton
                        slot="end"
                        fill="outline"
                        color="danger"
                        size="small"
                        onClick={() => handleUnblock(blockedUser.blockedUserId)}
                        disabled={unblockingUserId === blockedUser.blockedUserId}
                      >
                        {unblockingUserId === blockedUser.blockedUserId ? (
                          <IonSpinner name="crescent" />
                        ) : (
                          <>
                            <IonIcon icon={trashOutline} slot="start" />
                            Unblock
                          </>
                        )}
                      </IonButton>
                    </IonItem>
                  ))}
                </IonList>
              )}
            </IonCardContent>
          </IonCard>
        </div>
      </IonContent>

      {/* Error Toast */}
      <IonToast
        isOpen={showErrorToast}
        onDidDismiss={() => setShowErrorToast(false)}
        message="Failed to save preferences. Please try again."
        duration={3000}
        color="danger"
        position="top"
      />

      {/* Success Toast */}
      <IonToast
        isOpen={showSuccessToast}
        onDidDismiss={() => setShowSuccessToast(false)}
        message="Timezone updated successfully"
        duration={2000}
        color="success"
        position="top"
      />

      {/* Font Size Toast */}
      <IonToast
        isOpen={showFontSizeToast}
        onDidDismiss={() => setShowFontSizeToast(false)}
        message="Text size updated successfully"
        duration={2000}
        color="success"
        position="top"
      />

      {/* Column Widths Toast */}
      <IonToast
        isOpen={showColumnWidthsToast}
        onDidDismiss={() => setShowColumnWidthsToast(false)}
        message="Grid column behavior updated"
        duration={2000}
        color="success"
        position="top"
      />

      {/* Unblock Toast */}
      <IonToast
        isOpen={showUnblockToast}
        onDidDismiss={() => setShowUnblockToast(false)}
        message="User unblocked successfully"
        duration={2000}
        color="success"
        position="top"
      />
    </IonPage>
  );
};

export default UserSettingsPage;
