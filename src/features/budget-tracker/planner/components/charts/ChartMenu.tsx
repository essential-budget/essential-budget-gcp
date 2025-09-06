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
  BarChart3,
  PieChart,
  Activity,
  DollarSign,
  Calendar,
} from 'lucide-react';
import {
  GridItemEvent,
  ItemEvent,
  Account,
  Category,
} from '@/features/budget-tracker/types';
import { IBudgetTrackerService } from '@/features/budget-tracker/services/IBudgetTrackerService';
import CashFlowChart from './CashFlowChart';
import CategoryBreakdownChart from './CategoryBreakdownChart';
import AccountBalanceChart from './AccountBalanceChart';
import UpcomingBillsChart from './UpcomingBillsChart';

interface ChartMenuItem {
  id: string;
  name: string;
  icon: React.ReactNode;
  description: string;
}

const chartMenuItems: ChartMenuItem[] = [
  {
    id: 'cashflow',
    name: 'Cash Flow Analysis',
    icon: <Activity size={20} />,
    description: 'Track money in vs out over time',
  },
  {
    id: 'category',
    name: 'Category Breakdown',
    icon: <PieChart size={20} />,
    description: 'See spending by category',
  },
  {
    id: 'account-balance',
    name: 'Account Balances',
    icon: <DollarSign size={20} />,
    description: 'Track account balance trends',
  },
  {
    id: 'upcoming-bills',
    name: 'Upcoming Expenses',
    icon: <Calendar size={20} />,
    description: 'Expenses that are coming due',
  },
];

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
  const [selectedChart, setSelectedChart] = useState<string | null>(null);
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
          <CategoryBreakdownChart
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

  const selectedChartItem = chartMenuItems.find(
    (item) => item.id === selectedChart,
  );

  return (
    <>
      <IonPopover trigger="chart-select">
        <IonList>
          {chartMenuItems.map((item) => (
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
