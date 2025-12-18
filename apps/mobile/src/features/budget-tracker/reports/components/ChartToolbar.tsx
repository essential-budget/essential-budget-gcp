import React, { useRef, ReactNode } from 'react';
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
import { barChart, chevronForward } from 'ionicons/icons';
import PeriodSelector, { PeriodType } from './charts/PeriodSelector';
import DateRangeNavigator from './charts/DateRangeNavigator';
import { chartTypes } from '../constants/chartTypes';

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
  /** Optional settings button to show on the right side of the toolbar */
  settingsButton?: ReactNode;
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
  settingsButton,
}) => {
  const popoverRef = useRef<any>(null);
  const submenuRefs = useRef<{ [key: string]: any }>({});

  const handleChartSelect = (chartId: string) => {
    onChartSelect(chartId);
    // Dismiss all submenus first
    Object.values(submenuRefs.current).forEach((ref) => ref?.dismiss?.());
    popoverRef.current?.dismiss();
  };

  return (
    <IonToolbar>
      <IonButtons
        slot="start"
        style={{
          display: 'flex',
          alignItems: 'center',
          // gap: '4px',
        }}
      >
        <IonButton
          id="chart-select"
          title="Select Chart Type"
          aria-label="Select Chart Type"
        >
          <IonIcon slot="icon-only" icon={barChart} />
        </IonButton>
        <IonPopover
          ref={popoverRef}
          trigger="chart-select"
          triggerAction="click"
          dismissOnSelect={false}
        >
          <IonList>
            {chartTypes.map((chart) => (
              <React.Fragment key={chart.id}>
                {chart.children ? (
                  <>
                    {/* Parent with children - triggers flyout submenu */}
                    <IonItem
                      button
                      id={`submenu-trigger-${chart.id}`}
                      detail={false}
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
                      <IonIcon
                        icon={chevronForward}
                        slot="end"
                        style={{ color: 'var(--ion-color-medium)' }}
                      />
                    </IonItem>
                    {/* Flyout submenu */}
                    <IonPopover
                      ref={(el) => {
                        submenuRefs.current[chart.id] = el;
                      }}
                      trigger={`submenu-trigger-${chart.id}`}
                      triggerAction="click"
                      side="end"
                      alignment="start"
                    >
                      <IonList>
                        {chart.children.map((child) => (
                          <IonItem
                            key={child.id}
                            button
                            onClick={() => handleChartSelect(child.id)}
                            className={
                              selectedChart === child.id ? 'ion-activated' : ''
                            }
                          >
                            <div
                              style={{
                                marginRight: '12px',
                                color: 'var(--ion-color-medium)',
                              }}
                            >
                              {child.icon}
                            </div>
                            <IonLabel>
                              <h3>{child.name}</h3>
                              <p>{child.description}</p>
                            </IonLabel>
                          </IonItem>
                        ))}
                      </IonList>
                    </IonPopover>
                  </>
                ) : (
                  <IonItem
                    button
                    onClick={() => handleChartSelect(chart.id)}
                    className={
                      selectedChart === chart.id ? 'ion-activated' : ''
                    }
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
                )}
              </React.Fragment>
            ))}
          </IonList>
        </IonPopover>
        <div
          style={{
            display: 'flex',
            flexDirection: 'row',
            gap: '16px',
            justifyContent: 'space-between',
            flexShrink: 0,
          }}
        >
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
      {settingsButton && <IonButtons slot="end">{settingsButton}</IonButtons>}
    </IonToolbar>
  );
};

export default ChartToolbar;
