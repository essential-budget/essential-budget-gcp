import React, { useState, useEffect } from 'react';
import {
  IonList,
  IonItem,
  IonLabel,
  IonListHeader,
  IonRadioGroup,
  IonRadio,
} from '@ionic/react';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import { StorageUtils } from '@/core/utils/StorageUtils';

// Chart options available for budget click destination
const CHART_OPTIONS = [
  { id: 'account-balance', label: 'Account Balances' },
  { id: 'category', label: 'All Expenses by Category' },
  { id: 'unresolved-expenses', label: 'Unresolved expenses' },
  { id: 'cashflow-bars', label: 'Cash Flow - Bar Chart' },
  { id: 'cashflow-sankey', label: 'Cash Flow - Flow Diagram' },
];

interface BudgetClickSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onDestinationChange: (destination: string) => void;
  currentDestination: string;
}

const BudgetClickSettingsModal: React.FC<BudgetClickSettingsModalProps> = ({
  isOpen,
  onClose,
  onDestinationChange,
  currentDestination,
}) => {
  const [selectedDestination, setSelectedDestination] =
    useState(currentDestination);

  // Sync with prop changes
  useEffect(() => {
    setSelectedDestination(currentDestination);
  }, [currentDestination]);

  const handleDestinationChange = async (destination: string) => {
    setSelectedDestination(destination);
    await StorageUtils.saveBudgetClickDestination(destination);
    onDestinationChange(destination);
  };

  // Determine which main option is selected
  const mainSelection = selectedDestination.startsWith('chart:')
    ? 'chart'
    : selectedDestination;
  const selectedChart = selectedDestination.startsWith('chart:')
    ? selectedDestination.replace('chart:', '')
    : 'account-balance';

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title="Budget Click Destination"
      hideSave
    >
      <IonList inset>
        <IonListHeader>
          <IonLabel>When clicking a budget, navigate to:</IonLabel>
        </IonListHeader>

        <IonRadioGroup
          value={mainSelection}
          onIonChange={(e) => {
            const value = e.detail.value;
            if (value === 'chart') {
              handleDestinationChange(`chart:${selectedChart}`);
            } else {
              handleDestinationChange(value);
            }
          }}
        >
          <IonItem button onClick={() => handleDestinationChange('planner')}>
            <IonRadio slot="start" value="planner" />
            <IonLabel>Planner Grid</IonLabel>
          </IonItem>
          <IonItem button onClick={() => handleDestinationChange('calendar')}>
            <IonRadio slot="start" value="calendar" />
            <IonLabel>Planner Calendar</IonLabel>
          </IonItem>
          <IonItem
            button
            onClick={() => handleDestinationChange(`chart:${selectedChart}`)}
          >
            <IonRadio slot="start" value="chart" />
            <IonLabel>Charts</IonLabel>
          </IonItem>
        </IonRadioGroup>

        {mainSelection === 'chart' && (
          <>
            <IonListHeader>
              <IonLabel>Chart to display:</IonLabel>
            </IonListHeader>
            <IonRadioGroup
              value={selectedChart}
              onIonChange={(e) =>
                handleDestinationChange(`chart:${e.detail.value}`)
              }
            >
              {CHART_OPTIONS.map((chart) => (
                <IonItem
                  key={chart.id}
                  button
                  onClick={() => handleDestinationChange(`chart:${chart.id}`)}
                  style={{ '--padding-start': '32px' } as React.CSSProperties}
                >
                  <IonRadio slot="start" value={chart.id} />
                  <IonLabel>{chart.label}</IonLabel>
                </IonItem>
              ))}
            </IonRadioGroup>
          </>
        )}
      </IonList>
    </StandardModalLayout>
  );
};

export default BudgetClickSettingsModal;
