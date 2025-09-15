import React from 'react';
import {
  IonButton,
  IonIcon,
  IonPopover,
  IonContent,
} from '@ionic/react';
import { informationCircleOutline } from 'ionicons/icons';

interface InfoPopoverProps {
  content: string | React.ReactNode;
  triggerId?: string;
  iconSize?: number;
  style?: React.CSSProperties;
}

const InfoPopover: React.FC<InfoPopoverProps> = ({
  content,
  triggerId,
  iconSize = 28,
  style = {},
}) => {
  const id = triggerId || `info-popover-${Math.random().toString(36).substr(2, 9)}`;

  return (
    <>
      <IonButton
        id={id}
        fill="clear"
        style={{
          '--padding-start': '10px',
          '--padding-end': '10px',
          '--padding-top': '10px',
          '--padding-bottom': '10px',
          '--ripple-color': 'transparent',
          height: '44px',
          minHeight: 'unset',
          margin: '-10px -10px -10px 0',
          ...style,
        }}
      >
        <IonIcon
          icon={informationCircleOutline}
          slot="icon-only"
          style={{ fontSize: `${iconSize}px` }}
        />
      </IonButton>
      <IonPopover trigger={id} triggerAction="click">
        <IonContent className="ion-padding">
          {typeof content === 'string' ? (
            <p style={{ margin: 0 }}>{content}</p>
          ) : (
            content
          )}
        </IonContent>
      </IonPopover>
    </>
  );
};

export default InfoPopover;