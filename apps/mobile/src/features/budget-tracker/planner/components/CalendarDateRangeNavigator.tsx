import React, { useMemo, useId, useState } from 'react';
import { IonPopover, IonList, IonItem, IonLabel } from '@ionic/react';
import {
  chevronBackOutline,
  chevronForwardOutline,
  checkmarkOutline,
} from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import { IconButton } from '@/core/components/IconButton';
import { useFontSize } from '@/core/hooks/useFontSize';
import { useResponsiveBreakpoint } from '@/core/hooks/useResponsiveBreakpoint';
import { getScaledChartFonts } from '@/core/utils/FontScaleUtils';
import './CalendarDateRangeNavigator.scss';

/** Breakpoint for compact mode in em units (scales with font size) */
const COMPACT_BREAKPOINT_EM = 64; // 64em = 1024px at 16px base font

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
}

const CalendarDateRangeNavigator: React.FC<CalendarDateRangeNavigatorProps> = ({
  title,
  currentView,
  viewOptions,
  onPrevious,
  onNext,
  onToday,
  onViewChange,
}) => {
  const { fontSize } = useFontSize();
  const scaledFontSizes = useMemo(() => getScaledChartFonts(), [fontSize]);
  const triggerId = useId();
  const [isPopoverOpen, setIsPopoverOpen] = useState(false);
  const isCompact = useResponsiveBreakpoint(COMPACT_BREAKPOINT_EM);

  const handleViewSelect = (view: string) => {
    onViewChange?.(view);
    setIsPopoverOpen(false);
  };

  // Fixed width to prevent toolbar rearranging when switching views
  // Width accommodates longest text (week view: "May 10 – 16, 2026")
  const titleWidth = '12em';

  return (
    <div className="calendar-date-range-navigator">
      {/* On wide screens, show navigation controls in toolbar */}
      {!isCompact && (
        <>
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
        </>
      )}

      <button
        id={triggerId}
        className={`calendar-date-range-navigator__title-btn${isCompact ? ' calendar-date-range-navigator__title-btn--compact' : ''}`}
        aria-label="Change calendar view"
        style={{
          fontSize: `${scaledFontSizes.legend}px`,
          width: titleWidth,
        }}
        onClick={() => setIsPopoverOpen(true)}
      >
        {title}
      </button>

      {/* On wide screens, show next button in toolbar */}
      {!isCompact && (
        <IconButton
          ionIcon={chevronForwardOutline}
          onClick={onNext}
          ariaLabel="Next Period"
          title="Next Period"
        />
      )}

      <IonPopover
        trigger={triggerId}
        isOpen={isPopoverOpen}
        onDidDismiss={() => setIsPopoverOpen(false)}
        side="bottom"
        alignment="center"
      >
        {/* On compact, show navigation controls inside popover */}
        {isCompact && (
          <div className="calendar-date-range-navigator__popover-nav">
            <IconButton
              ionIcon={chevronBackOutline}
              onClick={onPrevious}
              ariaLabel="Previous Period"
            />
            {onToday && (
              <IconButton
                src="/assets/icons/calendar-1.svg"
                onClick={onToday}
                ariaLabel="Go to Today"
                title="Go to Today"
              />
            )}
            <IconButton
              ionIcon={chevronForwardOutline}
              onClick={onNext}
              ariaLabel="Next Period"
            />
          </div>
        )}
        <IonList>
          {viewOptions.map((option) => (
            <IonItem
              key={option.view}
              button
              onClick={() => handleViewSelect(option.view)}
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
    </div>
  );
};

export default CalendarDateRangeNavigator;
