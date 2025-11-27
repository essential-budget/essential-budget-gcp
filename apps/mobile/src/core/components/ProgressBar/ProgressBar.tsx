import React from 'react';

interface ProgressBarProps {
  /** Progress value (typically 0 to 100, but can exceed 100 for overspending) */
  value: number;
  /** Height of the progress bar in pixels */
  height?: number;
  /** Maximum width of the progress bar */
  maxWidth?: string;
  /** Color thresholds for the progress bar */
  thresholds?: {
    danger?: number;
    warning?: number;
    success?: number;
  };
  /** Whether to show smooth transition animation */
  animated?: boolean;
  /** Custom class name */
  className?: string;
  /** Custom styles */
  style?: React.CSSProperties;
  /** Allow values over 100% (for overspending scenarios) */
  allowOverflow?: boolean;
}

/**
 * A customizable progress bar component with color thresholds
 */
const ProgressBar: React.FC<ProgressBarProps> = ({
  value,
  height = 6,
  maxWidth,
  thresholds = {
    danger: 100.0001, // Only danger if *over* 100%
    warning: 100, // Yellow at exactly 100%
    success: 1,
  },
  animated = true,
  className,
  style,
  allowOverflow = false,
}) => {
  // Clamp value based on allowOverflow prop
  const clampedValue = allowOverflow
    ? Math.max(0, value)  // Only ensure it's not negative
    : Math.min(100, Math.max(0, value));  // Clamp between 0 and 100

  // For display, cap at 100% for the bar width but show actual percentage
  const barWidth = Math.min(100, clampedValue);

  // Determine color based on thresholds
  const getProgressColor = (): string => {
    // Use actual value (not clamped) for color determination
    if (thresholds.danger && value >= thresholds.danger) {
      return 'var(--ion-color-danger)';
    }
    if (thresholds.warning && value >= thresholds.warning) {
      return 'var(--ion-color-warning)';
    }
    if (thresholds.success && value >= thresholds.success) {
      return 'var(--ion-color-success)';
    }
    return 'var(--ion-color-medium)';
  };

  return (
    <div
      className={className}
      style={{
        width: '100%',
        maxWidth,
        height: `${height}px`,
        backgroundColor: '#cccccc',
        borderRadius: `${height / 2}px`,
        overflow: 'hidden',
        position: 'relative',
        ...style,
      }}
    >
      <div
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          height: '100%',
          width: `${barWidth}%`,
          backgroundColor: getProgressColor(),
          transition: animated ? 'width 0.3s ease' : undefined,
        }}
      />
    </div>
  );
};

export default ProgressBar;