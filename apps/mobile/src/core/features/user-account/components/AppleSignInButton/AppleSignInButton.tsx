import React from 'react';
import { IonButton } from '@ionic/react';
import './AppleSignInButton.scss';
import { useTheme } from '@/core/contexts/ThemeContext';

interface AppleSignInButtonProps {
  onClick: () => void;
  disabled?: boolean;
  loading?: boolean;
  size?: 'default' | 'large';
  expand?: 'block' | 'full';
  className?: string;
}

const AppleSignInButton: React.FC<AppleSignInButtonProps> = ({
  onClick,
  disabled = false,
  loading = false,
  size = 'large',
  expand = 'block',
  className = '',
}) => {
  const { isDark } = useTheme();

  return (
    <IonButton
      expand={expand}
      size={size}
      className={`apple-signin-btn apple-signin-btn--${isDark ? 'dark' : 'light'} ${className}`}
      onClick={onClick}
      disabled={disabled || loading}
      fill="solid"
    >
      <div className="apple-signin-btn__content">
        <div className="apple-signin-btn__icon">
          <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
            <path
              fill="currentColor"
              d="M13.0762 8.68115C13.0871 7.79785 13.3701 6.93506 13.8906 6.20215C14.411 5.46924 15.1445 4.89502 15.9961 4.54883C15.5234 3.84473 14.8789 3.28027 14.127 2.90723C13.3751 2.53418 12.5425 2.36602 11.7051 2.41992C10.6748 2.30371 9.65283 2.54004 8.78906 3.09082C8.31055 3.37012 7.96484 3.37012 7.43555 3.09082C6.57178 2.54004 5.54981 2.30371 4.51953 2.41992C3.4624 2.5332 2.48242 3.02832 1.74023 3.81836C1.00635 4.61621 0.558594 5.65234 0.470703 6.75C0.470703 8.64551 1.125 10.4883 2.29688 12.5508C2.88281 13.582 3.75 14.7627 4.96875 14.7891C5.59863 14.8037 6.03516 14.5898 6.5332 14.3496C7.11914 14.0625 7.77539 13.7402 8.78906 13.7402C9.78516 13.7402 10.4238 14.0625 11.0098 14.3496C11.5254 14.5986 11.9795 14.8213 12.6445 14.7891C13.9336 14.7627 14.7129 13.7285 15.2812 12.7148C15.7139 11.9268 16.0098 11.0742 16.1572 10.1953C15.1855 9.78516 14.3574 9.08008 13.7852 8.17969C13.2129 7.2793 12.9209 6.22559 12.9434 5.15625C12.9785 5.66016 13.0762 8.15527 13.0762 8.68115ZM11.6484 1.68164C11.6484 2.65137 11.2617 3.58008 10.5645 4.27734C9.86719 4.97461 8.9209 5.37598 7.92188 5.37598C7.82812 4.40625 8.21484 3.47754 8.91211 2.78027C9.61523 2.08301 10.5615 1.68164 11.5605 1.68164C11.6016 1.68164 11.6484 1.68164 11.6484 1.68164Z"
            />
          </svg>
        </div>
        <span className="apple-signin-btn__text">
          {loading ? 'Signing in...' : 'Sign in with Apple'}
        </span>
      </div>
    </IonButton>
  );
};

export default AppleSignInButton;
