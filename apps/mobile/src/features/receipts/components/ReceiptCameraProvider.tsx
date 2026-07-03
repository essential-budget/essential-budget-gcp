/**
 * Provider + hook to open the custom web receipt camera and await its result,
 * the way useFullscreenOverlay works. useReceiptCapture calls openCamera() (a
 * single still) or openSweep() (a long-receipt sweep, several overlapping
 * stills) on the web; native builds never mount this and fall back to the system
 * camera. The hook returns null when no provider is present, so callers degrade
 * gracefully.
 */

import React, {
  createContext,
  useCallback,
  useContext,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import ReceiptCameraModal from './ReceiptCameraModal';
import type { CapturedStill } from '../utils/cameraCapture';

interface ReceiptCameraContextValue {
  /** Open the camera for one still; resolves to it, or null if cancelled. */
  openCamera: () => Promise<CapturedStill | null>;
  /** Long-receipt sweep: resolves the captured segments, or null if cancelled. */
  openSweep: () => Promise<CapturedStill[] | null>;
}

const ReceiptCameraContext = createContext<ReceiptCameraContextValue | null>(
  null,
);

export function ReceiptCameraProvider({ children }: { children: ReactNode }) {
  const [isOpen, setIsOpen] = useState(false);
  const [mode, setMode] = useState<'single' | 'sweep'>('single');
  // Separate resolvers keep the single path's contract (one still) intact while
  // sweep resolves an array; only one is ever armed at a time.
  const singleResolverRef = useRef<
    ((image: CapturedStill | null) => void) | null
  >(null);
  const sweepResolverRef = useRef<
    ((stills: CapturedStill[] | null) => void) | null
  >(null);

  const openCamera = useCallback(
    () =>
      new Promise<CapturedStill | null>((resolve) => {
        singleResolverRef.current = resolve;
        setMode('single');
        setIsOpen(true);
      }),
    [],
  );

  const openSweep = useCallback(
    () =>
      new Promise<CapturedStill[] | null>((resolve) => {
        sweepResolverRef.current = resolve;
        setMode('sweep');
        setIsOpen(true);
      }),
    [],
  );

  const handleResult = useCallback((image: CapturedStill | null) => {
    setIsOpen(false);
    const resolve = singleResolverRef.current;
    singleResolverRef.current = null;
    resolve?.(image);
  }, []);

  const handleSweepResult = useCallback((stills: CapturedStill[]) => {
    setIsOpen(false);
    const resolve = sweepResolverRef.current;
    sweepResolverRef.current = null;
    // No segments captured reads as a cancel.
    resolve?.(stills.length > 0 ? stills : null);
  }, []);

  return (
    <ReceiptCameraContext.Provider value={{ openCamera, openSweep }}>
      {children}
      <ReceiptCameraModal
        isOpen={isOpen}
        mode={mode}
        onResult={handleResult}
        onSweepResult={handleSweepResult}
      />
    </ReceiptCameraContext.Provider>
  );
}

/** The camera controls, or null when no provider is mounted (native / tests). */
export function useReceiptCamera(): ReceiptCameraContextValue | null {
  return useContext(ReceiptCameraContext);
}
