import React from 'react';
import { IonIcon } from '@ionic/react';
import { useTheme } from '@/core/contexts/ThemeContext';
import './AiPigLoader.scss';

interface AiPigLoaderProps {
  /** Primary line under the pig (e.g. "Matching products with AI..."). */
  message?: string;
  /** Smaller secondary line under the message. */
  subtext?: string;
  /**
   * Render centered inside a full-cover, semi-transparent overlay (default).
   * Set false to render just the pig card inline.
   */
  overlay?: boolean;
  /**
   * Cover the whole viewport (position: fixed) instead of the nearest positioned
   * ancestor. Use on full pages where the loader should center on the screen,
   * not on a card that may be partly off-screen.
   */
  fixed?: boolean;
  className?: string;
  testId?: string;
}

/**
 * The animated "eb pig" loading indicator used while an AI request is in flight.
 *
 * Extracted from StandardModalLayout so any surface (modals AND full pages like
 * the receipt detail page) shows the same waiting state for AI work. The pig
 * tints to the active theme's primary color and is ringed by a matching spinner.
 */
const AiPigLoader: React.FC<AiPigLoaderProps> = ({
  message,
  subtext,
  overlay = true,
  fixed = false,
  className,
  testId,
}) => {
  const { palette } = useTheme();
  const primaryColor = palette.pal[0];

  const card = (
    <div className="ai-pig-loader__card">
      <div className="ai-pig-loader__pig-container">
        <IonIcon
          src="/eb-pig-animated.svg?v=1"
          style={{
            width: '120px',
            height: '105px',
            margin: '22px',
            color: primaryColor,
          }}
        />
        <div
          className="ai-pig-loader__spinner"
          style={{
            border: `5px solid ${primaryColor}30`,
            borderTopColor: primaryColor,
          }}
        />
      </div>
      {message && <p className="ai-pig-loader__message">{message}</p>}
      {subtext && <p className="ai-pig-loader__subtext">{subtext}</p>}
    </div>
  );

  if (!overlay) return card;

  const overlayClass = [
    'ai-pig-loader__overlay',
    fixed && 'ai-pig-loader__overlay--fixed',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className={overlayClass} data-testid={testId}>
      {card}
    </div>
  );
};

export default AiPigLoader;
