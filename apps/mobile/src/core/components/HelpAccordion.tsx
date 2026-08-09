import React from 'react';
import {
  IonAccordion,
  IonAccordionGroup,
  IonItem,
  IonLabel,
  IonCard,
  IonCardContent,
} from '@ionic/react';
import './HelpAccordion.scss';

interface HelpAccordionProps {
  title: string;
  children: React.ReactNode;
  /** Title font size. Defaults to 0.9rem; pass e.g. '1rem' to match a panel
   * whose body copy runs larger so the header and body read at one size. */
  titleSize?: string;
  /**
   * Extra class on the accordion group, for callers that need to adjust its
   * OUTER spacing. The default 16px bottom margin suits a dialog, where the
   * explainer floats above form content; a surface whose next element supplies
   * its own separation (the Receipts list, for example) passes
   * `help-accordion--flush` to drop it.
   */
  className?: string;
}

/** Collapsible help section: a one-line tappable question that expands to a
 * detailed explanation. Shared across features (reconciliation tabs, the
 * Receipts tab, the receipts sync review). */
export const HelpAccordion: React.FC<HelpAccordionProps> = ({
  title,
  children,
  titleSize = '0.9rem',
  className,
}) => (
  <IonAccordionGroup
    className={`help-accordion${className ? ` ${className}` : ''}`}
  >
    <IonAccordion value="help">
      <IonItem slot="header" color="light">
        <IonLabel style={{ fontSize: titleSize, fontWeight: '500' }}>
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
