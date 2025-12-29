import React, { useRef, useMemo, useState } from 'react';
import { IonPopover, IonList, IonItem, IonLabel, IonModal, IonContent } from '@ionic/react';
import { Icon } from '@/core/components/Icon';
import { EBToolbar, type EBToolbarItem } from '@/core/components/EBToolbar';
import { barChart, chevronForward, close, settingsOutline, timeOutline } from 'ionicons/icons';
import { useApp } from '@/core/features/app/contexts/AppContext';
import type { PeriodType } from './charts/PeriodSelector';
import DateRangeNavigator from './charts/DateRangeNavigator';
import { chartTypes } from '../constants/chartTypes';
import ForecastPeriodMenu from '../../planner/components/ForecastPeriodMenu';
import { FORECAST_OPTIONS } from '@/features/budget-tracker/services/state';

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
  /** Optional settings click handler - shows gear icon on right side */
  onSettingsClick?: () => void;
  /** Periods to exclude from the dropdown */
  excludePeriods?: PeriodType[];
  /** Current forecast period in months */
  forecastMonths?: number;
  /** Called when forecast period changes */
  onForecastMonthsChange?: (months: number) => void;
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
  onSettingsClick,
  excludePeriods = [],
  forecastMonths = 6,
  onForecastMonthsChange,
}) => {
  const { isMobile } = useApp();
  const popoverRef = useRef<any>(null);
  const submenuRefs = useRef<{ [key: string]: any }>({});
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [forecastMenuOpen, setForecastMenuOpen] = useState(false);

  const handleChartSelect = (chartId: string) => {
    onChartSelect(chartId);
    // Dismiss all submenus first
    Object.values(submenuRefs.current).forEach((ref) => ref?.dismiss?.());
    popoverRef.current?.dismiss();
    setIsModalOpen(false);
  };

  const leftItems = useMemo((): EBToolbarItem[] => {
    const items: EBToolbarItem[] = [
      {
        id: 'chart-select',
        icon: barChart,
        label: 'Select Chart Type',
        // On mobile, open modal; on desktop, the buttonId triggers the popover
        onClick: isMobile ? () => setIsModalOpen(true) : undefined,
        buttonId: isMobile ? undefined : 'chart-select-trigger',
      },
    ];

    // Add forecast period if handler is provided
    if (onForecastMonthsChange) {
      const shortLabel = FORECAST_OPTIONS.find((o) => o.months === forecastMonths)?.shortLabel || '6M';
      items.push({
        id: 'forecast-period',
        icon: timeOutline,
        label: `Forecast Period: ${shortLabel}`,
        onClick: () => setForecastMenuOpen(true),
        buttonId: 'chart-forecast-period-btn',
      });
    }

    return items;
  }, [isMobile, forecastMonths, onForecastMonthsChange]);

  const rightItems = useMemo((): EBToolbarItem[] => {
    const items: EBToolbarItem[] = [];
    if (onSettingsClick) {
      items.push({
        id: 'settings',
        icon: settingsOutline,
        label: 'Chart Settings',
        onClick: onSettingsClick,
      });
    }
    return items;
  }, [onSettingsClick]);

  const centerContent = (
    <DateRangeNavigator
      dateRangeText={dateRangeText}
      onPrevious={onPreviousPeriod}
      onNext={onNextPeriod}
      canGoPrevious={canGoPrevious}
      canGoNext={canGoNext}
      selectedPeriod={selectedPeriod}
      onPeriodChange={onPeriodChange}
      excludePeriods={excludePeriods}
    />
  );

  // Render chart list items - used in both popover and modal
  const renderChartList = (inModal: boolean) => (
    <IonList>
      {chartTypes.map((chart) => (
        <React.Fragment key={chart.id}>
          {chart.children ? (
            <>
              {/* Parent with children - triggers flyout submenu on desktop, inline expand on mobile */}
              <IonItem
                button
                id={inModal ? undefined : `submenu-trigger-${chart.id}`}
                detail={false}
                onClick={inModal ? undefined : undefined}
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
                {!inModal && (
                  <Icon
                    ionIcon={chevronForward}
                    slot="end"
                    color="var(--ion-color-medium)"
                  />
                )}
              </IonItem>
              {/* Show children inline in modal, flyout submenu on desktop */}
              {inModal ? (
                chart.children.map((child) => (
                  <IonItem
                    key={child.id}
                    button
                    onClick={() => handleChartSelect(child.id)}
                    className={selectedChart === child.id ? 'ion-activated' : ''}
                    style={{ paddingLeft: '1rem' }}
                  >
                    <div
                      style={{
                        marginRight: '12px',
                        marginLeft: '1rem',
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
                ))
              ) : (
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
                        className={selectedChart === child.id ? 'ion-activated' : ''}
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
              )}
            </>
          ) : (
            <IonItem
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
          )}
        </React.Fragment>
      ))}
    </IonList>
  );

  return (
    <>
      <EBToolbar leftItems={leftItems} centerContent={centerContent} rightItems={rightItems} />

      {/* Desktop: Popover positioned below button */}
      {!isMobile && (
        <IonPopover
          ref={popoverRef}
          trigger="chart-select-trigger"
          triggerAction="click"
          dismissOnSelect={false}
          side="bottom"
          alignment="start"
        >
          {renderChartList(false)}
        </IonPopover>
      )}

      {/* Mobile: Full-screen modal */}
      {isMobile && (
        <IonModal isOpen={isModalOpen} onDidDismiss={() => setIsModalOpen(false)}>
          <EBToolbar
            title="Select Chart"
            titleAlign="left"
            rightItems={[
              {
                id: 'close',
                icon: close,
                label: 'Close',
                onClick: () => setIsModalOpen(false),
              },
            ]}
          />
          <IonContent>
            {renderChartList(true)}
          </IonContent>
        </IonModal>
      )}

      {/* Forecast Period Menu */}
      {onForecastMonthsChange && (
        <ForecastPeriodMenu
          isOpen={forecastMenuOpen}
          onClose={() => setForecastMenuOpen(false)}
          triggerId="chart-forecast-period-btn"
          forecastMonths={forecastMonths}
          onForecastMonthsChange={onForecastMonthsChange}
        />
      )}
    </>
  );
};

export default ChartToolbar;
