import { IonNote } from '@ionic/react';
import { alertCircleOutline, informationCircleOutline } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import { LegalText } from '@/core/components/LegalText';

interface AIDisclaimerProps {
  type?: 'warning' | 'info';
  compact?: boolean;
}

export const AIDisclaimer: React.FC<AIDisclaimerProps> = ({
  type = 'warning',
  compact = false,
}) => {
  const icon =
    type === 'warning' ? alertCircleOutline : informationCircleOutline;
  const color = type === 'warning' ? 'warning' : 'medium';

  if (compact) {
    return (
      <IonNote
        color={color}
        className="ion-padding-horizontal ion-margin-vertical"
      >
        <Icon
          ionIcon={icon}
          style={{ marginRight: '8px', verticalAlign: 'middle' }}
        />
        <LegalText>
          AI suggestions may contain errors. This is not financial advice.
        </LegalText>
      </IonNote>
    );
  }

  return (
    <IonNote color={color} className="ion-padding ion-margin-vertical">
      <div style={{ display: 'flex', alignItems: 'flex-start' }}>
        <Icon
          ionIcon={icon}
          style={{
            fontSize: '24px',
            marginRight: '12px',
            marginTop: '2px',
            flexShrink: 0,
          }}
        />
        <div>
          <LegalText>
            <strong>Important Notice:</strong>
            <ul style={{ margin: '8px 0', paddingLeft: '20px' }}>
              <li>
                AI-generated suggestions may contain errors or inaccuracies
              </li>
              <li>
                Always verify AI recommendations before making financial
                decisions
              </li>
              <li>
                This service does not provide financial, investment, or
                professional advice
              </li>
              <li>You are responsible for all financial decisions you make</li>
            </ul>
          </LegalText>
        </div>
      </div>
    </IonNote>
  );
};

// Compact version for inline use
export const AIDisclaimerCompact: React.FC = () => (
  <AIDisclaimer compact={true} />
);

// Full version for important sections
export const AIDisclaimerFull: React.FC = () => (
  <AIDisclaimer compact={false} />
);
