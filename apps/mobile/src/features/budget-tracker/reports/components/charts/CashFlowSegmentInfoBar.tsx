import React from 'react';
import { checkmarkOutline } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import { DateUtils, NumberUtils, type DateFormatType } from '@my-eb-app/shared';
import { FlowEventStatus } from '@my-eb-app/shared/types/budget-tracker';
import type {
  AggregateStackSegment,
  CashFlowBarType,
  EventStackSegment,
  StackSegment,
} from './cashFlowTypes';

/** What the bar chart knows about the segment under the pointer. */
export interface CashFlowSegmentHover {
  segment: StackSegment;
  barType: CashFlowBarType;
  /** The whole bar's major-unit total (the share denominator). */
  barTotal: number;
  /** The period's axis label, such as "Jan" or "Jun 1". */
  periodLabel: string;
  eventDate: Date | null;
  /** X position for desktop positioning; null centers the bar. */
  barCenterX: number | null;
}

interface CashFlowSegmentInfoBarProps {
  info: CashFlowSegmentHover;
  containerWidth: number;
  isMobile: boolean;
  fontSizePx: number;
  dateFormat: DateFormatType;
  currency: string;
  colors: { income: string; expense: string };
}

const EDGE_MARGIN = 8;
// Conservative estimate for long item names, used to keep the bar on screen.
const ESTIMATED_WIDTH = 450;

/** Where the bar sits: centered above the bar, or pinned to an edge. */
function placement(
  barCenterX: number,
  containerWidth: number,
): Pick<React.CSSProperties, 'left' | 'right' | 'transform'> {
  if (barCenterX - ESTIMATED_WIDTH / 2 < EDGE_MARGIN) {
    return { left: EDGE_MARGIN };
  }
  if (barCenterX + ESTIMATED_WIDTH / 2 > containerWidth - EDGE_MARGIN) {
    return { left: 'auto', right: EDGE_MARGIN };
  }
  return { left: barCenterX, transform: 'translateX(-50%)' };
}

function eventCountLabel(count: number): string {
  return `${count} event${count === 1 ? '' : 's'}`;
}

const EventStatusIcon: React.FC<{
  status: EventStackSegment['event']['sts'];
  sizePx: number;
}> = ({ status, sizePx }) => {
  if (status === FlowEventStatus.Paid) {
    return (
      <Icon
        ionIcon={checkmarkOutline}
        style={{
          fontSize: `${sizePx}px`,
          width: `${sizePx}px`,
          height: `${sizePx}px`,
          color: '#10b981',
        }}
      />
    );
  }
  if (status === FlowEventStatus.Resolved) {
    return (
      <img
        src="/assets/icons/circle-check-big.svg"
        alt="Resolved"
        style={{
          width: `${sizePx}px`,
          height: `${sizePx}px`,
          filter:
            'invert(52%) sepia(87%) saturate(398%) hue-rotate(93deg) brightness(97%) contrast(92%)',
        }}
      />
    );
  }
  if (status === FlowEventStatus.Deleted) {
    return <span style={{ color: 'var(--ion-color-danger)' }}>✗</span>;
  }
  return null;
};

/**
 * The strip shown above the Cash Flow Bar Chart while a segment is hovered
 * (or tapped on a phone).
 *
 * An event segment describes that event: its name, status, date, amount and
 * share of the bar. An aggregate block (Yearly and Quarterly) describes the
 * whole period instead: "Income, Jan" or "Expenses, Jun 1", the bar's total
 * and how many events it holds. It never names one of those events or shows
 * a share, because the block is not one event (R014, D-125).
 */
const CashFlowSegmentInfoBar: React.FC<CashFlowSegmentInfoBarProps> = ({
  info,
  containerWidth,
  isMobile,
  fontSizePx,
  dateFormat,
  currency,
  colors,
}) => {
  const { segment } = info;
  const desktopPlacement = placement(
    info.barCenterX ?? containerWidth / 2,
    containerWidth,
  );
  const amountColor =
    info.barType === 'income' ? colors.income : colors.expense;
  const formatAmount = (majorUnits: number) =>
    NumberUtils.getFormatter(currency).format(majorUnits);

  return (
    <div
      data-testid="cash-flow-segment-info"
      data-segment-kind={segment.kind}
      style={{
        position: 'absolute',
        top: 8,
        ...(isMobile
          ? { left: '50%', transform: 'translateX(-50%)' }
          : desktopPlacement),
        width: 'fit-content',
        maxWidth: isMobile
          ? 'calc(100% - 16px)'
          : `calc(100% - ${EDGE_MARGIN * 2}px)`,
        backgroundColor: 'var(--ion-background-color)',
        border: '1px solid var(--ion-color-light)',
        borderRadius: '4px',
        padding: '8px 12px',
        zIndex: 10,
        display: 'flex',
        flexDirection: isMobile ? 'column' : 'row',
        alignItems: 'center',
        gap: isMobile ? '4px' : '0',
        whiteSpace: 'nowrap',
        fontSize: `${fontSizePx}px`,
        boxShadow: '0 2px 8px rgba(0, 0, 0, 0.1)',
      }}
    >
      {segment.kind === 'aggregate' ? (
        <AggregateContent
          segment={segment}
          periodLabel={info.periodLabel}
          isMobile={isMobile}
          amount={formatAmount(segment.amount)}
          amountColor={amountColor}
        />
      ) : (
        <EventContent
          segment={segment}
          info={info}
          isMobile={isMobile}
          fontSizePx={fontSizePx}
          dateFormat={dateFormat}
          amount={formatAmount(segment.amount)}
          amountColor={amountColor}
        />
      )}
    </div>
  );
};

const titleStyle = (isMobile: boolean): React.CSSProperties => ({
  display: 'flex',
  alignItems: 'center',
  gap: '6px',
  fontWeight: 600,
  flexShrink: 0,
  marginRight: isMobile ? 0 : '12px',
});

const detailStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: '16px',
};

const AggregateContent: React.FC<{
  segment: AggregateStackSegment;
  periodLabel: string;
  isMobile: boolean;
  amount: string;
  amountColor: string;
}> = ({ segment, periodLabel, isMobile, amount, amountColor }) => (
  <>
    <div style={titleStyle(isMobile)}>
      <span>
        {segment.barType === 'income' ? 'Income' : 'Expenses'}, {periodLabel}
      </span>
    </div>
    <div style={detailStyle}>
      <span style={{ fontWeight: 600, color: amountColor }}>{amount}</span>
      <span style={{ color: 'var(--ion-color-medium)' }}>
        {eventCountLabel(segment.eventCount)}
      </span>
    </div>
  </>
);

const EventContent: React.FC<{
  segment: EventStackSegment;
  info: CashFlowSegmentHover;
  isMobile: boolean;
  fontSizePx: number;
  dateFormat: DateFormatType;
  amount: string;
  amountColor: string;
}> = ({
  segment,
  info,
  isMobile,
  fontSizePx,
  dateFormat,
  amount,
  amountColor,
}) => (
  <>
    <div style={titleStyle(isMobile)}>
      <span>{segment.event.item?.nm || 'Unknown'}</span>
      <EventStatusIcon status={segment.event.sts} sizePx={fontSizePx} />
    </div>
    <div style={detailStyle}>
      <span style={{ color: 'var(--ion-color-medium)' }}>
        {info.eventDate ? DateUtils.formatDate(info.eventDate, dateFormat) : ''}
      </span>
      <span style={{ fontWeight: 600, color: amountColor }}>{amount}</span>
      <span style={{ color: 'var(--ion-color-medium)' }}>
        {info.barTotal > 0
          ? `${((segment.amount / info.barTotal) * 100).toFixed(1)}%`
          : '0%'}
      </span>
    </div>
  </>
);

export default CashFlowSegmentInfoBar;
