import React, { useMemo, useId } from 'react';
import { IonPopover, IonList, IonItem, IonLabel } from '@ionic/react';
import { chevronBackOutline, chevronForwardOutline, chevronDownOutline, checkmarkOutline } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import { IconButton } from '@/core/components/IconButton';
import { useFontSize } from '@/core/hooks/useFontSize';
import { getScaledChartFonts } from '@/core/utils/FontScaleUtils';
import type { PeriodType } from './PeriodSelector';
import './DateRangeNavigator.scss';

interface DateRangeNavigatorProps {
  dateRangeText: string;
  onPrevious: () => void;
  onNext: () => void;
  canGoPrevious?: boolean;
  canGoNext?: boolean;
  /** Selected time period */
  selectedPeriod?: PeriodType;
  /** Callback when period changes */
  onPeriodChange?: (period: PeriodType) => void;
  /** Periods to exclude from the dropdown */
  excludePeriods?: PeriodType[];
}

const PERIOD_LABELS: Record<PeriodType, string> = {
  daily: 'Daily',
  weekly: 'Weekly',
  payperiod: 'Pay Period',
  monthly: 'Monthly',
  quarterly: 'Quarterly',
  yearly: 'Yearly',
};

const DateRangeNavigator: React.FC<DateRangeNavigatorProps> = ({
  dateRangeText,
  onPrevious,
  onNext,
  canGoPrevious = true,
  canGoNext = true,
  selectedPeriod,
  onPeriodChange,
  excludePeriods = [],
}) => {
  const { fontSize } = useFontSize();
  const scaledFontSizes = useMemo(() => getScaledChartFonts(), [fontSize]);
  const triggerId = useId();

  const availablePeriods = useMemo(() => {
    const allPeriods: PeriodType[] = ['daily', 'weekly', 'payperiod', 'monthly', 'quarterly', 'yearly'];
    return allPeriods.filter((p) => !excludePeriods.includes(p));
  }, [excludePeriods]);

  const hasPeriodSelector = selectedPeriod && onPeriodChange;

  return (
    <div className="date-range-navigator">
      <IconButton
        ionIcon={chevronBackOutline}
        onClick={onPrevious}
        disabled={!canGoPrevious}
        ariaLabel="Previous Period"
      />

      {hasPeriodSelector ? (
        <>
          <button
            id={triggerId}
            className="date-range-navigator__title-btn"
            aria-label="Change time period"
            style={{ fontSize: `${scaledFontSizes.legend}px` }}
          >
            {dateRangeText}
            <Icon ionIcon={chevronDownOutline} className="date-range-navigator__chevron" />
          </button>
          <IonPopover
            trigger={triggerId}
            dismissOnSelect={true}
            side="bottom"
            alignment="center"
          >
            <IonList>
              {availablePeriods.map((period) => (
                <IonItem
                  key={period}
                  button
                  onClick={() => onPeriodChange(period)}
                  detail={false}
                >
                  <IonLabel>{PERIOD_LABELS[period]}</IonLabel>
                  {selectedPeriod === period && (
                    <Icon
                      ionIcon={checkmarkOutline}
                      slot="end"
                      color="var(--ion-color-primary)"
                    />
                  )}
                </IonItem>
              ))}
            </IonList>
          </IonPopover>
        </>
      ) : (
        <span
          className="date-range-navigator__title"
          style={{ fontSize: `${scaledFontSizes.legend}px` }}
        >
          {dateRangeText}
        </span>
      )}

      <IconButton
        ionIcon={chevronForwardOutline}
        onClick={onNext}
        disabled={!canGoNext}
        ariaLabel="Next Period"
      />
    </div>
  );
};

export default DateRangeNavigator;
