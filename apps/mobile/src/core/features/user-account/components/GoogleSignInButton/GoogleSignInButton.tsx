import React, { useState, useEffect } from 'react';
import { IonButton } from '@ionic/react';
import './GoogleSignInButton.scss';
import { useTheme } from '@/core/contexts/ThemeContext';

interface GoogleSignInButtonProps {
  onClick: () => void;
  disabled?: boolean;
  loading?: boolean;
  size?: 'default' | 'large';
  expand?: 'block' | 'full';
  className?: string;
}

const GoogleSignInButton: React.FC<GoogleSignInButtonProps> = ({
  onClick,
  disabled = false,
  loading = false,
  size = 'large',
  expand = 'block',
  className = '',
}) => {
  const { isDark } = useTheme();
  const [useFallback, setUseFallback] = useState(false);

  // Get the correct SVG based on theme (light or dark only)
  const getSvgPath = () => {
    const theme = isDark ? 'dark' : 'light';
    return `/google-signin/web_${theme}_rd_SI.svg`;
  };

  const svgPath = getSvgPath();

  // Test if SVG loads, fallback to styled button if not
  useEffect(() => {
    const img = new Image();
    img.onload = () => setUseFallback(false);
    img.onerror = () => {
      console.warn('Google SVG failed to load, using fallback');
      setUseFallback(true);
    };
    img.src = svgPath;
  }, [svgPath]);

  const buttonText = loading ? 'Signing in...' : 'Sign in with Google';

  if (useFallback) {
    // Fallback to styled button
    return (
      <IonButton
        expand={expand}
        size={size}
        className={`google-signin-fallback google-signin-fallback--${isDark ? 'dark' : 'light'} ${className}`}
        onClick={onClick}
        disabled={disabled || loading}
        fill="outline"
      >
        <div className="google-signin-fallback__content">
          <div className="google-signin-fallback__icon">
            <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
              <path
                fill="#4285F4"
                d="M16.51 8H8.98v3h4.3c-.18 1-.74 1.48-1.6 2.04v2.01h2.6a7.8 7.8 0 0 0 2.38-5.88c0-.57-.05-.66-.15-1.18z"
              />
              <path
                fill="#34A853"
                d="M8.98 17c2.16 0 3.97-.72 5.3-1.94l-2.6-2.04a4.8 4.8 0 0 1-2.7.75c-2.087 0-3.86-1.408-4.492-3.304h-2.68v2.094A7.974 7.974 0 0 0 8.98 17z"
              />
              <path
                fill="#FBBC05"
                d="M4.49 10.76a4.85 4.85 0 0 1-.25-1.76c0-.61.09-1.21.25-1.76V5.15H1.76a7.98 7.98 0 0 0 0 7.7l2.73-2.09z"
              />
              <path
                fill="#EB4335"
                d="M8.98 4.72c1.17 0 2.23.4 3.06 1.2l2.3-2.3A7.95 7.95 0 0 0 8.98 1a7.98 7.98 0 0 0-7.22 4.15l2.73 2.09c.63-1.895 2.405-3.304 4.49-3.304z"
              />
            </svg>
          </div>
          <span className="google-signin-fallback__text">{buttonText}</span>
        </div>
      </IonButton>
    );
  }

  // SVG button
  return (
    <button
      className={`google-signin-svg ${size === 'large' ? 'google-signin-svg--large' : ''} ${
        expand === 'block' ? 'google-signin-svg--block' : ''
      } ${disabled ? 'google-signin-svg--disabled' : ''} ${className}`}
      onClick={onClick}
      disabled={disabled || loading}
      type="button"
      aria-label={buttonText}
      style={{
        backgroundImage: `url('${svgPath}')`,
        backgroundRepeat: 'no-repeat',
        backgroundPosition: 'center',
        backgroundSize: 'contain',
      }}
    >
      <span className="sr-only">{buttonText}</span>
    </button>
  );
};

export default GoogleSignInButton;
