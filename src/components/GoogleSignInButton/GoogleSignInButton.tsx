import React from 'react';
import { IonButton } from '@ionic/react';
import { PlatformService } from '@/services/PlatformService';
import { usePlatformIcon } from '@/contexts/PlatformIconContext';
import './GoogleSignInButton.scss';
import { useTheme } from '@/App';

interface GoogleSignInButtonProps {
  onClick: () => void;
  disabled?: boolean;
  loading?: boolean;
  size?: 'default' | 'large';
  expand?: 'block' | 'full';
  className?: string;
  variant?: 'sign-in' | 'sign-up' | 'continue'; // Different text variations
}

const GoogleSignInButton: React.FC<GoogleSignInButtonProps> = ({
  onClick,
  disabled = false,
  loading = false,
  size = 'large',
  expand = 'block',
  className = '',
  variant = 'sign-in',
}) => {
  const { isDark } = useTheme();
  const { platform } = usePlatformIcon();

  // Determine which button theme to use based on current theme
  const getButtonTheme = (): 'light' | 'dark' | 'neutral' => {
    if (isDark) {
      return 'dark';
    }
    return 'light';
  };

  const theme = getButtonTheme();

  // Get platform-specific asset path
  const getPlatformAssetPath = (): string => {
    const platformFolder =
      platform === 'web' ? 'web' : platform === 'ios' ? 'ios' : 'android';
    const themeFolder = theme;
    const filename = `${platformFolder}_${theme}_rd_SI.svg`;

    const filepath = `/src/assets/google-signin/${platformFolder}/svg/${themeFolder}/${filename}`;
    console.log('>>> filepath', filepath);
    return filepath;
  };

  // Get button text based on variant
  const getButtonText = (): string => {
    if (loading) return 'Signing in...';

    switch (variant) {
      case 'sign-up':
        return 'Sign up with Google';
      case 'continue':
        return 'Continue with Google';
      case 'sign-in':
      default:
        return 'Sign in with Google';
    }
  };

  const assetPath = getPlatformAssetPath();
  const buttonText = getButtonText();

  // For web, we'll try to use the SVG assets as background images
  // For native, we'll use styled buttons that match Google's guidelines
  const isWeb = PlatformService.isWeb();

  if (isWeb) {
    // Web implementation - try to use Google's official SVG assets first
    return (
      <button
        className={`google-signin-btn google-signin-btn--${theme} google-signin-btn--${platform} ${
          size === 'large' ? 'google-signin-btn--large' : ''
        } ${expand === 'block' ? 'google-signin-btn--block' : ''} ${
          disabled ? 'google-signin-btn--disabled' : ''
        } ${className}`}
        onClick={onClick}
        disabled={disabled || loading}
        type="button"
        aria-label={buttonText}
        style={{
          // Try to use the asset as background image
          backgroundImage: `url('${assetPath}')`,
          backgroundRepeat: 'no-repeat',
          backgroundPosition: 'center',
          backgroundSize: 'contain',
        }}
        onError={(e) => {
          // Fallback: remove background image if asset fails to load
          const target = e.target as HTMLElement;
          target.style.backgroundImage = 'none';
          target.classList.add('google-signin-btn--fallback');
        }}
      >
        <span className="google-signin-btn__text">{buttonText}</span>
      </button>
    );
  } else {
    // Native implementation using Ionic button with custom styling
    return (
      <IonButton
        expand={expand}
        size={size}
        className={`google-signin-btn-native google-signin-btn-native--${theme} google-signin-btn-native--${platform} ${className}`}
        onClick={onClick}
        disabled={disabled || loading}
        fill="outline"
      >
        <div className="google-signin-btn-native__content">
          <div className="google-signin-btn-native__icon">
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
          <span className="google-signin-btn-native__text">{buttonText}</span>
        </div>
      </IonButton>
    );
  }
};

export default GoogleSignInButton;
