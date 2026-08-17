/**
 * Provider + hook to open the custom web receipt camera and await its result,
 * the way useFullscreenOverlay works. useReceiptCapture calls openCamera() (a
 * single still), openSweep() (a long-receipt sweep, several overlapping
 * stills) or openScanSession() (the photo-first scan session) on the web;
 * native builds never mount this and fall back to the system camera. The hook
 * returns null when no provider is present, so callers degrade gracefully.
 *
 * All three resolve ONCE, when the camera closes. That is what makes the scan
 * session a session rather than three cameras: openScanSession resolves the
 * whole list of packages captured while the stream stayed open (barcode
 * identity B.3, R9; photo-first capture P11), not one per package.
 *
 * A scan session carries its OPTIONS in and one list out (photo-first capture
 * C.2): the budget the reads are held under and the records are written in,
 * and, for a Scan again, the one barcode the session expects (P14). Both are
 * pass-through - the provider neither reads a package nor decides anything
 * about it, because what a trade item IS belongs to the product records and
 * not to a camera.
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
  type CapturedPackage,
  type ReceiptCameraMode,
  type ScanSessionOptions,
} from './ReceiptCameraModal';
import type { CapturedStill } from '../utils/cameraCapture';

interface ReceiptCameraContextValue {
  /** Open the camera for one still; resolves to it, or null if cancelled. */
  openCamera: () => Promise<CapturedStill | null>;
  /** Long-receipt sweep: resolves the captured segments, or null if cancelled. */
  openSweep: () => Promise<CapturedStill[] | null>;
  /**
   * The photo-first scan session: the camera opens once and stays open until
   * the user is done, then resolves every package captured in it (null when
   * none was, which is the cancel the caller acts on).
   */
  openScanSession: (
    options: ScanSessionOptions,
  ) => Promise<CapturedPackage[] | null>;
}

const ReceiptCameraContext = createContext<ReceiptCameraContextValue | null>(
  null,
);

export function ReceiptCameraProvider({ children }: { children: ReactNode }) {
  const [isOpen, setIsOpen] = useState(false);
  const [mode, setMode] = useState<ReceiptCameraMode>('single');
  // The scan session's options, held for the length of the session so the
  // modal reads ONE identity: a re-render that handed it a fresh object would
  // otherwise churn the prop mid-scan.
  const [scanOptions, setScanOptions] = useState<ScanSessionOptions | null>(
    null,
  );
  // Separate resolvers keep the single path's contract (one still) intact while
  // sweep resolves an array of stills and a scan session an array of packages;
  // only one is ever armed at a time.
  const singleResolverRef = useRef<
    ((image: CapturedStill | null) => void) | null
  >(null);
  const sweepResolverRef = useRef<
    ((stills: CapturedStill[] | null) => void) | null
  >(null);
  const scanResolverRef = useRef<
    ((packages: CapturedPackage[] | null) => void) | null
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

  const openScanSession = useCallback(
    (options: ScanSessionOptions) =>
      new Promise<CapturedPackage[] | null>((resolve) => {
        scanResolverRef.current = resolve;
        setScanOptions(options);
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

  const handleScanResult = useCallback((packages: CapturedPackage[]) => {
    setIsOpen(false);
    const resolve = scanResolverRef.current;
    scanResolverRef.current = null;
    setScanOptions(null);
    // Nothing captured reads as a cancel, the same way an empty sweep does.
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
        scan={scanOptions ?? undefined}
        onScanResult={handleScanResult}
      />
    </ReceiptCameraContext.Provider>
  );
}

/** The camera controls, or null when no provider is mounted (native / tests). */
export function useReceiptCamera(): ReceiptCameraContextValue | null {
  return useContext(ReceiptCameraContext);
}
