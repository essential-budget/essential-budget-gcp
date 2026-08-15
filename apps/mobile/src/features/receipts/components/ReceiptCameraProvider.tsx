/**
 * Provider + hook to open the custom web receipt camera and await its result,
 * the way useFullscreenOverlay works. useReceiptCapture calls openCamera() (a
 * single still), openSweep() (a long-receipt sweep, several overlapping
 * stills) or openScanSession() (the barcode scan session) on the web; native
 * builds never mount this and fall back to the system camera. The hook returns
 * null when no provider is present, so callers degrade gracefully.
 *
 * All three resolve ONCE, when the camera closes. That is what makes the scan
 * session a session rather than three cameras: openScanSession resolves the
 * whole list of packages read while the stream stayed open (barcode identity
 * B.3, R9), not one per scan.
 *
 * A scan session carries ONE question in and one list out (C.5, R11): the
 * caller's `needsFrontPhoto` decides whether a package the session just read is
 * new enough to ask a photograph of, and each entry comes back with the
 * photograph where one was taken. Both are pass-through - the provider neither
 * asks the question nor reads the answer, because what a trade item already IS
 * belongs to the product records and not to a camera.
 */

import React, {
  createContext,
  useCallback,
  useContext,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import ReceiptCameraModal, {
  type ReceiptCameraMode,
  type ScannedPackage,
} from './ReceiptCameraModal';
import type { CapturedStill } from '../utils/cameraCapture';

interface ReceiptCameraContextValue {
  /** Open the camera for one still; resolves to it, or null if cancelled. */
  openCamera: () => Promise<CapturedStill | null>;
  /** Long-receipt sweep: resolves the captured segments, or null if cancelled. */
  openSweep: () => Promise<CapturedStill[] | null>;
  /**
   * Barcode scan session: the camera opens once and stays open until the user
   * is done, then resolves every package read in it (null when none was, which
   * is the cancel the caller acts on).
   *
   * `needsFrontPhoto` is asked once per fresh barcode, before the session shows
   * anything, and is the only thing that can make it ask for a second capture
   * (R11). Omitted, the session never asks.
   */
  openScanSession: (
    needsFrontPhoto?: (gtin: string) => Promise<boolean>,
  ) => Promise<ScannedPackage[] | null>;
}

const ReceiptCameraContext = createContext<ReceiptCameraContextValue | null>(
  null,
);

export function ReceiptCameraProvider({ children }: { children: ReactNode }) {
  const [isOpen, setIsOpen] = useState(false);
  const [mode, setMode] = useState<ReceiptCameraMode>('single');
  // Separate resolvers keep the single path's contract (one still) intact while
  // sweep resolves an array of stills and a scan session an array of barcodes;
  // only one is ever armed at a time.
  const singleResolverRef = useRef<
    ((image: CapturedStill | null) => void) | null
  >(null);
  const sweepResolverRef = useRef<
    ((stills: CapturedStill[] | null) => void) | null
  >(null);
  const scanResolverRef = useRef<
    ((packages: ScannedPackage[] | null) => void) | null
  >(null);
  // Held rather than passed straight through so the modal reads ONE identity
  // for the length of a session: a re-render that handed it a new function
  // would otherwise churn the prop mid-scan.
  const needsFrontPhotoRef = useRef<
    ((gtin: string) => Promise<boolean>) | undefined
  >(undefined);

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

  const openScanSession = useCallback(
    (needsFrontPhoto?: (gtin: string) => Promise<boolean>) =>
      new Promise<ScannedPackage[] | null>((resolve) => {
        scanResolverRef.current = resolve;
        needsFrontPhotoRef.current = needsFrontPhoto;
        setMode('scan');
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

  const handleScanResult = useCallback((packages: ScannedPackage[]) => {
    setIsOpen(false);
    const resolve = scanResolverRef.current;
    scanResolverRef.current = null;
    needsFrontPhotoRef.current = undefined;
    // Nothing read reads as a cancel, the same way an empty sweep does.
    resolve?.(packages.length > 0 ? packages : null);
  }, []);

  return (
    <ReceiptCameraContext.Provider
      value={{ openCamera, openSweep, openScanSession }}
    >
      {children}
      <ReceiptCameraModal
        isOpen={isOpen}
        mode={mode}
        onResult={handleResult}
        onSweepResult={handleSweepResult}
        onScanResult={handleScanResult}
        needsFrontPhoto={needsFrontPhotoRef.current}
      />
    </ReceiptCameraContext.Provider>
  );
}

/** The camera controls, or null when no provider is mounted (native / tests). */
export function useReceiptCamera(): ReceiptCameraContextValue | null {
  return useContext(ReceiptCameraContext);
}
