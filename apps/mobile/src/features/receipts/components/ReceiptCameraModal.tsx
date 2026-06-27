/**
 * Custom web receipt camera (browser/PWA path). Replaces the default
 * @ionic/pwa-elements camera, which grabs a soft, low-res canvas frame off the
 * live video and exposes no focus control. Here a full-resolution still is taken
 * with ImageCapture.takePhoto() (real photo pipeline -> sharp), the user can tap
 * to focus where the device exposes it, and a capture-review step shows the photo
 * in a pinch-zoom viewer so they can confirm the text is in focus before it
 * uploads. Native builds keep the system camera (see useReceiptCapture).
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { IonButton, IonIcon, IonSpinner } from '@ionic/react';
import { closeOutline, cameraOutline } from 'ionicons/icons';
import ZoomableImage from '@/core/components/ZoomableImage';
import {
  captureStill,
  blobToBase64,
  focusAt,
  enableContinuousFocus,
  type CapturedStill,
} from '../utils/cameraCapture';
import './ReceiptCameraModal.scss';

interface ReceiptCameraModalProps {
  isOpen: boolean;
  /** Resolves the capture: the still to use, or null if cancelled. */
  onResult: (image: CapturedStill | null) => void;
}

type Phase = 'starting' | 'preview' | 'review' | 'error';

const ReceiptCameraModal: React.FC<ReceiptCameraModalProps> = ({
  isOpen,
  onResult,
}) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const reviewUrlRef = useRef<string | null>(null);
  const reviewBlobRef = useRef<Blob | null>(null);
  const [phase, setPhase] = useState<Phase>('starting');
  const [reviewUrl, setReviewUrl] = useState<string | null>(null);
  const [reticle, setReticle] = useState<{ x: number; y: number } | null>(null);
  const [busy, setBusy] = useState(false);

  const stopStream = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  }, []);

  const clearReview = useCallback(() => {
    if (reviewUrlRef.current) URL.revokeObjectURL(reviewUrlRef.current);
    reviewUrlRef.current = null;
    reviewBlobRef.current = null;
    setReviewUrl(null);
  }, []);

  // Start the stream when opened; tear it down on close/unmount.
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    setPhase('starting');
    void (async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 4096 },
            height: { ideal: 4096 },
          },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        const v = videoRef.current;
        if (v) {
          v.srcObject = stream;
          try {
            await v.play();
          } catch {
            // Autoplay may be blocked; the live stream still renders.
          }
        }
        const track = stream.getVideoTracks()[0];
        if (track) void enableContinuousFocus(track);
        setPhase('preview');
      } catch {
        if (!cancelled) setPhase('error');
      }
    })();
    return () => {
      cancelled = true;
      stopStream();
      clearReview();
    };
  }, [isOpen, stopStream, clearReview]);

  const handleCapture = useCallback(async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    const v = videoRef.current;
    if (!track || !v) return;
    setBusy(true);
    try {
      const blob = await captureStill(track, v);
      const url = URL.createObjectURL(blob);
      reviewUrlRef.current = url;
      reviewBlobRef.current = blob;
      setReviewUrl(url);
      setPhase('review');
    } catch {
      // Capture failed; stay in preview so the user can retry.
    } finally {
      setBusy(false);
    }
  }, []);

  const handleUse = useCallback(async () => {
    const blob = reviewBlobRef.current;
    if (!blob) return;
    setBusy(true);
    try {
      const still = await blobToBase64(blob);
      stopStream();
      clearReview();
      onResult(still);
    } finally {
      setBusy(false);
    }
  }, [onResult, stopStream, clearReview]);

  const handleRetake = useCallback(() => {
    clearReview();
    setPhase('preview');
  }, [clearReview]);

  const handleClose = useCallback(() => {
    stopStream();
    clearReview();
    onResult(null);
  }, [onResult, stopStream, clearReview]);

  const handleTapFocus = useCallback((e: React.PointerEvent) => {
    const track = streamRef.current?.getVideoTracks()[0];
    const v = videoRef.current;
    if (!track || !v) return;
    const rect = v.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / rect.width;
    const ny = (e.clientY - rect.top) / rect.height;
    setReticle({ x: e.clientX - rect.left, y: e.clientY - rect.top });
    window.setTimeout(() => setReticle(null), 900);
    void focusAt(
      track,
      Math.min(1, Math.max(0, nx)),
      Math.min(1, Math.max(0, ny)),
    );
  }, []);

  if (!isOpen) return null;

  return (
    <div className="receipt-camera" data-testid="receipt-camera">
      <button
        className="receipt-camera__close"
        onClick={handleClose}
        aria-label="Close camera"
        data-testid="camera-close"
      >
        <IonIcon icon={closeOutline} />
      </button>

      {phase === 'error' ? (
        <div className="receipt-camera__error" data-testid="camera-error">
          <p>
            We could not open the camera. Check that this site is allowed to use
            the camera, then try again.
          </p>
          <IonButton fill="outline" onClick={handleClose}>
            Close
          </IonButton>
        </div>
      ) : phase === 'review' && reviewUrl ? (
        <div className="receipt-camera__review" data-testid="camera-review">
          <ZoomableImage
            src={reviewUrl}
            alt="Captured receipt"
            testId="camera-review-image"
          />
          <div className="receipt-camera__hint">
            Pinch to zoom in and check the text is sharp.
          </div>
          <div className="receipt-camera__actions">
            <IonButton
              fill="outline"
              disabled={busy}
              onClick={handleRetake}
              data-testid="camera-retake"
            >
              Retake
            </IonButton>
            <IonButton
              disabled={busy}
              onClick={() => void handleUse()}
              data-testid="camera-use"
            >
              Use photo
            </IonButton>
          </div>
        </div>
      ) : (
        <div
          className="receipt-camera__preview"
          onPointerDown={handleTapFocus}
          data-testid="camera-preview"
        >
          <video
            ref={videoRef}
            className="receipt-camera__video"
            playsInline
            muted
            autoPlay
          />
          {phase === 'starting' && (
            <div className="receipt-camera__starting">
              <IonSpinner />
            </div>
          )}
          {reticle && (
            <div
              className="receipt-camera__reticle"
              style={{ left: reticle.x, top: reticle.y }}
            />
          )}
          <div className="receipt-camera__hint">
            Tap the receipt to focus, then press the button.
          </div>
          <button
            className="receipt-camera__shutter"
            disabled={phase !== 'preview' || busy}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => void handleCapture()}
            aria-label="Take photo"
            data-testid="camera-shutter"
          >
            <IonIcon icon={cameraOutline} />
          </button>
        </div>
      )}
    </div>
  );
};

export default ReceiptCameraModal;
