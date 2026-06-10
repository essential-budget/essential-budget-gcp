import React, { useEffect, useState } from 'react';
import { IonButton, IonCard, IonCardContent } from '@ionic/react';
import { closeOutline, calendarOutline } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import { StorageUtils } from '@/core/utils/StorageUtils';
import { useNotifications } from '../contexts/NotificationContext';
import './BillReminderDiscoveryCard.scss';

/**
 * One-time dismissible discovery card for bill reminders (plan section 8
 * step 5). Tapping "Set up reminders" opens the notification settings
 * screen; the OS permission prompt only ever happens from the settings
 * master toggle, never from rendering this card.
 *
 * Hidden once dismissed (persisted per device) or once the user already
 * has push enabled.
 */

export const BILL_REMINDER_CARD_DISMISSED_KEY = 'bill-reminder-card-dismissed';

interface BillReminderDiscoveryCardProps {
  onOpenSettings: () => void;
}

const BillReminderDiscoveryCard: React.FC<BillReminderDiscoveryCardProps> = ({
  onOpenSettings,
}) => {
  const { prefs } = useNotifications();
  // null = dismissal state not loaded yet (render nothing to avoid flash)
  const [dismissed, setDismissed] = useState<boolean | null>(null);

  useEffect(() => {
    let cancelled = false;
    StorageUtils.get(BILL_REMINDER_CARD_DISMISSED_KEY).then((value) => {
      if (!cancelled) {
        setDismissed(value === 'true');
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleDismiss = () => {
    setDismissed(true);
    void StorageUtils.set(BILL_REMINDER_CARD_DISMISSED_KEY, 'true');
  };

  if (dismissed !== false || prefs?.pushEnabled) {
    return null;
  }

  return (
    <IonCard className="bill-reminder-discovery-card">
      <IonCardContent>
        <Icon ionIcon={calendarOutline} className="discovery-card-icon" />
        <div className="discovery-card-text">
          <h3>Get a reminder before bills are due</h3>
          <p>A daily summary of upcoming bills, on this device or by push.</p>
        </div>
        <IonButton
          size="small"
          fill="solid"
          onClick={() => {
            handleDismiss();
            onOpenSettings();
          }}
        >
          Set up reminders
        </IonButton>
        <button
          type="button"
          className="discovery-card-close"
          aria-label="Dismiss"
          onClick={handleDismiss}
        >
          <Icon ionIcon={closeOutline} />
        </button>
      </IonCardContent>
    </IonCard>
  );
};

export default BillReminderDiscoveryCard;
