import React from 'react';

interface ProgressBarProps {
  /** Progress value from 0 to 100 */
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
}

/**
 * A customizable progress bar component with color thresholds
 */
const ProgressBar: React.FC<ProgressBarProps> = ({
  value,
  height = 6,
  maxWidth,
  thresholds = {
    danger: 100,
    warning: 75,
    success: 1,
  },
  animated = true,
  className,
  style,
}) => {
  // Ensure value is between 0 and 100
  const clampedValue = Math.min(100, Math.max(0, value));

  // Determine color based on thresholds
  const getProgressColor = (): string => {
    if (thresholds.danger && clampedValue >= thresholds.danger) {
      return 'var(--ion-color-danger)';
    }
    if (thresholds.warning && clampedValue >= thresholds.warning) {
      return 'var(--ion-color-warning)';
    }
    if (thresholds.success && clampedValue >= thresholds.success) {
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
          width: `${clampedValue}%`,
          backgroundColor: getProgressColor(),
          transition: animated ? 'width 0.3s ease' : undefined,
        }}
      />
    </div>
  );
};

export default ProgressBar;