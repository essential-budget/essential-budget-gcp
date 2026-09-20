import React, { useRef, useState, useEffect } from 'react';
import {
  IonContent,
  IonPage,
  IonList,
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
  IonSpinner,
  IonAlert,
} from '@ionic/react';
import { Icon } from '@/core/components/Icon';
import { EBToggle } from '@/core/components/EBToggle';
import {
  timeOutline,
  accessibilityOutline,
  banOutline,
  calendarOutline,
  notificationsOutline,
  chatbubbleEllipsesOutline,
  sunny,
  moon,
} from 'ionicons/icons';
import { useTheme } from '@/core/contexts/ThemeContext';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { useAuth } from '@/core/features/user-account/contexts/AuthContext';
import { ApiUserRepository } from '@/core/features/user-account/repositories/ApiUserRepository';
import { useFontSize } from '@/core/hooks/useFontSize';
import { useDateFormatContext } from '@/core/contexts/DateFormatContext';
import {
  DateFormatType,
  PLAID_ACCOUNT_LIMIT_MESSAGE,
  atPlaidAccountLimit,
  countConnectedPlaidAccounts,
} from '@my-eb-app/shared';
import AppHeader from '@/core/components/AppHeader/AppHeader';
import { notificationApi } from '@/services/api/entities/NotificationApiService';
import NotificationSettingsModal from '@/core/features/notifications/components/NotificationSettingsModal';
import { StorageUtils } from '@/core/utils/StorageUtils';
import type { BlockedUser } from '@my-eb-app/shared/schemas';
import {
  ConnectedBanksSettings,
  usePlaidAccess,
  usePlaidAccounts,
  usePlaidLink,
} from '@/features/plaid';
import { IconButton } from '@/core/components/IconButton/IconButton';
import { addOutline, peopleOutline } from 'ionicons/icons';
import EmptyListMessage from '@/core/components/EmptyListMessage';
import ReceiptShareSettings from '@/features/receipts/sharing/ReceiptShareSettings';
import { useNavigation } from '@/core/hooks/useNavigation';
import { useBetaFeature } from '@/core/hooks/useBetaFeature';
import { ROUTES } from '@/core/features/app/Routes';
import { SUPPORT_BETA_FEATURE } from '@/core/features/support/SupportModalContext';
import { SUPPORT_STRINGS } from '@/core/features/support/supportStrings';
import './UserSettingsPage.scss';

// Max width for mobile phones (excludes tablets)
const MOBILE_PHONE_MAX_WIDTH = 480;

export const UserSettingsPage: React.FC = () => {
  const { isDark, toggleTheme } = useTheme();
  const { user } = useAuth();
  const { settings, refreshSettings } = useApp();
  const { navigate } = useNavigation();
  // R8: the card exists only for a user the `support` flag is on for.
  const hasSupport = useBetaFeature(SUPPORT_BETA_FEATURE);
  const { canUsePlaid: hasPlaidAccess } = usePlaidAccess({
    requireBudgetPlaid: false,
  });
  // Always fetch: a subscription that lapses pauses the bank connections
  // rather than removing them, and the user still has to be able to see and
  // disconnect them. The list is scoped to the caller, so someone who never
  // linked a bank gets an empty array and no card. One GET, on this page only.
  const {
    items: plaidItems,
    loading: plaidLoading,
    refresh: refreshPlaidAccounts,
  } = usePlaidAccounts(true);
  // Connections survive the lapse but cannot pull, and no new bank can be
  // added, so the card renders in a paused state instead of vanishing.
  const hasPausedBanks = !hasPlaidAccess && plaidItems.length > 0;
  const showsLinkedAccounts = hasPlaidAccess || hasPausedBanks;
  const atPlaidCap = atPlaidAccountLimit(
    countConnectedPlaidAccounts(plaidItems),
  );
  const { openLink: openPlaidLink, loading: plaidLinkLoading } = usePlaidLink({
    onSuccess: () => {
      void refreshPlaidAccounts();
    },
  });

  // Hide font scaling on mobile phones - larger fonts don't fit on small screens
  const [isMobilePhone, setIsMobilePhone] = useState(
    () => window.innerWidth <= MOBILE_PHONE_MAX_WIDTH,
  );

  useEffect(() => {
    const handleResize = () => {
      setIsMobilePhone(window.innerWidth <= MOBILE_PHONE_MAX_WIDTH);
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);
  const { fontSize, setFontSize, isLoading: savingFontSize } = useFontSize();
  const {
    dateFormat,
    setDateFormat,
    isLoading: savingDateFormat,
  } = useDateFormatContext();
  const [localFontSize, setLocalFontSize] = React.useState(fontSize);
  const [timezone, setTimezone] = React.useState<string>('UTC');
  const [savingTimezone, setSavingTimezone] = React.useState(false);
  const [showErrorToast, setShowErrorToast] = React.useState(false);
  const [blockedUsers, setBlockedUsers] = React.useState<BlockedUser[]>([]);
  const [loadingBlocked, setLoadingBlocked] = React.useState(false);
  const [unblockingUserId, setUnblockingUserId] = React.useState<string | null>(
    null,
  );
  const [showUnblockToast, setShowUnblockToast] = React.useState(false);
  const [userToUnblock, setUserToUnblock] = React.useState<{
    id: string;
    name: string;
  } | null>(null);
  const [showClearDataAlert, setShowClearDataAlert] = React.useState(false);
  const [clearingData, setClearingData] = React.useState(false);
  const [isNotificationSettingsOpen, setIsNotificationSettingsOpen] =
    React.useState(false);

  const fontSizeTimeoutRef = React.useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );

  const userRepository = React.useMemo(() => new ApiUserRepository(), []);
  const timezoneInitializedRef = useRef(false);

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

  // Hydrate from the startup bootstrap instead of repeating login + settings.
  React.useEffect(() => {
    if (settings === null || timezoneInitializedRef.current) return;
    timezoneInitializedRef.current = true;
    if (settings.tz) {
      setTimezone(settings.tz);
      return;
    }

    const detectedTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const timezoneToUse = detectedTimezone || 'UTC';
    setTimezone(timezoneToUse);
    void userRepository
      .updateSettings({ tz: timezoneToUse })
      .then(refreshSettings)
      .catch((error) => {
        console.error('Failed to auto-save timezone:', error);
      });
  }, [refreshSettings, settings, userRepository]);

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

  const handleTimezoneChange = async (newTimezone: string) => {
    try {
      setSavingTimezone(true);
      setTimezone(newTimezone);

      await userRepository.updateSettings({ tz: newTimezone });
      // Refresh global settings so other pages use the updated timezone
      await refreshSettings();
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
    document.documentElement.style.setProperty(
      '--user-font-scale-factor',
      `${newSize}`,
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
      } catch (error) {
        console.error('Failed to save font size:', error);
        setShowErrorToast(true);
      }
    }, 500); // 500ms debounce
  };

  const confirmUnblock = (blockedUserId: string, name: string) => {
    setUserToUnblock({ id: blockedUserId, name });
  };

  const handleUnblock = async () => {
    if (!userToUnblock) return;

    try {
      setUnblockingUserId(userToUnblock.id);
      await notificationApi.unblockUser(userToUnblock.id);
      setBlockedUsers((prev) =>
        prev.filter((u) => u.blockedUserId !== userToUnblock.id),
      );
      setShowUnblockToast(true);
    } catch (error) {
      console.error('Failed to unblock user:', error);
      setShowErrorToast(true);
    } finally {
      setUnblockingUserId(null);
      setUserToUnblock(null);
    }
  };

  const handleClearLocalData = async () => {
    try {
      setClearingData(true);
      await StorageUtils.clearAll();
      // Reload the page to reset all in-memory state
      window.location.reload();
    } catch (error) {
      console.error('Failed to clear local data:', error);
      setShowErrorToast(true);
      setClearingData(false);
    }
  };

  const contentRef = useRef<HTMLIonContentElement>(null);

  const sections: Array<{
    id: string;
    label: string;
    icon?: string;
    lucideIcon?: string;
  }> = [
    // Font scaling hidden on mobile phones - larger fonts don't fit on small screens
    ...(!isMobilePhone
      ? [
          {
            id: 'accessibility',
            label: 'Accessibility',
            icon: accessibilityOutline,
          },
        ]
      : []),
    { id: 'theme', label: 'Theme Variant', icon: isDark ? moon : sunny },
    { id: 'timezone', label: 'Timezone', icon: timeOutline },
    { id: 'notifications', label: 'Notifications', icon: notificationsOutline },
    { id: 'date-format', label: 'Date Format', icon: calendarOutline },
    { id: 'privacy', label: 'Privacy & Blocking', icon: banOutline },
    // Linked Accounts requires premium (usePlaidAccess, no budget check:
    // this card is not scoped to one budget)
    ...(showsLinkedAccounts
      ? [
          {
            id: 'connected-banks',
            label: 'Linked Accounts',
            lucideIcon: 'Landmark',
          },
        ]
      : []),
    {
      id: 'community-prices',
      label: 'Community Prices',
      icon: peopleOutline,
    },
    // Support & Feedback (A2, R8): only for a user the `support` flag is on
    // for. The card navigates to the list, which owns "Send a message".
    ...(hasSupport
      ? [
          {
            id: 'support',
            label: SUPPORT_STRINGS.featureName,
            icon: chatbubbleEllipsesOutline,
          },
        ]
      : []),
    { id: 'clear-data', label: 'Clear Local Data', lucideIcon: 'Trash' },
  ];

  const scrollToSection = (sectionId: string) => {
    const element = document.getElementById(sectionId);
    if (element && contentRef.current) {
      const yOffset = element.offsetTop - 16;
      contentRef.current.scrollToPoint(0, yOffset, 300);
    }
  };

  return (
    <IonPage>
      <AppHeader featureName="Settings" />
      <IonContent ref={contentRef}>
        <div className="settings-layout">
          <nav className="settings-toc">
            <ul>
              {sections.map((section) => (
                <li key={section.id}>
                  <button
                    data-section-id={section.id}
                    onClick={() => scrollToSection(section.id)}
                  >
                    <Icon ionIcon={section.icon} icon={section.lucideIcon} />
                    <span>{section.label}</span>
                  </button>
                </li>
              ))}
            </ul>
          </nav>
          <div className="app-settings-page">
            {/* Font scaling hidden on mobile phones - larger fonts don't fit on small screens */}
            {!isMobilePhone && (
              <IonCard id="accessibility">
                <IonCardHeader>
                  <IonCardTitle>
                    <div className="section-header">
                      <Icon ionIcon={accessibilityOutline} />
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
            )}

            <IonCard id="theme">
              <IonCardHeader>
                <IonCardTitle>
                  <div className="section-header">
                    <Icon ionIcon={isDark ? moon : sunny} />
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
                  Each theme has a light and dark variant. Themes can be applied
                  per budget when creating or editing a budget.
                </p>
                <IonList lines="none">
                  <IonItem lines="none">
                    <IonLabel>
                      <h3>{isDark ? 'Dark Mode' : 'Light Mode'}</h3>
                      <IonNote color="medium">
                        Switch between light and dark variants
                      </IonNote>
                    </IonLabel>
                    <EBToggle
                      slot="end"
                      checked={isDark}
                      onIonChange={() => toggleTheme()}
                      aria-label={isDark ? 'Dark Mode' : 'Light Mode'}
                    />
                  </IonItem>
                </IonList>
              </IonCardContent>
            </IonCard>

            <IonCard id="timezone">
              <IonCardHeader>
                <IonCardTitle>
                  <div className="section-header">
                    <Icon ionIcon={timeOutline} />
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
                      slot="end"
                      value={timezone}
                      placeholder="Select timezone"
                      onIonChange={(e) => handleTimezoneChange(e.detail.value!)}
                      disabled={savingTimezone}
                      interface="alert"
                      interfaceOptions={{ header: 'Timezone' }}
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

            <IonCard id="notifications">
              <IonCardHeader>
                <IonCardTitle>
                  <div className="section-header">
                    <Icon ionIcon={notificationsOutline} />
                    <span>Notifications</span>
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
                  Choose how you are alerted: in-app messages, push
                  notifications, and bill reminder timing.
                </p>
                <IonButton
                  fill="outline"
                  onClick={() => setIsNotificationSettingsOpen(true)}
                >
                  Notification Settings
                </IonButton>
              </IonCardContent>
            </IonCard>

            <IonCard id="date-format">
              <IonCardHeader>
                <IonCardTitle>
                  <div className="section-header">
                    <Icon ionIcon={calendarOutline} />
                    <span>Date Format</span>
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
                      slot="end"
                      value={dateFormat}
                      placeholder="Select date format"
                      onIonChange={(e) =>
                        setDateFormat(e.detail.value! as DateFormatType)
                      }
                      disabled={savingDateFormat}
                      interface="alert"
                      interfaceOptions={{ header: 'Date Format' }}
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

            <IonCard id="privacy">
              <IonCardHeader>
                <IonCardTitle>
                  <div className="section-header">
                    <Icon ionIcon={banOutline} />
                    <span>Privacy & Blocking</span>
                    {blockedUsers.length > 0 && (
                      <span className="count-badge">{blockedUsers.length}</span>
                    )}
                  </div>
                </IonCardTitle>
              </IonCardHeader>
              <IonCardContent>
                <p className="section-description">
                  Users you've blocked cannot send you budget invites
                </p>
                {loadingBlocked ? (
                  <div style={{ textAlign: 'center', padding: '16px' }}>
                    <IonSpinner name="crescent" />
                  </div>
                ) : blockedUsers.length === 0 ? (
                  <EmptyListMessage
                    inline
                    delay={0}
                    listName="Blocked users"
                    title="You haven't blocked anyone"
                    description="People you block cannot see your shared budgets or send you invites."
                    showToolbarTip={false}
                    icon={banOutline}
                    testId="blocked-users-empty"
                  />
                ) : (
                  <IonList lines="full" className="blocked-users-list">
                    {blockedUsers.map((blockedUser) => (
                      <IonItem key={blockedUser.id}>
                        <IonLabel className="blocked-user-info">
                          <h2>
                            {blockedUser.blockedUsername ||
                              blockedUser.blockedEmail}
                          </h2>
                          {blockedUser.blockedUsername && (
                            <p>{blockedUser.blockedEmail}</p>
                          )}
                        </IonLabel>
                        <IonButton
                          slot="end"
                          fill="outline"
                          color="danger"
                          size="small"
                          className="unblock-button"
                          onClick={() =>
                            confirmUnblock(
                              blockedUser.blockedUserId,
                              blockedUser.blockedUsername ||
                                blockedUser.blockedEmail,
                            )
                          }
                          disabled={
                            unblockingUserId === blockedUser.blockedUserId
                          }
                        >
                          {unblockingUserId === blockedUser.blockedUserId ? (
                            <IonSpinner name="crescent" />
                          ) : (
                            'Unblock'
                          )}
                        </IonButton>
                      </IonItem>
                    ))}
                  </IonList>
                )}
              </IonCardContent>
            </IonCard>

            {/* Linked Accounts - premium users, plus lapsed subscribers whose
                connections are paused rather than removed */}
            {showsLinkedAccounts && (
              <IonCard id="connected-banks">
                <IonCardHeader>
                  <div className="card-header-with-action">
                    <IonCardTitle>
                      <div className="section-header">
                        <Icon icon="Landmark" />
                        <span>Linked Accounts</span>
                      </div>
                    </IonCardTitle>
                    {plaidItems.length > 0 && hasPlaidAccess && (
                      <IconButton
                        ionIcon={addOutline}
                        onClick={openPlaidLink}
                        disabled={plaidLinkLoading || atPlaidCap}
                        ariaLabel={
                          atPlaidCap
                            ? PLAID_ACCOUNT_LIMIT_MESSAGE
                            : 'Connect bank'
                        }
                        title={
                          atPlaidCap ? PLAID_ACCOUNT_LIMIT_MESSAGE : undefined
                        }
                        className="connect-bank-button"
                      />
                    )}
                  </div>
                </IonCardHeader>
                <IonCardContent>
                  <ConnectedBanksSettings
                    items={plaidItems}
                    loading={plaidLoading}
                    refresh={refreshPlaidAccounts}
                    onConnect={openPlaidLink}
                    connectLoading={plaidLinkLoading}
                    paused={hasPausedBanks}
                  />
                </IonCardContent>
              </IonCard>
            )}

            <IonCard id="community-prices">
              <IonCardHeader>
                <IonCardTitle>
                  <div className="section-header">
                    <Icon ionIcon={peopleOutline} />
                    <span>Contribute to Community Prices</span>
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
                  Compare grocery prices with shoppers near you. Your
                  comparisons appear on the Receipts tab.
                </p>
                <ReceiptShareSettings />
              </IonCardContent>
            </IonCard>

            {hasSupport && (
              <IonCard id="support">
                <IonCardHeader>
                  <IonCardTitle>
                    <div className="section-header">
                      <Icon ionIcon={chatbubbleEllipsesOutline} />
                      <span>{SUPPORT_STRINGS.featureName}</span>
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
                    {SUPPORT_STRINGS.settingsCard.description}
                  </p>
                  <IonButton
                    expand="block"
                    fill="outline"
                    data-testid="settings-open-support"
                    onClick={() => navigate(ROUTES.USER_SUPPORT)}
                  >
                    {SUPPORT_STRINGS.settingsCard.open}
                  </IonButton>
                </IonCardContent>
              </IonCard>
            )}

            <IonCard id="clear-data">
              <IonCardHeader>
                <IonCardTitle>
                  <div className="section-header">
                    <Icon icon="Trash" />
                    <span>Clear Local Data</span>
                  </div>
                </IonCardTitle>
              </IonCardHeader>
              <IonCardContent>
                <p className="section-description">
                  Clear all locally stored preferences and cached data. This
                  resets settings like column layouts, chart preferences, and
                  theme cache. Your account data and budgets are stored on the
                  server and will not be affected.
                </p>
                <IonButton
                  expand="block"
                  color="medium"
                  fill="outline"
                  onClick={() => setShowClearDataAlert(true)}
                  disabled={clearingData}
                  style={{ marginTop: '16px' }}
                >
                  {clearingData ? (
                    <IonSpinner name="crescent" />
                  ) : (
                    'Clear Local Data'
                  )}
                </IonButton>
              </IonCardContent>
            </IonCard>
          </div>
        </div>
      </IonContent>

      <NotificationSettingsModal
        isOpen={isNotificationSettingsOpen}
        onClose={() => setIsNotificationSettingsOpen(false)}
      />

      {/* Error Toast */}
      <IonToast
        isOpen={showErrorToast}
        onDidDismiss={() => setShowErrorToast(false)}
        message="Failed to save preferences. Please try again."
        duration={3000}
        color="danger"
        position="top"
      />

      {/* Unblock Confirmation Alert */}
      <IonAlert
        isOpen={!!userToUnblock}
        onDidDismiss={() => setUserToUnblock(null)}
        header="Unblock User"
        message={`Are you sure you want to unblock ${userToUnblock?.name}? They will be able to send you budget invites again.`}
        buttons={[
          {
            text: 'Cancel',
            role: 'cancel',
          },
          {
            text: 'Unblock',
            role: 'destructive',
            handler: handleUnblock,
          },
        ]}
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

      {/* Clear Local Data Confirmation Alert */}
      <IonAlert
        isOpen={showClearDataAlert}
        onDidDismiss={() => setShowClearDataAlert(false)}
        header="Clear Local Data"
        message="This will reset your local preferences and cached data. The app will reload after clearing."
        buttons={[
          {
            text: 'Cancel',
            role: 'cancel',
          },
          {
            text: 'Clear',
            handler: handleClearLocalData,
          },
        ]}
      />
    </IonPage>
  );
};

export default UserSettingsPage;
