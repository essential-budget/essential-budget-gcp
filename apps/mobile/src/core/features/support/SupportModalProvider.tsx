import React, { useCallback, useMemo, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { useBetaFeatureState } from '@/core/hooks/useBetaFeatureState';
import SupportTicketModal from './SupportTicketModal';
import {
  SUPPORT_BETA_FEATURE,
  SupportModalContext,
  type SupportModalApi,
  type SupportModalOpenOptions,
} from './SupportModalContext';

/**
 * The single mount point of the support modal (support modal A2, S1,
 * Amendment A1 #4).
 *
 * It sits inside `IonReactRouter` (the `ReceiptCameraProvider` position), so
 * `open()` can default the originating route to the route the user was on
 * when they asked for help, and the modal renders where every other modal
 * does. Every entry point calls `useSupportModal()?.open(...)`; nothing else
 * renders a `SupportTicketModal`.
 *
 * With the `support` flag off (or not yet known) the context value is `null`
 * and no modal is mounted, so an entry point that asks for the API gets
 * nothing and renders no affordance (R8).
 */
export function SupportModalProvider({ children }: { children: ReactNode }) {
  const gate = useBetaFeatureState(SUPPORT_BETA_FEATURE);
  const location = useLocation();
  const [isOpen, setIsOpen] = useState(false);
  // Kept across the close animation on purpose: clearing it with `isOpen`
  // would blank the form while the sheet is still on screen.
  const [preset, setPreset] = useState<SupportModalOpenOptions>({});

  const currentRoute = location.pathname;
  const open = useCallback(
    (options: SupportModalOpenOptions = {}) => {
      setPreset({
        category: options.category,
        route: options.route ?? currentRoute,
        onCreated: options.onCreated,
      });
      setIsOpen(true);
    },
    [currentRoute],
  );

  const close = useCallback(() => setIsOpen(false), []);

  const isOn = gate === 'on';
  const api = useMemo<SupportModalApi | null>(
    () => (isOn ? { open } : null),
    [isOn, open],
  );

  return (
    <SupportModalContext.Provider value={api}>
      {children}
      {isOn && (
        <SupportTicketModal isOpen={isOpen} preset={preset} onClose={close} />
      )}
    </SupportModalContext.Provider>
  );
}

export default SupportModalProvider;
