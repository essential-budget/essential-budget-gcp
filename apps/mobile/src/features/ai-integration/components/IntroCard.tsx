import React from 'react';
import {
  IonCard,
  IonCardHeader,
  IonCardTitle,
  IonCardContent,
  IonText,
} from '@ionic/react';

interface IntroCardProps {
  mode: 'budget' | 'accounts' | 'planner';
  isPremium: boolean;
}

export const IntroCard: React.FC<IntroCardProps> = ({ mode, isPremium }) => {
  const getTitle = () => {
    if (mode === 'planner') {
      return 'Match & Resolve Transactions';
    }
    return 'Import Bank Transactions';
  };

  const getDescription = () => {
    const modeDescriptions = {
      planner: ' automatically match transactions to upcoming expenses and resolve them in your planner',
      accounts: ' automatically import new accounts into your existing budget',
      budget: ' automatically create a forward-looking budget',
    };

    return `Upload your bank transactions CSV file to${modeDescriptions[mode]} with AI assistance.`;
  };

  const getTip = () => {
    if (mode === 'planner') {
      return 'Export the last month of transactions from your bank for matching recent payments. The AI will match bank transactions to your upcoming expenses to automatically resolve them.';
    }
    return 'Export 2-3 months of transactions from your bank for better accuracy. The AI will detect recurring patterns and ignore one-time purchases.';
  };

  const getTimeRange = () => {
    return mode === 'planner' ? 'the last month' : '2-3 months';
  };

  return (
    <>
      <IonText className="intro-text">
        <p>{getDescription()}</p>
        <p className="tip">
          <strong>💡 Tip:</strong> {getTip()}
        </p>
      </IonText>
      <div className="source-list">
        <IonText>
          <p>How to export your transactions:</p>
          <ul>
            <li>Log into your online banking</li>
            <li>Navigate to your transaction history</li>
            <li>Select {getTimeRange()} of data</li>
            <li>
              Click "Export" or "Download" and choose CSV format
            </li>
          </ul>
          <p className="note">
            <strong>Privacy:</strong> Your file is processed locally
            in your browser. No transaction data is sent to our
            servers.
          </p>
        </IonText>
      </div>
    </>
  );
};