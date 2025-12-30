import React, { useState, useEffect } from 'react';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { FORECAST_OPTIONS } from '@/features/budget-tracker/services/state';
import ForecastPeriodMenu from '@/features/budget-tracker/planner/components/ForecastPeriodMenu';
import './ForecastPeriodButton.scss';

interface ForecastPeriodButtonProps {
  /** Optional test ID for testing */
  testId?: string;
}

/**
 * ForecastPeriodButton - Self-contained button for selecting forecast period
 *
 * Subscribes to centralized forecastMonths state from BudgetTrackerService.
 * When changed, triggers ItemEventCalculator to regenerate events.
 */
export const ForecastPeriodButton: React.FC<ForecastPeriodButtonProps> = ({
  testId,
}) => {
  const { budgetTrackerService } = useApp();
  const [forecastMonths, setForecastMonths] = useState(6);
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuEvent, setMenuEvent] = useState<MouseEvent | undefined>();

  // Subscribe to centralized forecast months state
  useEffect(() => {
    const subscription = budgetTrackerService.forecastMonths$.subscribe(
      (months) => setForecastMonths(months),
    );
    return () => subscription.unsubscribe();
  }, [budgetTrackerService]);

  const handleClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    setMenuEvent(e.nativeEvent);
    setMenuOpen(true);
  };

  const handleForecastChange = (months: number) => {
    budgetTrackerService.setForecastMonths(months);
  };

  const label =
    FORECAST_OPTIONS.find((o) => o.months === forecastMonths)?.shortLabel ||
    '6M';

  return (
    <>
      <button
        className="forecast-period-button"
        aria-label="Select forecast period"
        onClick={handleClick}
        data-testid={testId}
      >
        <span className="forecast-period-label">{label}</span>
      </button>
      <ForecastPeriodMenu
        isOpen={menuOpen}
        onClose={() => setMenuOpen(false)}
        event={menuEvent}
        forecastMonths={forecastMonths}
        onForecastMonthsChange={handleForecastChange}
      />
    </>
  );
};

export default ForecastPeriodButton;
