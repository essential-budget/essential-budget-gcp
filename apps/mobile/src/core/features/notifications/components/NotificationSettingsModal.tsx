import React, { useEffect, useMemo, useState } from 'react';
import {
  IonItem,
  IonLabel,
  IonList,
  IonListHeader,
  IonSelect,
  IonSelectOption,
} from '@ionic/react';
import type {
  NotificationPrefs,
  NotificationType,
} from '@my-eb-app/shared/schemas';
import {
  NOTIFICATION_CHANNEL_DEFAULTS,
  resolveChannelPref,
} from '@my-eb-app/shared';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import { EBToggle } from '@/core/components/EBToggle';
import { usePWAInstall } from '@/core/hooks/usePWAInstall';
import { useNotifications } from '../contexts/NotificationContext';
import { usePushToken } from '../hooks/usePushToken';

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
    description: 'A daily summary of bills coming due',
  },
  budget_invite: {
    title: 'Budget invitations',
    description: 'When someone shares a budget with you',
  },
  plaid_reauth_required: {
    title: 'Bank reconnection needed',
    description: 'When a bank connection stops working',
  },
  plaid_consent_expiring: {
    title: 'Bank access expiring',
    description: 'Before a bank connection expires',
  },
  plaid_connection_restored: {
    title: 'Bank connection restored',
    description: 'When a connection starts working again',
  },
};

const MATRIX_TYPES = Object.keys(
  NOTIFICATION_CHANNEL_DEFAULTS,
) as NotificationType[];

const LEAD_DAY_CHOICES = Array.from({ length: 14 }, (_, i) => i + 1);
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
  const { permission, isEnabling, enablePush } = usePushToken();
  const { platform, isInstalled } = usePWAInstall();

  // Draft state; persisted on Save.
  const [pushEnabled, setPushEnabled] = useState(false);
  const [types, setTypes] = useState<NotificationPrefs['types']>({});
  const [billLeadDays, setBillLeadDays] = useState(3);
  const [deliveryHour, setDeliveryHour] = useState(9);

  // Re-seed the draft each time the modal opens.
  useEffect(() => {
    if (!isOpen) return;
    setPushEnabled(prefs?.pushEnabled ?? false);
    setTypes(prefs?.types ?? {});
    setBillLeadDays(prefs?.billLeadDays ?? 3);
    setDeliveryHour(prefs?.deliveryHour ?? 9);
  }, [isOpen, prefs]);

  // iOS Safari only supports web push for installed PWAs.
  const needsInstallFirst = platform === 'ios' && !isInstalled;
  const pushAvailable = permission !== 'unsupported' && !needsInstallFirst;
  const pushActive = pushEnabled && permission === 'granted';

  const effectiveChannels = useMemo(() => {
    const result = new Map<
      NotificationType,
      { inApp: boolean; push: boolean }
    >();
    for (const type of MATRIX_TYPES) {
      result.set(type, resolveChannelPref(type, types));
    }
    return result;
  }, [types]);

  const setTypeChannel = (
    type: NotificationType,
    channel: 'inApp' | 'push',
    value: boolean,
  ) => {
    setTypes((prev) => ({
      ...prev,
      [type]: { ...prev[type], [channel]: value },
    }));
  };

  /**
   * Master toggle. Enabling requests OS permission right here (this change
   * handler is the user gesture) and registers the device token.
   */
  const handleMasterToggle = async (checked: boolean) => {
    if (!checked) {
      setPushEnabled(false);
      return;
    }
    const enabled = await enablePush();
    setPushEnabled(enabled);
  };

  const handleSave = async () => {
    await updatePrefs({
      pushEnabled,
      types,
      billLeadDays,
      deliveryHour,
    });
    onClose();
  };

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title="Notification Settings"
      onSave={handleSave}
    >
      <IonList>
        <IonItem lines="full">
          <IonLabel className="ion-text-wrap">
            <p>
              These settings control how you are alerted. Every notification
              always appears on the notifications page.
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
        ) : (
          <IonItem>
            <IonLabel className="ion-text-wrap">
              <h3>Enable on this device</h3>
              <p>
                {permission === 'denied'
                  ? 'Notifications are blocked in your browser settings for this site.'
                  : 'Get notified even when the app is closed.'}
              </p>
            </IonLabel>
            <EBToggle
              slot="end"
              checked={pushEnabled && permission === 'granted'}
              onIonChange={(e) => void handleMasterToggle(e.detail.checked)}
              disabled={!pushAvailable || isEnabling || permission === 'denied'}
            />
          </IonItem>
        )}

        <IonListHeader>
          <IonLabel>Alerts by type</IonLabel>
        </IonListHeader>

        {MATRIX_TYPES.map((type) => {
          const label = TYPE_LABELS[type];
          if (!label) return null;
          const defaults = NOTIFICATION_CHANNEL_DEFAULTS[type];
          const effective = effectiveChannels.get(type);
          return (
            <React.Fragment key={type}>
              <IonItem lines={defaults?.push ? 'none' : 'full'}>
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
              {defaults?.push && (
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
          <IonLabel>Remind me</IonLabel>
          <IonSelect
            value={billLeadDays}
            onIonChange={(e) => setBillLeadDays(Number(e.detail.value))}
            interface="popover"
            aria-label="Bill reminder lead time"
          >
            {LEAD_DAY_CHOICES.map((days) => (
              <IonSelectOption key={days} value={days}>
                {days === 1 ? '1 day before' : `${days} days before`}
              </IonSelectOption>
            ))}
          </IonSelect>
        </IonItem>

        <IonItem>
          <IonLabel>Delivery time</IonLabel>
          <IonSelect
            value={deliveryHour}
            onIonChange={(e) => setDeliveryHour(Number(e.detail.value))}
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
