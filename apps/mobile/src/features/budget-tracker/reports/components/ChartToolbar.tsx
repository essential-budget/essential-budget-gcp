import React, { useRef, useState, useMemo } from 'react';
import {
  IonPopover,
  IonList,
  IonItem,
  IonLabel,
  IonModal,
  IonContent,
} from '@ionic/react';
import { Icon } from '@/core/components/Icon';
import { EBToolbar, type EBToolbarItem } from '@/core/components/EBToolbar';
import { ForecastPeriodButton } from '@/core/components/ForecastPeriodButton';
import {
  barChart,
  chevronForward,
  close,
  settingsOutline,
} from 'ionicons/icons';
import { useApp } from '@/core/features/app/contexts/AppContext';
import type { PeriodType } from './charts/PeriodSelector';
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
  /** Optional settings click handler - shows gear icon on right side */
  onSettingsClick?: () => void;
  /** Periods to exclude from the dropdown */
  excludePeriods?: PeriodType[];
  /** Whether to show the forecast period button */
  showForecastPeriod?: boolean;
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
  showForecastPeriod = false,
}) => {
  const { isMobile } = useApp();
  const popoverRef = useRef<any>(null);
  const submenuRefs = useRef<{ [key: string]: any }>({});
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [chartSelectOpen, setChartSelectOpen] = useState(false);
  const [chartSelectEvent, setChartSelectEvent] = useState<
    MouseEvent | undefined
  >();

  const handleChartSelect = (chartId: string) => {
    onChartSelect(chartId);
    // Dismiss all submenus first
    Object.values(submenuRefs.current).forEach((ref) => ref?.dismiss?.());
    popoverRef.current?.dismiss();
    setChartSelectOpen(false);
    setIsModalOpen(false);
  };

  const handleChartSelectClick = (e: React.MouseEvent) => {
    if (isMobile) {
      setIsModalOpen(true);
    } else {
      setChartSelectEvent(e.nativeEvent);
      setChartSelectOpen(true);
    }
  };

  // Left items with overflow support - icons overflow from left when space is tight
  const leftItems = useMemo((): EBToolbarItem[] => {
    const items: EBToolbarItem[] = [
      {
        id: 'chart-select',
        icon: barChart,
        label: 'Select Chart Type',
        onClick: handleChartSelectClick,
        testId: 'chart-select-btn',
      },
    ];
    if (showForecastPeriod) {
      items.push({
        id: 'forecast-period',
        label: 'Forecast Period',
        render: () => <ForecastPeriodButton testId="chart-forecast-period-btn" />,
      });
    }
    if (onSettingsClick) {
      items.push({
        id: 'settings',
        icon: settingsOutline,
        label: 'Chart Settings',
        onClick: onSettingsClick,
        testId: 'chart-settings-btn',
      });
    }
    return items;
  }, [isMobile, showForecastPeriod, onSettingsClick]);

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
                    className={
                      selectedChart === child.id ? 'ion-activated' : ''
                    }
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
      <EBToolbar
        leftItems={leftItems}
        centerContent={centerContent}
        overflowPosition="left"
      />

      {/* Desktop: Popover positioned below button via click event */}
      {!isMobile && (
        <IonPopover
          ref={popoverRef}
          isOpen={chartSelectOpen}
          event={chartSelectEvent}
          onDidDismiss={() => setChartSelectOpen(false)}
          dismissOnSelect={false}
          side="bottom"
          alignment="start"
        >
          {renderChartList(false)}
        </IonPopover>
      )}

      {/* Mobile: Full-screen modal */}
      {isMobile && (
        <IonModal
          isOpen={isModalOpen}
          onDidDismiss={() => setIsModalOpen(false)}
        >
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
          <IonContent>{renderChartList(true)}</IonContent>
        </IonModal>
      )}
    </>
  );
};

export default ChartToolbar;
