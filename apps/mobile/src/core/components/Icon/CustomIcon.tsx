import { FC, useMemo } from 'react';
import { sanitizeSvg, normalizeSvg } from '@/core/utils/SvgValidation';

export interface CustomIconProps {
  /** SVG content string */
  svg: string;
  /** Optional class name */
  className?: string;
  /** Icon color (applied via CSS currentColor) */
  color?: string;
  /** Background color */
  backgroundColor?: string;
  /** Width/height of the icon */
  width?: string;
  /** Whether to show a border */
  border?: boolean;
  /** Border color */
  borderColor?: string;
}

/**
 * CustomIcon - Renders user-uploaded or AI-generated SVG icons
 *
 * Features:
 * - Sanitizes SVG content for security
 * - Normalizes SVG for consistent rendering
 * - Supports CSS currentColor for dynamic coloring
 * - Matches the styling of the built-in Icon component
 */
export const CustomIcon: FC<CustomIconProps> = ({
  svg,
  className,
  color = 'var(--ion-text-color)',
  backgroundColor,
  width = '1.5625rem',
  border = true,
  borderColor = 'var(--ion-text-color)',
}) => {
  // Sanitize and normalize the SVG content
  const sanitizedSvg = useMemo(() => {
    if (!svg) return '';

    // First sanitize for security
    const sanitizeResult = sanitizeSvg(svg);
    if (!sanitizeResult.success) {
      console.warn('SVG sanitization failed:', sanitizeResult.errors);
      return '';
    }

    // Then normalize for consistent rendering
    return normalizeSvg(sanitizeResult.svg);
  }, [svg]);

  // Container styles to match Icon component
  const containerStyle: React.CSSProperties = {
    color,
    backgroundColor,
    border: border ? `1px solid ${borderColor}` : 'unset',
    borderRadius: border ? '0.25rem' : 'none',
    padding: '0.25rem',
    width,
    minWidth: width,
    height: width,
    minHeight: width,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    transition: 'all 0.2s ease',
  };

  // If SVG is empty or invalid, show placeholder
  if (!sanitizedSvg) {
    return (
      <div
        className={className}
        style={{
          ...containerStyle,
          opacity: 0.3,
        }}
        aria-hidden="true"
      >
        <svg viewBox="0 0 24 24" width="100%" height="100%">
          <circle
            cx="12"
            cy="12"
            r="9"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          />
          <path
            d="M12 8v4M12 16h.01"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          />
        </svg>
      </div>
    );
  }

  return (
    <div
      className={className}
      style={containerStyle}
      aria-hidden="true"
      // dangerouslySetInnerHTML is safe here because SVG is sanitized via sanitizeSvg()
      dangerouslySetInnerHTML={{ __html: sanitizedSvg }}
    />
  );
};

export default CustomIcon;
