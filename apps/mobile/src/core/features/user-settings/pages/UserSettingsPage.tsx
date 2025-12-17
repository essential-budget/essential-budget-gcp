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
  IonSelect,
  IonSelectOption,
  IonRange,
} from '@ionic/react';
import {
  settings,
  mail,
  timeOutline,
  accessibility,
  gridOutline,
} from 'ionicons/icons';
import { useTheme } from '@/core/contexts/ThemeContext';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { useAuth } from '@/core/features/user-account/contexts/AuthContext';
import { ApiUserRepository } from '@/core/features/user-account/repositories/ApiUserRepository';
import { useFontSize } from '@/core/hooks/useFontSize';
import { useDateFormatContext } from '@/core/contexts/DateFormatContext';
import { DateFormatType } from '@my-eb-app/shared';
import AppHeader from '@/core/components/AppHeader/AppHeader';
import CheckboxSelectorWithDescription from '@/core/components/CheckboxSelector/CheckboxSelectorWithDescription';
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
        } catch (error) {
          console.error('Failed to load user data:', error);
        }
      }
    };
    loadUserData();
  }, [user, userRepository]);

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

      // Note: We don't clear saved column states when turning OFF
      // Column ORDER is always preserved, only widths are affected by this setting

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
                  <span>App Settings</span>
                </div>
              </IonCardTitle>
            </IonCardHeader>
            <IonCardContent>
              <IonList lines="none">
                <CheckboxSelectorWithDescription
                  label="Dark Mode"
                  description="Switch between light and dark themes"
                  checked={isDark}
                  onToggle={() => {
                    toggleTheme();
                  }}
                />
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
                <CheckboxSelectorWithDescription
                  label="Remember Column Widths"
                  description="When enabled, column widths you set will be saved. When disabled, columns resize equally."
                  checked={rememberColumnWidths}
                  onToggle={handleRememberColumnWidthsChange}
                  disabled={savingColumnWidths}
                />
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
                Check the boxes below to stop receiving emails
              </p>
              <IonList lines="none">
                <CheckboxSelectorWithDescription
                  label="Stop all emails"
                  description="Opt out of all email communications"
                  checked={emailPreferences.optOut}
                  onToggle={(checked) =>
                    handleEmailPreferenceChange('optOut', checked)
                  }
                  disabled={savingPreferences}
                />
                <CheckboxSelectorWithDescription
                  label="Stop service updates"
                  description="No emails about service changes or issues"
                  checked={
                    emailPreferences.svcUpdates || emailPreferences.optOut
                  }
                  onToggle={(checked) =>
                    handleEmailPreferenceChange('svcUpdates', checked)
                  }
                  disabled={savingPreferences || emailPreferences.optOut}
                />
                <CheckboxSelectorWithDescription
                  label="Stop feature announcements"
                  description="No emails about new features and improvements"
                  checked={emailPreferences.features || emailPreferences.optOut}
                  onToggle={(checked) =>
                    handleEmailPreferenceChange('features', checked)
                  }
                  disabled={savingPreferences || emailPreferences.optOut}
                />
              </IonList>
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
    </IonPage>
  );
};

export default UserSettingsPage;
