import React, { useEffect, useRef } from 'react';
import { useNavigation } from '@/core/hooks/useNavigation';
import { subscribeToNavigationRequests } from '@/core/utils/navigation-requests';

/**
 * Mounted once, directly inside IonReactRouter. Fulfills navigation
 * requests emitted from outside the router tree (see
 * core/utils/navigation-requests.ts) by navigating through useNavigation.
 * Renders nothing.
 */
const NavigationBridge: React.FC = () => {
  const { navigate } = useNavigation();
  // The subscription is mount-once; the ref keeps it pointed at the
  // current navigate (which changes with location) without resubscribing.
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;

  useEffect(
    () => subscribeToNavigationRequests((path) => navigateRef.current(path)),
    [],
  );

  return null;
};

export default NavigationBridge;
