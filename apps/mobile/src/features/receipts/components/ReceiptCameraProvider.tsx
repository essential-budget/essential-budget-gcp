/**
 * Provider + hook to open the custom web receipt camera and await its result,
 * the way useFullscreenOverlay works. useReceiptCapture calls openCamera() on the
 * web; native builds never mount this and fall back to the system camera. The
 * hook returns null when no provider is present, so callers degrade gracefully.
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
  /** Open the camera; resolves to the captured still, or null if cancelled. */
  openCamera: () => Promise<CapturedStill | null>;
}

const ReceiptCameraContext = createContext<ReceiptCameraContextValue | null>(
  null,
);

export function ReceiptCameraProvider({ children }: { children: ReactNode }) {
  const [isOpen, setIsOpen] = useState(false);
  const resolverRef = useRef<((image: CapturedStill | null) => void) | null>(
    null,
  );

  const openCamera = useCallback(
    () =>
      new Promise<CapturedStill | null>((resolve) => {
        resolverRef.current = resolve;
        setIsOpen(true);
      }),
    [],
  );

  const handleResult = useCallback((image: CapturedStill | null) => {
    setIsOpen(false);
    const resolve = resolverRef.current;
    resolverRef.current = null;
    resolve?.(image);
  }, []);

  return (
    <ReceiptCameraContext.Provider value={{ openCamera }}>
      {children}
      <ReceiptCameraModal isOpen={isOpen} onResult={handleResult} />
    </ReceiptCameraContext.Provider>
  );
}

/** The camera controls, or null when no provider is mounted (native / tests). */
export function useReceiptCamera(): ReceiptCameraContextValue | null {
  return useContext(ReceiptCameraContext);
}
