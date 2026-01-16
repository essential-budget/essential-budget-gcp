import React, { useMemo, useId } from 'react';
import { IonPopover, IonList, IonItem, IonLabel } from '@ionic/react';
import {
  chevronBackOutline,
  chevronForwardOutline,
  checkmarkOutline,
} from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import { IconButton } from '@/core/components/IconButton';
import { useFontSize } from '@/core/hooks/useFontSize';
import { getScaledChartFonts } from '@/core/utils/FontScaleUtils';
import './CalendarDateRangeNavigator.scss';

interface CalendarViewOption {
  view: string;
  label: string;
}

interface CalendarDateRangeNavigatorProps {
  /** Title text displayed in the center (e.g., "January 2024") */
  title: string;
  /** Current calendar view (e.g., 'dayGridMonth') */
  currentView: string;
  /** Available view options for the dropdown */
  viewOptions: CalendarViewOption[];
  /** Callback when navigating to previous period */
  onPrevious?: () => void;
  /** Callback when navigating to next period */
  onNext?: () => void;
  /** Callback when navigating to today */
  onToday?: () => void;
  /** Callback when view changes */
  onViewChange?: (view: string) => void;
  /** Variant: 'inline' for toolbar center, 'mobile' for below toolbar */
  variant: 'inline' | 'mobile';
}

const CalendarDateRangeNavigator: React.FC<CalendarDateRangeNavigatorProps> = ({
  title,
  currentView,
  viewOptions,
  onPrevious,
  onNext,
  onToday,
  onViewChange,
  variant,
}) => {
  const { fontSize } = useFontSize();
  const scaledFontSizes = useMemo(() => getScaledChartFonts(), [fontSize]);
  const triggerId = useId();

  const titleWidth = currentView === 'dayGridWeek' ? '15em' : '8.5em';

  return (
    <>
      <div
        className={`calendar-date-range-navigator calendar-date-range-navigator--${variant}`}
      >
        <IconButton
          ionIcon={chevronBackOutline}
          onClick={onPrevious}
          ariaLabel="Previous Period"
          title="Previous Period"
        />
        {onToday && (
          <IconButton
            src="/assets/icons/calendar-1.svg"
            onClick={onToday}
            ariaLabel="Go to Today"
            title="Go to Today"
          />
        )}
        <button
          id={triggerId}
          className="calendar-date-range-navigator__title-btn"
          aria-label="Change calendar view"
          style={{
            fontSize: `${scaledFontSizes.legend}px`,
            width: titleWidth,
          }}
        >
          {title}
        </button>
        <IconButton
          ionIcon={chevronForwardOutline}
          onClick={onNext}
          ariaLabel="Next Period"
          title="Next Period"
        />
      </div>

      <IonPopover
        trigger={triggerId}
        dismissOnSelect={true}
        side="bottom"
        alignment="center"
      >
        <IonList>
          {viewOptions.map((option) => (
            <IonItem
              key={option.view}
              button
              onClick={() => onViewChange?.(option.view)}
              detail={false}
            >
              <IonLabel>{option.label}</IonLabel>
              {currentView === option.view && (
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
  );
};

export default CalendarDateRangeNavigator;
