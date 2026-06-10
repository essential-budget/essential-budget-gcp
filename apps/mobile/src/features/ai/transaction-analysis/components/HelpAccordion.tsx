import React from 'react';
import {
  IonAccordion,
  IonAccordionGroup,
  IonItem,
  IonLabel,
  IonCard,
  IonCardContent,
} from '@ionic/react';

interface HelpAccordionProps {
  title: string;
  children: React.ReactNode;
}

/** Collapsible help section used in reconciliation tabs. */
export const HelpAccordion: React.FC<HelpAccordionProps> = ({
  title,
  children,
}) => (
  <IonAccordionGroup style={{ margin: '0 0 16px 0' }}>
    <IonAccordion value="help">
      <IonItem slot="header" color="light">
        <IonLabel style={{ fontSize: '0.9rem', fontWeight: '500' }}>
          {title}
        </IonLabel>
      </IonItem>
      <div slot="content">
        <IonCard
          style={{
            margin: '0',
            boxShadow: 'none',
            border: 'none',
            background: 'var(--ion-color-light)',
          }}
        >
          <IonCardContent>
            <div
              style={{
                fontSize: '0.875rem',
                lineHeight: '1.6',
                color: 'var(--ion-color-step-600)',
              }}
            >
              {children}
            </div>
          </IonCardContent>
        </IonCard>
      </div>
    </IonAccordion>
  </IonAccordionGroup>
);
