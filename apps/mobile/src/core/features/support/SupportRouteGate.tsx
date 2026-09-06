import React, { type ReactNode } from 'react';
import { Redirect } from 'react-router-dom';
import { useBetaFeatureState } from '@/core/hooks/useBetaFeatureState';
import DelayedSpinner from '@/core/components/DelayedSpinner';
import { ROUTES } from '@/core/features/app/Routes';
import { SUPPORT_BETA_FEATURE } from './SupportModalContext';

/**
 * The flag guard on `/user/support` and `/user/support/:ticketId` (support
 * modal A2, R12 / S2).
 *
 * Three states, not two: the flag is not merely absent before `user$` has
 * hydrated, it is UNKNOWN, and redirecting then would bounce every signed-in
 * user off the page they just opened (a notification tap lands here). So the
 * gate waits while `unknown`, redirects home only on a hydrated `off`, and
 * renders the page on `on`.
 */
const SupportRouteGate: React.FC<{ children: ReactNode }> = ({ children }) => {
  const state = useBetaFeatureState(SUPPORT_BETA_FEATURE);
  if (state === 'unknown') return <DelayedSpinner delay={0} />;
  if (state === 'off') return <Redirect to={ROUTES.HOME} />;
  return <>{children}</>;
};

export default SupportRouteGate;
