import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  IonIcon,
  IonItem,
  IonLabel,
  IonList,
  IonListHeader,
  IonSelect,
  IonSelectOption,
} from '@ionic/react';
import { warningOutline } from 'ionicons/icons';
import type {
  DigestFrequency,
  NotificationPrefs,
  NotificationType,
} from '@my-eb-app/shared/schemas';
import {
  NOTIFICATION_CHANNEL_DEFAULTS,
  resolveChannelPref,
} from '@my-eb-app/shared';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import { EBToggle } from '@/core/components/EBToggle';
import { useAppToast } from '@/core/hooks/useAppToast';
import { usePWAInstall } from '@/core/hooks/usePWAInstall';
import { useNotifications } from '../contexts/NotificationContext';
import { usePushToken } from '../hooks/usePushToken';
import './NotificationSettingsModal.scss';

/**
 * Notification settings: master push enable (triggers the OS permission
 * prompt), per-type alert toggles (in-app toast / push), and bill reminder
 * timing. These control how the user is ALERTED; every notification always
 * appears on the notifications page and in the unread badge regardless.
 */

interface NotificationSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

/** Display copy per channel-matrix type. */
const TYPE_LABELS: Partial<
  Record<NotificationType, { title: string; description: string }>
> = {
  bill_due_digest: {
    title: 'Bill reminders',
    description: 'A summary of bills coming due',
  },
  budget_invite: {
    title: 'Budget invitations',
    description: 'When someone shares a budget with you',
  },
  plaid_reauth_required: {
    title: 'Bank connection needs attention',
    description: 'When a bank connection stops working',
  },
  plaid_consent_expiring: {
    title: 'Bank connection expiring',
    description: 'Before a bank connection expires',
  },
  plaid_connection_restored: {
    title: 'Bank connection restored',
    description: 'When a connection starts working again',
  },
  plaid_removal_scheduled: {
    title: 'Bank connections ending',
    description: 'Before paused bank connections are removed',
  },
  receipt_price_low: {
    title: 'Lowest price alerts',
    description: "When a grocery item hits the lowest price you've seen",
  },
  receipt_recap_annual: {
    title: 'Year in Receipts',
    description: 'A yearly recap of your grocery spending',
  },
  account_removal_notice: {
    title: 'Account removal notice',
    description: 'Before an account inactive for 12 months is removed',
  },
};

/**
 * Display order for the "Alerts by type" list. A UI concern only: the shared
 * channel matrix is order-independent and must not be reordered. The two most
 * commonly toggled types lead; the bank rows stay contiguous. A guard test
 * keeps this array in sync with the matrix key set.
 */
export const ALERT_TYPE_DISPLAY_ORDER: NotificationType[] = [
  'bill_due_digest',
  'budget_invite',
  'plaid_reauth_required',
  'plaid_consent_expiring',
  'plaid_removal_scheduled',
  'plaid_connection_restored',
  'receipt_price_low',
  'receipt_recap_annual',
  'account_removal_notice',
];

const BLOCKED_HELP_URL =
  'https://eb.app/learn/troubleshooting/#im-not-receiving-push-notifications';

const WEEKDAY_LABELS = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];
const HOUR_CHOICES = Array.from({ length: 24 }, (_, i) => i);

function formatHour(hour: number): string {
  const suffix = hour < 12 ? 'AM' : 'PM';
  const display = hour % 12 === 0 ? 12 : hour % 12;
  return `${display}:00 ${suffix}`;
}

const NotificationSettingsModal: React.FC<NotificationSettingsModalProps> = ({
  isOpen,
  onClose,
}) => {
  const { prefs, updatePrefs } = useNotifications();
  const {
    permission,
    pushSupported,
    isEnabling,
    enablePush,
    deviceEnabled,
    setDeviceEnabled,
  } = usePushToken();
  const { platform, isInstalled } = usePWAInstall();
  const { presentError } = useAppToast();

  // Every control applies immediately; there is no Save. `pushEnabled` is
  // THIS DEVICE's switch (D-017), not the account-level flag it used to be:
  // turning it off here once stopped push on every device the user owned. It
  // goes through the token endpoint (OS permission prompt + registration);
  // everything else persists through updatePrefs on each change.
  const [pushEnabled, setPushEnabled] = useState(false);
  const [types, setTypes] = useState<NotificationPrefs['types']>({});
  const [digestFrequency, setDigestFrequency] =
    useState<DigestFrequency>('daily');
  const [digestWeekday, setDigestWeekday] = useState(1);
  const [includePastDue, setIncludePastDue] = useState(false);
  const [deliveryHour, setDeliveryHour] = useState(9);

  // Re-seed local state whenever the modal opens or canonical prefs land
  // (each successful updatePrefs response flows back through here).
  useEffect(() => {
    if (!isOpen) return;
    // Seeded from the device's own switch, falling back to the account flag
    // only while the token has not registered yet (deviceEnabled === null).
    setPushEnabled(deviceEnabled ?? prefs?.pushEnabled ?? false);
    setTypes(prefs?.types ?? {});
    setDigestFrequency(prefs?.digestFrequency ?? 'daily');
    setDigestWeekday(prefs?.digestWeekday ?? 1);
    setIncludePastDue(prefs?.includePastDue ?? false);
    setDeliveryHour(prefs?.deliveryHour ?? 9);
  }, [isOpen, prefs, deviceEnabled]);

  /**
   * Persist one preference change immediately. On failure, surface the error
   * and roll local state back to the last canonical prefs so the controls
   * never show a state the server rejected.
   */
  const applyPrefsUpdate = (
    updates: Parameters<typeof updatePrefs>[0],
  ): void => {
    updatePrefs(updates).catch(() => {
      presentError("Couldn't save notification settings");
      setTypes(prefs?.types ?? {});
      setDigestFrequency(prefs?.digestFrequency ?? 'daily');
      setDigestWeekday(prefs?.digestWeekday ?? 1);
      setIncludePastDue(prefs?.includePastDue ?? false);
      setDeliveryHour(prefs?.deliveryHour ?? 9);
    });
  };

  // Live recovery: when the user unblocks notifications in browser settings
  // and returns, the hook observes denied -> granted (and registers the
  // token). Flip the draft toggle on to match what the user expects.
  const prevPermissionRef = useRef(permission);
  useEffect(() => {
    const prev = prevPermissionRef.current;
    prevPermissionRef.current = permission;
    if (isOpen && prev === 'denied' && permission === 'granted') {
      setPushEnabled(true);
    }
  }, [isOpen, permission]);

  // iOS Safari only supports web push for installed PWAs.
  const needsInstallFirst = platform === 'ios' && !isInstalled;
  // pushSupported is null while detecting; treat only an explicit true as
  // available so the toggle stays disabled until we know push can work.
  const pushAvailable =
    pushSupported === true &&
    permission !== 'unsupported' &&
    !needsInstallFirst;
  const pushActive = pushEnabled && permission === 'granted';

  const effectiveChannels = useMemo(() => {
    const result = new Map<
      NotificationType,
      { inApp: boolean; push: boolean }
    >();
    for (const type of ALERT_TYPE_DISPLAY_ORDER) {
      result.set(type, resolveChannelPref(type, types));
    }
    return result;
  }, [types]);

  const setTypeChannel = (
    type: NotificationType,
    channel: 'inApp' | 'push',
    value: boolean,
  ) => {
    // Send the full merged map so rapid consecutive toggles converge (each
    // request carries every change made so far; last write wins).
    const next = {
      ...types,
      [type]: { ...types[type], [channel]: value },
    };
    setTypes(next);
    applyPrefsUpdate({ types: next });
  };

  /**
   * Master toggle. Enabling requests OS permission right here (this change
   * handler is the user gesture) and registers the device token. A decline
   * needs no toast (the toggle snapping back is the feedback); a failure
   * does.
   */
  const handleMasterToggle = async (checked: boolean) => {
    if (!checked) {
      // Off applies to THIS device only, and immediately: the token row is
      // kept but marked disabled, so the app-start re-registration cannot
      // switch this device back on, and no other device is affected (D-017).
      setPushEnabled(false);
      try {
        await setDeviceEnabled(false);
      } catch {
        setPushEnabled(true);
        presentError("Couldn't turn off notifications on this device");
      }
      return;
    }
    const outcome = await enablePush();
    if (outcome !== 'granted-and-registered') {
      setPushEnabled(false);
      if (outcome === 'failed') {
        presentError("Couldn't turn on notifications on this device");
      }
      return;
    }
    // Registering a NEW token enables it by default, but a token that was
    // previously switched off here keeps that state through re-registration,
    // so say so explicitly.
    setPushEnabled(true);
    try {
      await setDeviceEnabled(true);
    } catch {
      setPushEnabled(false);
      presentError("Couldn't turn on notifications on this device");
    }
  };

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title="Notification Settings"
      className="notification-settings-modal"
    >
      <IonList>
        <IonItem lines="full">
          <IonLabel className="ion-text-wrap">
            <p>
              These settings control how you are alerted. Every notification
              always appears on the notifications page. Changes are saved
              automatically.
            </p>
          </IonLabel>
        </IonItem>

        <IonListHeader>
          <IonLabel>Push notifications</IonLabel>
        </IonListHeader>

        {needsInstallFirst ? (
          <IonItem lines="none">
            <IonLabel className="ion-text-wrap">
              <h3>Add to Home Screen first</h3>
              <p>
                On iPhone and iPad, push notifications require the app to be
                installed: tap the Share button in Safari, then choose &quot;Add
                to Home Screen&quot;.
              </p>
            </IonLabel>
          </IonItem>
        ) : pushSupported === false ? (
          <IonItem lines="none">
            <IonLabel className="ion-text-wrap">
              <h3>Not available on this device</h3>
              <p>
                This browser doesn&apos;t support push notifications.
                You&apos;ll still see every alert on the notifications page.
              </p>
            </IonLabel>
          </IonItem>
        ) : (
          <>
            <IonItem lines={permission === 'denied' ? 'none' : 'full'}>
              <IonLabel className="ion-text-wrap">
                <h3>Enable on this device</h3>
                <p>Get notified even when the app is closed.</p>
              </IonLabel>
              <EBToggle
                slot="end"
                checked={pushEnabled && permission === 'granted'}
                onIonChange={(e) => void handleMasterToggle(e.detail.checked)}
                disabled={
                  !pushAvailable || isEnabling || permission === 'denied'
                }
              />
            </IonItem>
            {permission === 'denied' && (
              <IonItem
                lines="full"
                className="notification-blocked-callout"
                data-testid="blocked-callout"
              >
                <IonIcon
                  icon={warningOutline}
                  color="warning"
                  slot="start"
                  aria-hidden="true"
                />
                <IonLabel className="ion-text-wrap" color="warning">
                  <p>
                    Notifications are blocked for this site. Tap the padlock in
                    your browser&apos;s address bar, allow Notifications, then
                    return here.{' '}
                    <a
                      href={BLOCKED_HELP_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Learn more
                    </a>
                  </p>
                </IonLabel>
              </IonItem>
            )}
          </>
        )}

        <IonListHeader>
          <IonLabel>Alerts by type</IonLabel>
        </IonListHeader>

        {ALERT_TYPE_DISPLAY_ORDER.map((type) => {
          const label = TYPE_LABELS[type];
          if (!label) return null;
          const defaults = NOTIFICATION_CHANNEL_DEFAULTS[type];
          const effective = effectiveChannels.get(type);
          // Hide the per-type push row when push can't work on this device.
          const showPushRow = !!defaults?.push && pushSupported !== false;
          return (
            <React.Fragment key={type}>
              <IonItem lines={showPushRow ? 'none' : 'full'}>
                <IonLabel className="ion-text-wrap">
                  <h3>{label.title}</h3>
                  <p>{label.description}</p>
                </IonLabel>
                <EBToggle
                  slot="end"
                  aria-label={`${label.title}: in-app alert`}
                  checked={effective?.inApp ?? false}
                  onIonChange={(e) =>
                    setTypeChannel(type, 'inApp', e.detail.checked)
                  }
                />
              </IonItem>
              {showPushRow && (
                <IonItem>
                  <IonLabel className="ion-text-wrap">
                    <p>Also send a push notification</p>
                  </IonLabel>
                  <EBToggle
                    slot="end"
                    aria-label={`${label.title}: push notification`}
                    checked={(effective?.push ?? false) && pushActive}
                    onIonChange={(e) =>
                      setTypeChannel(type, 'push', e.detail.checked)
                    }
                    disabled={!pushActive}
                  />
                </IonItem>
              )}
            </React.Fragment>
          );
        })}

        <IonListHeader>
          <IonLabel>Bill reminders</IonLabel>
        </IonListHeader>

        <IonItem>
          <IonLabel>Frequency</IonLabel>
          <IonSelect
            slot="end"
            value={digestFrequency}
            onIonChange={(e) => {
              const value = e.detail.value as DigestFrequency;
              setDigestFrequency(value);
              applyPrefsUpdate({ digestFrequency: value });
            }}
            interface="popover"
            aria-label="Bill reminder frequency"
          >
            <IonSelectOption value="daily">Daily</IonSelectOption>
            <IonSelectOption value="weekly">Weekly</IonSelectOption>
          </IonSelect>
        </IonItem>

        {digestFrequency === 'weekly' && (
          <IonItem>
            <IonLabel>Day of week</IonLabel>
            <IonSelect
              slot="end"
              value={digestWeekday}
              onIonChange={(e) => {
                const value = Number(e.detail.value);
                setDigestWeekday(value);
                applyPrefsUpdate({ digestWeekday: value });
              }}
              interface="popover"
              aria-label="Weekly digest day of week"
            >
              {WEEKDAY_LABELS.map((label, day) => (
                <IonSelectOption key={day} value={day}>
                  {label}
                </IonSelectOption>
              ))}
            </IonSelect>
          </IonItem>
        )}

        <IonItem>
          <IonLabel className="ion-text-wrap">
            <h3>Show past-due bills</h3>
            <p>Also include unpaid bills up to 30 days overdue.</p>
          </IonLabel>
          <EBToggle
            slot="end"
            checked={includePastDue}
            onIonChange={(e) => {
              setIncludePastDue(e.detail.checked);
              applyPrefsUpdate({ includePastDue: e.detail.checked });
            }}
            aria-label="Show past-due bills"
          />
        </IonItem>

        <IonItem>
          <IonLabel>Delivery time</IonLabel>
          <IonSelect
            slot="end"
            value={deliveryHour}
            onIonChange={(e) => {
              const value = Number(e.detail.value);
              setDeliveryHour(value);
              applyPrefsUpdate({ deliveryHour: value });
            }}
            interface="popover"
            aria-label="Bill reminder delivery time"
          >
            {HOUR_CHOICES.map((hour) => (
              <IonSelectOption key={hour} value={hour}>
                {formatHour(hour)}
              </IonSelectOption>
            ))}
          </IonSelect>
        </IonItem>
      </IonList>
    </StandardModalLayout>
  );
};

export default NotificationSettingsModal;
