import React, { useRef } from 'react';
import {
  IonToolbar,
  IonButtons,
  IonButton,
  IonIcon,
  IonPopover,
  IonList,
  IonItem,
  IonLabel,
} from '@ionic/react';
import { barChart } from 'ionicons/icons';
import { Activity, PieChart, DollarSign, Calendar } from 'lucide-react';
import PeriodSelector, { PeriodType } from '@/features/budget-tracker/planner/components/charts/PeriodSelector';
import DateRangeNavigator from '@/features/budget-tracker/planner/components/charts/DateRangeNavigator';

export interface ChartType {
  id: string;
  name: string;
  icon: React.ReactNode;
  description: string;
}

export const chartTypes: ChartType[] = [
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

interface ChartToolbarProps {
  selectedChart: string;
  onChartSelect: (chartId: string) => void;
  selectedPeriod: PeriodType;
  onPeriodChange: (period: PeriodType) => void;
  dateRangeText: string;
  onPreviousPeriod: () => void;
  onNextPeriod: () => void;
  canGoPrevious?: boolean;
  canGoNext?: boolean;
  disabled?: boolean;
}

const ChartToolbar: React.FC<ChartToolbarProps> = ({
  selectedChart,
  onChartSelect,
  selectedPeriod,
  onPeriodChange,
  dateRangeText,
  onPreviousPeriod,
  onNextPeriod,
  canGoPrevious = true,
  canGoNext = true,
  disabled = false,
}) => {
  const popoverRef = useRef<any>(null);
  const [isMobile, setIsMobile] = React.useState(
    typeof window !== 'undefined' && window.innerWidth < 768
  );

  React.useEffect(() => {
    const handleResize = () => {
      setIsMobile(window.innerWidth < 768);
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const handleChartSelect = (chartId: string) => {
    onChartSelect(chartId);
    popoverRef.current?.dismiss();
  };

  return (
    <IonToolbar>
      <IonButtons slot="start" style={{ 
        width: '100%',
        display: 'flex',
        alignItems: 'center',
        overflow: 'hidden'
      }}>
        <IonButton id="chart-select" disabled={disabled}>
          <IonIcon slot="icon-only" icon={barChart} />
        </IonButton>
        <IonPopover
          ref={popoverRef}
          trigger="chart-select"
          triggerAction="click"
        >
          <IonList>
            {chartTypes.map((chart) => (
              <IonItem
                key={chart.id}
                button
                onClick={() => handleChartSelect(chart.id)}
                className={selectedChart === chart.id ? 'ion-activated' : ''}
              >
                <div
                  style={{
                    marginRight: '12px',
                    color: 'var(--ion-color-primary)',
                  }}
                >
                  {chart.icon}
                </div>
                <IonLabel>
                  <h3>{chart.name}</h3>
                  <p>{chart.description}</p>
                </IonLabel>
              </IonItem>
            ))}
          </IonList>
        </IonPopover>
        <div style={{ 
          marginLeft: isMobile ? '4px' : '8px',
          flexShrink: 0
        }}>
          <PeriodSelector
            value={selectedPeriod}
            onChange={onPeriodChange}
            storageKey="chartPeriod"
            excludePeriods={['daily']}
          />
        </div>
        <DateRangeNavigator
          dateRangeText={dateRangeText}
          onPrevious={onPreviousPeriod}
          onNext={onNextPeriod}
          canGoPrevious={canGoPrevious}
          canGoNext={canGoNext}
        />
      </IonButtons>
    </IonToolbar>
  );
};

export default ChartToolbar;
