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
 * Subscribes to centralized forecastYears state from BudgetTrackerService.
 * When changed, triggers ItemEventCalculator to regenerate events.
 */
export const ForecastPeriodButton: React.FC<ForecastPeriodButtonProps> = ({
  testId,
}) => {
  const { budgetTrackerService } = useApp();
  const [forecastYears, setForecastYears] = useState(1);
  const [menuOpen, setMenuOpen] = useState(false);

  // Subscribe to centralized forecast years state
  useEffect(() => {
    const subscription = budgetTrackerService.forecastYears$.subscribe(
      (years) => setForecastYears(years),
    );
    return () => subscription.unsubscribe();
  }, [budgetTrackerService]);

  const handleForecastChange = (years: number) => {
    budgetTrackerService.setForecastYears(years);
  };

  const label =
    FORECAST_OPTIONS.find((o) => o.years === forecastYears)?.shortLabel ||
    '1Y';

  return (
    <>
      <button
        className="forecast-period-button"
        aria-label="Select forecast period"
        onClick={() => setMenuOpen(true)}
        data-testid={testId}
      >
        <span className="forecast-period-label">{label}</span>
      </button>
      <ForecastPeriodMenu
        isOpen={menuOpen}
        onClose={() => setMenuOpen(false)}
        forecastYears={forecastYears}
        onForecastYearsChange={handleForecastChange}
      />
    </>
  );
};

export default ForecastPeriodButton;
