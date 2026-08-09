import React, { useState, useMemo } from 'react';
import { IonList, IonItem, IonLabel } from '@ionic/react';
import { EBToolbar, type EBToolbarItem } from '@/core/components/EBToolbar';
import { ForecastPeriodButton } from '@/core/components/ForecastPeriodButton';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import {
  barChartOutline,
  settingsOutline,
  shuffleOutline,
} from 'ionicons/icons';
import type { PeriodType } from './charts/PeriodSelector';
import DateRangeNavigator from './charts/DateRangeNavigator';
import {
  chartTypes as defaultChartTypes,
  type ChartType,
} from '../constants/chartTypes';

interface ChartToolbarProps {
  selectedChart: string;
  onChartSelect: (chartId: string) => void;
  /** Optional filtered chart types - defaults to all charts */
  chartTypes?: ChartType[];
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
  /** Callback to navigate to today's date range */
  onGoToToday?: () => void;
  /** Whether the current view is already showing today (disables Go to Today button) */
  isAtToday?: boolean;
  /** Optional action buttons for the right side (e.g., for Sankey chart) */
  rightItems?: EBToolbarItem[];
  /** Hide the previous (left arrow) button entirely - used for charts that don't support history */
  hidePrevious?: boolean;
  /** Hide the entire date range navigator (used for non-temporal views like Subscriptions) */
  hideDateRange?: boolean;
  /** Callback for reconcile button - always shown when provided */
  onReconcile?: () => void;
}

const ChartToolbar: React.FC<ChartToolbarProps> = ({
  selectedChart,
  onChartSelect,
  chartTypes = defaultChartTypes,
  selectedPeriod,
  onPeriodChange,
  dateRangeText,
  onPreviousPeriod,
  onNextPeriod,
  canGoPrevious = true,
  canGoNext = true,
  disabled = false,
  onSettingsClick,
  excludePeriods = [],
  showForecastPeriod = false,
  onGoToToday,
  isAtToday = false,
  rightItems,
  hidePrevious = false,
  hideDateRange = false,
  onReconcile,
}) => {
  const [isModalOpen, setIsModalOpen] = useState(false);

  const handleChartSelect = (chartId: string) => {
    onChartSelect(chartId);
    setIsModalOpen(false);
  };

  // Left items with overflow support - icons overflow from left when space is tight
  const leftItems = useMemo((): EBToolbarItem[] => {
    const items: EBToolbarItem[] = [
      {
        id: 'chart-select',
        icon: barChartOutline,
        label: 'Select Report',
        onClick: () => setIsModalOpen(true),
        testId: 'chart-select-btn',
      },
    ];
    if (showForecastPeriod) {
      items.push({
        id: 'forecast-period',
        label: 'Forecast Period',
        render: () => (
          <ForecastPeriodButton testId="chart-forecast-period-btn" />
        ),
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
  }, [showForecastPeriod, onSettingsClick]);

  // Date range navigator centered in toolbar with optional "Go to Today" button
  const centerContent = useMemo(
    () => (
      <DateRangeNavigator
        dateRangeText={dateRangeText}
        onPrevious={onPreviousPeriod}
        onNext={onNextPeriod}
        canGoPrevious={canGoPrevious}
        canGoNext={canGoNext}
        disabled={disabled}
        selectedPeriod={selectedPeriod}
        onPeriodChange={onPeriodChange}
        excludePeriods={excludePeriods}
        onGoToToday={onGoToToday}
        isAtToday={isAtToday}
        hidePrevious={hidePrevious}
      />
    ),
    [
      dateRangeText,
      onPreviousPeriod,
      onNextPeriod,
      canGoPrevious,
      canGoNext,
      disabled,
      selectedPeriod,
      onPeriodChange,
      excludePeriods,
      onGoToToday,
      isAtToday,
      hidePrevious,
    ],
  );

  // Render chart list items
  const renderChartList = () => (
    <IonList inset={true}>
      {chartTypes.map((chart) => (
        <React.Fragment key={chart.id}>
          {chart.children ? (
            <>
              {/* Parent with children - show inline. It dims with its children
                  when every report under it is gated, so a bright heading
                  never sits above greyed-out rows. */}
              <IonItem detail={false} disabled={chart.disabled}>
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
              {/* Children inline */}
              {chart.children.map((child) => (
                <IonItem
                  key={child.id}
                  button
                  disabled={child.disabled}
                  onClick={
                    child.disabled
                      ? undefined
                      : () => handleChartSelect(child.id)
                  }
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
                    <p>{child.disabledNote ?? child.description}</p>
                  </IonLabel>
                </IonItem>
              ))}
            </>
          ) : (
            <IonItem
              button
              disabled={chart.disabled}
              onClick={
                chart.disabled ? undefined : () => handleChartSelect(chart.id)
              }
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
                <p>{chart.disabledNote ?? chart.description}</p>
              </IonLabel>
            </IonItem>
          )}
        </React.Fragment>
      ))}
    </IonList>
  );

  const combinedRightItems = useMemo((): EBToolbarItem[] | undefined => {
    const items: EBToolbarItem[] = [];
    // Add-item (+) comes first from rightItems, then Match Transactions
    if (rightItems) {
      const addItem = rightItems.find((i) => i.id === 'add-item');
      if (addItem) items.push(addItem);
    }
    if (onReconcile) {
      // Internal id stays 'reconcile' for backwards-compat; user-visible
      // label is "Match Transactions" because it opens that dialog.
      items.push({
        id: 'reconcile',
        icon: shuffleOutline,
        label: 'Match Transactions',
        onClick: onReconcile,
      });
    }
    if (rightItems) {
      items.push(...rightItems.filter((i) => i.id !== 'add-item'));
    }
    return items.length > 0 ? items : undefined;
  }, [onReconcile, rightItems]);

  return (
    <>
      <EBToolbar
        leftItems={leftItems}
        centerContent={hideDateRange ? undefined : centerContent}
        rightItems={combinedRightItems}
        absoluteCenter={!hideDateRange}
        overflowPosition="right"
      />

      <StandardModalLayout
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        title="Select Report"
      >
        {renderChartList()}
      </StandardModalLayout>
    </>
  );
};

export default ChartToolbar;
