import React, { useState } from 'react';
import {
  IonPopover,
  IonList,
  IonItem,
  IonLabel,
  IonModal,
  IonHeader,
  IonToolbar,
  IonTitle,
  IonButtons,
  IonButton,
  IonContent,
} from '@ionic/react';
import {
  GridItemEvent,
  ItemEvent,
  Account,
  Category,
} from '@my-eb-app/shared/types/budget-tracker';
import { IBudgetTrackerService } from '@/features/budget-tracker/services/IBudgetTrackerService';
import CashFlowChart from './CashFlowChart';
import CategoryBreakdown3LevelChart from './CategoryBreakdown3LevelChart';
import AccountBalanceChart from './AccountBalanceChart';
import UpcomingBillsChart from './UpcomingBillsChart';
import { chartTypes } from '@/features/budget-tracker/charts/constants/chartTypes';

interface ChartMenuProps {
  itemEvents: GridItemEvent[];
  accounts: Account[];
  categories?: Category[];
  currency?: string;
  budgetTrackerService: IBudgetTrackerService;
}

const ChartMenu: React.FC<ChartMenuProps> = ({
  itemEvents,
  accounts,
  categories = [],
  currency = 'USD',
  budgetTrackerService,
}) => {
  const [selectedChart, setSelectedChart] = useState<string | null>(
    'account-balance',
  );
  const [isModalOpen, setIsModalOpen] = useState(false);

  const handleChartSelect = (chartId: string) => {
    setSelectedChart(chartId);
    setIsModalOpen(true);
  };

  const handleCloseModal = () => {
    setIsModalOpen(false);
    setSelectedChart(null);
  };

  const renderChart = () => {
    const filteredEvents = itemEvents.filter(
      (event): event is ItemEvent => !event.header,
    );

    switch (selectedChart) {
      case 'cashflow':
        return (
          <CashFlowChart
            itemEvents={filteredEvents}
            categories={categories}
            currency={currency}
            budgetTrackerService={budgetTrackerService}
          />
        );
      case 'category':
        return (
          <CategoryBreakdown3LevelChart
            itemEvents={filteredEvents}
            categories={categories}
            currency={currency}
            budgetTrackerService={budgetTrackerService}
          />
        );
      case 'account-balance':
        return (
          <AccountBalanceChart
            itemEvents={filteredEvents}
            accounts={accounts}
            categories={categories}
            currency={currency}
            budgetTrackerService={budgetTrackerService}
          />
        );
      case 'upcoming-bills':
        return (
          <UpcomingBillsChart
            itemEvents={filteredEvents}
            categories={categories}
            currency={currency}
            budgetTrackerService={budgetTrackerService}
          />
        );
      default:
        return null;
    }
  };

  const selectedChartItem = chartTypes.find(
    (item) => item.id === selectedChart,
  );

  return (
    <>
      <IonPopover trigger="chart-select">
        <IonList>
          {chartTypes.map((item) => (
            <IonItem
              key={item.id}
              button
              onClick={() => handleChartSelect(item.id)}
            >
              <div
                style={{
                  marginRight: '12px',
                  color: 'var(--ion-color-primary)',
                }}
              >
                {item.icon}
              </div>
              <IonLabel>
                <h3>{item.name}</h3>
                <p>{item.description}</p>
              </IonLabel>
            </IonItem>
          ))}
        </IonList>
      </IonPopover>

      <IonModal isOpen={isModalOpen} onDidDismiss={handleCloseModal}>
        <IonHeader>
          <IonToolbar>
            <IonTitle>{selectedChartItem?.name}</IonTitle>
            <IonButtons slot="end">
              <IonButton onClick={handleCloseModal}>Close</IonButton>
            </IonButtons>
          </IonToolbar>
        </IonHeader>
        <IonContent>
          <div
            style={{
              padding: '16px',
              height: '100%',
              display: 'flex',
              flexDirection: 'column',
              minHeight: '500px',
            }}
          >
            {renderChart()}
          </div>
        </IonContent>
      </IonModal>
    </>
  );
};

export default ChartMenu;
