/**
 * CreditNotifications - Shows toast notifications for credit warnings
 *
 * Displays warnings for:
 * - Expiring soon (when credits expire within EXPIRING_SOON_DAYS)
 *
 * Note: Low balance warnings are shown inline in the IconEditDialog modal
 *
 * Place this component once in your app (inside CreditBalanceProvider)
 */

import { useEffect, useRef } from 'react';
import { useIonToast } from '@ionic/react';
import { useLocation, useHistory } from 'react-router-dom';
import { useCreditBalance } from './CreditBalanceContext';
import { ROUTES } from '@/core/features/app/Routes';

export function CreditNotifications() {
  const { isExpiringSoon, daysUntilExpiration } = useCreditBalance();
  const [presentToast] = useIonToast();
  const location = useLocation();
  const history = useHistory();

  // Track if we've shown notifications this session
  const hasShownExpiring = useRef(false);

  // Reset flags when navigating to credits page (user has seen it)
  useEffect(() => {
    if (location.pathname === ROUTES.USER_BILLING) {
      hasShownExpiring.current = true;
    }
  }, [location.pathname]);

  // Show expiring soon warning (once per session)
  useEffect(() => {
    if (
      isExpiringSoon &&
      !hasShownExpiring.current &&
      daysUntilExpiration !== null
    ) {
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
              history.push(ROUTES.USER_BILLING);
            },
          },
        ],
      });
    }
  }, [isExpiringSoon, daysUntilExpiration, presentToast, history]);

  // This component doesn't render anything visible
  return null;
}
