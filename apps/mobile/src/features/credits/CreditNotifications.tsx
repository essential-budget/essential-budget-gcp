/**
 * CreditNotifications - Shows toast notifications for credit warnings
 *
 * Displays warnings for:
 * - Low balance (when credits <= LOW_BALANCE_WARNING threshold)
 * - Expiring soon (when credits expire within EXPIRING_SOON_DAYS)
 *
 * Place this component once in your app (inside CreditBalanceProvider)
 */

import { useEffect, useRef } from 'react';
import { useIonToast } from '@ionic/react';
import { useLocation, useHistory } from 'react-router-dom';
import { useCreditBalance } from './CreditBalanceContext';
import { ROUTES } from '@/core/features/app/Routes';

export function CreditNotifications() {
  const { balance, isLowBalance, isExpiringSoon, daysUntilExpiration } = useCreditBalance();
  const [presentToast] = useIonToast();
  const location = useLocation();
  const history = useHistory();

  // Track if we've shown notifications this session
  const hasShownLowBalance = useRef(false);
  const hasShownExpiring = useRef(false);

  // Reset flags when navigating to credits page (user has seen it)
  useEffect(() => {
    if (location.pathname === ROUTES.SUBSCRIPTION_CREDITS) {
      hasShownLowBalance.current = true;
      hasShownExpiring.current = true;
    }
  }, [location.pathname]);

  // Show low balance warning (once per session)
  useEffect(() => {
    if (isLowBalance && !hasShownLowBalance.current && balance && balance.total > 0) {
      hasShownLowBalance.current = true;

      presentToast({
        message: `You have ${balance.total} icon credits remaining`,
        duration: 5000,
        position: 'top',
        color: 'warning',
        buttons: [
          {
            text: 'Buy More',
            handler: () => {
              history.push(ROUTES.SUBSCRIPTION_CREDITS);
            },
          },
        ],
      });
    }
  }, [isLowBalance, balance, presentToast, history]);

  // Show expiring soon warning (once per session)
  useEffect(() => {
    if (isExpiringSoon && !hasShownExpiring.current && daysUntilExpiration !== null) {
      hasShownExpiring.current = true;

      presentToast({
        message: `Some credits expire in ${daysUntilExpiration} days`,
        duration: 5000,
        position: 'top',
        color: 'warning',
        buttons: [
          {
            text: 'View',
            handler: () => {
              history.push(ROUTES.SUBSCRIPTION_CREDITS);
            },
          },
        ],
      });
    }
  }, [isExpiringSoon, daysUntilExpiration, presentToast, history]);

  // This component doesn't render anything visible
  return null;
}
