import React from 'react';
import { IonContent, IonItem, IonLabel, IonList, IonIcon } from '@ionic/react';
import {
  calendar,
  repeat,
  chevronDownOutline,
  chevronUpOutline,
} from 'ionicons/icons';
import { Item } from '@/features/budget-tracker/types';
import { Icon } from '@/core/components/Icon';
import { useTheme } from '@/core/features/app/App';
import { formatScheduleSummary } from '@/features/budget-tracker/utils/ScheduleUtils';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import './ItemInfoModal.scss';

interface ItemInfoModalProps {
  isOpen: boolean;
  onClose: () => void;
  item: Item | null;
  currency: string;
  historyStatus?: string; // 'R' for resolved, 'D' for deleted
}

const ItemInfoModal: React.FC<ItemInfoModalProps> = ({
  isOpen,
  onClose,
  item,
  currency,
  historyStatus,
}) => {
  const { isDark } = useTheme();
  const [showFullNote, setShowFullNote] = React.useState(false);

  if (!item) {
    return (
      <StandardModalLayout
        isOpen={isOpen}
        onClose={onClose}
        title="Item Details"
        cancelButtonText="Close"
      >
        <IonContent className="item-info-modal">
          <IonList inset={true}>
            <IonItem>
              <IonLabel>
                <h3>Item not found</h3>
                <p>This item may have been deleted.</p>
              </IonLabel>
            </IonItem>
          </IonList>
        </IonContent>
      </StandardModalLayout>
    );
  }

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title="Item Details"
      cancelButtonText="Close"
    >
      <IonContent className="item-info-modal">
        {/* Informational note about data differences */}
        <IonList inset={true}>
          <IonItem
            className="info-note"
            button
            onClick={() => setShowFullNote(!showFullNote)}
          >
            <IonLabel>
              <p>
                Item info may differ from event history.
                <IonIcon
                  icon={showFullNote ? chevronUpOutline : chevronDownOutline}
                  style={{ marginLeft: '8px', fontSize: '14px' }}
                />
              </p>
              {showFullNote && (
                <p className="expanded-note">
                  This shows current item information. The event may have
                  different details if it was modified before being{' '}
                  {historyStatus === 'R' ? 'resolved' : 'deleted'}, or if the
                  item has been updated since then.
                </p>
              )}
            </IonLabel>
          </IonItem>
        </IonList>

        {/* Main item information */}
        <IonList inset={true}>
          {/* Item Name */}
          <IonItem className="item-name">
            <IonLabel>
              <p>{item.nm}</p>
            </IonLabel>
          </IonItem>

          {/* Account */}
          <IonItem>
            <div slot="start" className="icon-container">
              <Icon
                icon={item.account?.icn ?? 'Landmark'}
                color={item.account?.clr ?? (isDark ? 'white' : 'black')}
                backgroundColor={item.account?.bg ?? 'transparent'}
                border={!!item.account?.icn}
              />
            </div>
            <IonLabel>
              <p>{item.account?.nm || 'Unknown'}</p>
            </IonLabel>
          </IonItem>

          {/* Category */}
          <IonItem>
            <div slot="start" className="icon-container">
              <Icon
                icon={item.category?.icn ?? 'FolderKanban'}
                color={item.category?.clr ?? (isDark ? 'white' : 'black')}
                backgroundColor={item.category?.bg ?? 'transparent'}
                border={!!item.category?.icn}
              />
            </div>
            <IonLabel>
              <p>{item.category?.nm || 'Unknown'}</p>
            </IonLabel>
          </IonItem>

          {/* Schedules */}
          {item.sch && item.sch.length > 0 && (
            <>
              <IonItem lines="none">
                <div slot="start" className="icon-container">
                  <IonIcon
                    icon={repeat}
                    style={{
                      fontSize: '20px',
                      color: 'var(--ion-color-medium)',
                    }}
                  />
                </div>
                <IonLabel>
                  <h3>Schedules</h3>
                </IonLabel>
              </IonItem>

              {item.sch.map((schedule, index) => (
                <IonItem key={index} className="schedule-item">
                  <IonLabel>
                    <p>{formatScheduleSummary(schedule, currency, index)}</p>
                  </IonLabel>
                </IonItem>
              ))}
            </>
          )}

          {/* Notes if present */}
          {item.des && (
            <IonItem lines="none">
              <IonLabel>
                <h3>Notes</h3>
                <p>{item.des}</p>
              </IonLabel>
            </IonItem>
          )}
        </IonList>
      </IonContent>
    </StandardModalLayout>
  );
};

export default ItemInfoModal;
