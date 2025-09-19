import React from 'react';
import { IonButton, IonIcon, IonPopover, IonContent } from '@ionic/react';
import { informationCircleOutline } from 'ionicons/icons';
import './InfoPopover.css';

interface InfoPopoverProps {
  content: string | React.ReactNode;
  triggerId?: string;
  iconSize?: number;
  style?: React.CSSProperties;
}

const InfoPopover: React.FC<InfoPopoverProps> = ({
  content,
  triggerId,
  iconSize = 25,
  style = {},
}) => {
  const id =
    triggerId || `info-popover-${Math.random().toString(36).slice(2, 9)}`;

  return (
    <>
      <IonButton
        id={id}
        fill="clear"
        className="info-popover-button"
        style={{
          '--padding-start': '4px',
          '--padding-end': '4px',
          '--padding-top': '4px',
          '--padding-bottom': '4px',
          '--ripple-color': 'transparent',
          height: `${iconSize + 8}px`,
          width: `${iconSize + 8}px`,
          minHeight: `${iconSize + 8}px`,
          minWidth: `${iconSize + 8}px`,
          margin: '0',
          borderRadius: '8px',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          verticalAlign: 'middle',
          ...style,
        }}
      >
        <IonIcon
          icon={informationCircleOutline}
          slot="icon-only"
          className="info-popover-icon"
          style={{
            fontSize: `${iconSize}px`,
            width: `${iconSize}px`,
            height: `${iconSize}px`,
          }}
        />
      </IonButton>
      <IonPopover
        trigger={id}
        triggerAction="click"
        showBackdrop={true}
        className="info-popover-content"
      >
        <IonContent scrollY={true} className="ion-padding">
          <div
            style={{
              maxWidth: '350px',
              minWidth: '200px',
            }}
          >
            {typeof content === 'string' ? (
              <p style={{ margin: 0 }}>{content}</p>
            ) : (
              content
            )}
          </div>
        </IonContent>
      </IonPopover>
    </>
  );
};

export default InfoPopover;
