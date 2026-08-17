/**
 * Custom web receipt camera (browser/PWA path). Replaces the default
 * @ionic/pwa-elements camera, which grabs a soft, low-res canvas frame off the
 * live video and exposes no focus control. Here the sharp live preview frame is
 * captured (WYSIWYG) and the user can tap to focus where the device exposes it.
 * Taking the photo opens the Crop step (ReceiptCropOverlay) directly, with the
 * box auto-placed around the detected receipt plus a little margin
 * (receiptAutoCrop; a failed detection opens at the full frame, which uploads
 * the original bytes untouched if accepted as-is). Cropping runs before the
 * client downscale, so the resolution budget is spent on the receipt rather
 * than the table. From the cropper a "Check focus" step shows the photo in a
 * pinch-zoom viewer so the user can confirm the text is sharp before it
 * uploads. The crop + focus check live in `single` mode only. The manual Long
 * Receipt (several photos) flow opens this SAME single-mode camera once per
 * part (useReceiptCapture loops openCamera), so each part gets the same crop -
 * keep the overlapping edges inside the box, or the model may fail to stitch
 * the parts. Native builds capture through the system camera and do not reach
 * this crop yet - that is tracked in
 * docs/plans/2026-07-08-native-receipt-crop-slice-plan.md.
 *
 * `mode='sweep'` is the long-receipt prototype: instead of one still, the user
 * pans the phone down the receipt and the camera auto-captures overlapping
 * segments (gated on sharpness + overlap + framing) that feed the same model
 * merge as the manual multi-photo flow. Sweep auto-captures straight to
 * onSweepResult and never enters the crop/review phase, so sweep segments are
 * uploaded uncropped. Native builds keep the system camera.
 *
 * `mode='scan'` is the SCAN SESSION (barcode identity B.3, R9; photo-first
 * capture C.2, P8/P11). It captures products, one package per pass, in the
 * order the photo-first milestone fixed: photograph the FRONT of the package,
 * confirm what the server read off it, then scan the barcode, which is the
 * step that saves (D1). The steps, their controls and the decode tick live in
 * `ReceiptPackageCapture`, which this modal draws over its live preview; the
 * modal keeps what a camera keeps: the stream, the <video>, the frame canvas,
 * the still capture and the decoder chunk, and it hands the flow two functions
 * (`takeStill`, `decodeFrame`) rather than any of those.
 *
 * THE SESSION IS THE POINT. A shopper resolving a receipt has a bag of
 * packages, not one, so the stream is opened ONCE and held open across every
 * step and every package: nothing in this mode stops a track, re-requests
 * getUserMedia, or leaves the `preview` phase, and the <video> element is
 * never unmounted (the `review`/`crop` phases, which DO unmount it, are
 * unreachable from here; the flow's own review still and confirm panel are
 * layers OVER the preview, not phases). A mode that closed the camera after
 * each package would make the second item cost a fresh permission-checked
 * camera start, which is the failure R9 exists to prevent, and the e2e counts
 * `getUserMedia` calls to prove it (P11).
 *
 * THE DECODER RUNS ONLY IN THE BARCODE STEP (P8). The tick is the flow's
 * effect, gated on that step, so no frame is decoded while the person is
 * photographing the front or typing a name. This modal only decides WHICH
 * decoder (`selectBarcodeDecoder`, once per session, R8: no other mode ever
 * loads the WebAssembly chunk) and reads the frame the flow asks for.
 *
 * WHAT COMES BACK. `onScanResult` receives every `CapturedPackage` the flow
 * handed up: the verified barcode and, where the front was photographed, the
 * capture the write carries (the photograph as bytes, the held read's id, the
 * confirmed values, and NO provenance, which the server derives). Done and the
 * X both end the session with what was completed; a package is completed the
 * moment its barcode is read, so nothing a person photographed, confirmed and
 * scanned is thrown away by the one button they reach for to leave.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { IonButton, IonIcon, IonSpinner } from '@ionic/react';
import { closeOutline, cameraOutline } from 'ionicons/icons';
import ZoomableImage from '@/core/components/ZoomableImage';
import ReceiptCropOverlay from './ReceiptCropOverlay';
import {
  captureStill,
  blobToBase64,
  focusAt,
  enableContinuousFocus,
  type CapturedStill,
} from '../utils/cameraCapture';
import { preparePackagePhoto } from '../utils/encodeJpeg';
import {
  cropBlob,
  isFullCrop,
  FULL_CROP,
  type CropRect,
} from '../utils/cropImage';
import { initialCropRect } from '../utils/receiptAutoCrop';
import {
  analyzeReceiptFraming,
  type FramingStatus,
} from '../utils/receiptFraming';
import {
  estimateSharpness,
  isPeakSharp,
  verticalProfile,
  bestVerticalShift,
  sweepGate,
  type SweepAction,
} from '../utils/sweepScan';
import { MAX_LONG_RECEIPT_PARTS } from '../hooks/useReceiptCapture';
import { selectBarcodeDecoder } from '../utils/decoder/selectBarcodeDecoder';
import type {
  BarcodeDecoder,
  DecodedBarcode,
} from '../utils/decoder/barcodeDecoder';
import ReceiptPackageCapture, {
  type CapturedPackage,
  type ScanDecoderStatus,
  type ScanSessionOptions,
} from './ReceiptPackageCapture';
import './ReceiptCameraModal.scss';

export type ReceiptCameraMode = 'single' | 'sweep' | 'scan';
export type {
  CapturedPackage,
  ScanSessionOptions,
} from './ReceiptPackageCapture';

interface ReceiptCameraModalProps {
  isOpen: boolean;
  /**
   * 'single' = one still; 'sweep' = long-receipt pan capture; 'scan' = the
   * photo-first scan session (the stream is held open across every step and
   * every package).
   */
  mode?: ReceiptCameraMode;
  /** Single mode: resolves the still to use, or null if cancelled. */
  onResult: (image: CapturedStill | null) => void;
  /** Sweep mode: resolves the captured segments (empty = cancel). */
  onSweepResult?: (stills: CapturedStill[]) => void;
  /** Scan mode: what the session was opened for (the budget, and the one
   * barcode it expects when it is a Scan again). */
  scan?: ScanSessionOptions;
  /** Scan mode: the packages captured this session (empty = cancel). */
  onScanResult?: (packages: CapturedPackage[]) => void;
}

type Phase = 'starting' | 'preview' | 'review' | 'crop' | 'error';

/** Downscaled width of the per-frame analysis canvas (framing + sweep). */
const ANALYZE_WIDTH = 160;

/** A frame counts as sharp when its focus score is at least this fraction of the
 * recent peak - a self-calibrating "as sharp as it has been" gate that rejects
 * motion-blurred frames without an absolute, device-specific threshold. */
const SWEEP_SHARP_RATIO = 0.82;

/** Frames to observe before trusting a "sharp" verdict, so the very first
 * segment is never snapped before autofocus settles (~0.9s at the tick rate). */
const SWEEP_WARMUP_FRAMES = 4;

/** Live sweep guidance copy, keyed by the gate's action. */
const SWEEP_HINT: Record<SweepAction, string> = {
  align: 'Point at the top of the receipt and hold steady.',
  advance: 'Good. Now move down slowly.',
  slow: 'Slow down and hold steady.',
  'too-far': 'You moved too far. Back up a little.',
  snap: 'Captured.',
};

/**
 * Longest edge of the frame handed to the barcode decoder.
 *
 * Not ANALYZE_WIDTH: at 160px a UPC-A's 95 modules are sub-pixel and nothing
 * decodes. Not the native frame either, which is up to 4096px here, because
 * `getImageData` on one of those allocates ~50MB per tick and the decode has
 * to walk all of it. 1280 leaves a barcode filling a third of the frame about
 * four pixels per module, comfortably above the two a decoder needs.
 */
const SCAN_FRAME_MAX_WIDTH = 1280;

/** Static single-mode instruction. The live "move closer / move back" framing
 * nudge was removed: it drove users too close (clipping the receipt's top out of
 * frame) and the width guide it coloured was misleading, so single capture is now
 * unassisted - tap to focus, then shoot. Framing detection lives on only inside
 * the sweep gate. */
const SINGLE_HINT = 'Tap the receipt to focus, then press the button.';

const ReceiptCameraModal: React.FC<ReceiptCameraModalProps> = ({
  isOpen,
  mode = 'single',
  onResult,
  onSweepResult,
  scan,
  onScanResult,
}) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const reviewUrlRef = useRef<string | null>(null);
  const reviewBlobRef = useRef<Blob | null>(null);
  const analysisCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [phase, setPhase] = useState<Phase>('starting');
  const [reviewUrl, setReviewUrl] = useState<string | null>(null);
  const [reticle, setReticle] = useState<{ x: number; y: number } | null>(null);
  const [busy, setBusy] = useState(false);
  // The crop box shown after a capture. Set fresh at each shutter press from
  // the auto-detected receipt bounds (full frame when detection is not
  // confident), so a prior crop never leaks into the next capture.
  const [cropRect, setCropRect] = useState<CropRect>(FULL_CROP);

  // Sweep-mode state: the captured segments, the profile of the last snapped
  // frame (the reference the advance is measured from), a rolling sharpness peak
  // for the relative sharpness gate, and a guard so only one async snap runs.
  const sweepSegmentsRef = useRef<CapturedStill[]>([]);
  const sweepRefProfileRef = useRef<Float64Array | null>(null);
  const sweepSharpWindowRef = useRef<number[]>([]);
  const sweepSnappingRef = useRef(false);
  const [sweepCount, setSweepCount] = useState(0);
  const [sweepAction, setSweepAction] = useState<SweepAction>('align');

  // Scan-mode state: the decoder this session owns (the flow reads frames
  // through it, and only in its barcode step), and the packages the flow has
  // handed up. The packages live in a ref because the hand-off arrives from
  // the flow's async decode; `scanCount` is the render-visible projection.
  //
  // Whether the decoder is usable is modelled explicitly rather than as
  // "decoder or null": a chunk that failed to load is not the same state as
  // one still arriving, and only one of the two may leave the user looking at
  // a spinner.
  const scanDecoderRef = useRef<BarcodeDecoder | null>(null);
  const scanResultsRef = useRef<CapturedPackage[]>([]);
  const [scanCount, setScanCount] = useState(0);
  const [scanStatus, setScanStatus] = useState<ScanDecoderStatus>('loading');
  // Bumped by Try again, so a failed decoder load is recoverable without
  // closing and re-opening the camera (and re-asking for permission).
  const [scanAttempt, setScanAttempt] = useState(0);

  /**
   * Keep a package the flow completed. A package is complete the moment its
   * barcode is read (D1: the barcode is the step that saves), so it is kept
   * on the spot and both session enders hand it back.
   */
  const handlePackage = useCallback((pkg: CapturedPackage) => {
    scanResultsRef.current = [...scanResultsRef.current, pkg];
    setScanCount(scanResultsRef.current.length);
  }, []);

  const retryDecoder = useCallback(
    () => setScanAttempt((attempt) => attempt + 1),
    [],
  );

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
    // Reset sweep accumulation for a fresh session (harmless in single mode).
    sweepSegmentsRef.current = [];
    sweepRefProfileRef.current = null;
    sweepSharpWindowRef.current = [];
    sweepSnappingRef.current = false;
    setSweepCount(0);
    setSweepAction('align');
    // Reset scan accumulation for a fresh session (harmless in the other modes).
    scanResultsRef.current = [];
    setScanCount(0);
    setScanAttempt(0);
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

  // Re-bind the live stream whenever the preview is (re)shown. The <video>
  // element unmounts during the review phase, so returning to it on Retake
  // mounts a FRESH element with no srcObject - without this the viewer is blank
  // even though the stream is still live (and the shutter still captures off the
  // track, which is why a tap "takes the picture regardless"). The stream is
  // only requested once (in the effect above), so this just re-attaches it.
  useEffect(() => {
    if (phase !== 'preview') return;
    const v = videoRef.current;
    const stream = streamRef.current;
    if (!v || !stream || v.srcObject === stream) return;
    v.srcObject = stream;
    void v.play().catch(() => {
      // Autoplay may be blocked; the stream still renders.
    });
  }, [phase]);

  // Draw a downscaled copy of the FULL preview frame (what actually gets
  // captured) for a per-frame consumer. Two callers, one implementation and
  // one reused offscreen canvas: the sweep gate takes the default tiny frame
  // (framing + sharpness + advance), the scan session asks for a much wider
  // one because a barcode has to survive the downscale. Never upscales: a
  // stream narrower than the request is read at its own width.
  const readAnalysisFrame = useCallback(
    (maxWidth: number = ANALYZE_WIDTH): ImageData | null => {
      const v = videoRef.current;
      if (!v || !v.videoWidth || !v.videoHeight) return null;
      const canvas =
        analysisCanvasRef.current ??
        (analysisCanvasRef.current = document.createElement('canvas'));
      const w = Math.min(maxWidth, v.videoWidth);
      const h = Math.max(8, Math.round((v.videoHeight / v.videoWidth) * w));
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return null;
      try {
        ctx.drawImage(v, 0, 0, w, h);
        return ctx.getImageData(0, 0, w, h);
      } catch {
        // Transient draw/read failure (video not ready yet).
        return null;
      }
    },
    [],
  );

  // Sweep mode: auto-capture overlapping segments as the user pans down. Every
  // candidate frame must pass three gates - sharpness (reject motion blur),
  // advance (enough overlap that the model can merge and no lines are skipped),
  // and framing (fills the width) - before it is snapped. The snapped stills go
  // through the SAME model overlap-merge as the manual flow, so the parse stays
  // as reliable; only frame selection is automated.
  //
  // Guarded on `isOpen` as well as on the mode and the phase, and that is what
  // ends the tick: a closed camera renders null but does NOT unmount (the
  // provider holds one modal for the life of the app), and neither `phase` nor
  // `mode` is reset on the way out. A tick that only tested those would go on
  // firing for the life of the provider, reading a frame off a <video> that is
  // no longer on screen.
  useEffect(() => {
    if (!isOpen || mode !== 'sweep' || phase !== 'preview') return;
    const tick = () => {
      if (sweepSnappingRef.current) return;
      if (sweepSegmentsRef.current.length >= MAX_LONG_RECEIPT_PARTS) return;
      const frame = readAnalysisFrame();
      if (!frame) return;

      const framingStatus = analyzeReceiptFraming(frame).status;
      const sharpness = estimateSharpness(frame);
      const profile = verticalProfile(frame);

      // Relative sharpness: near the recent peak means not motion-blurred. The
      // warmup keeps the FIRST segment from snapping before autofocus settles.
      const sharpWindow = sweepSharpWindowRef.current;
      sharpWindow.push(sharpness);
      if (sharpWindow.length > 8) sharpWindow.shift();
      const sharp = isPeakSharp(sharpWindow, {
        warmupFrames: SWEEP_WARMUP_FRAMES,
        ratio: SWEEP_SHARP_RATIO,
      });

      const ref = sweepRefProfileRef.current;
      let advanceFraction = 0;
      let confidence = 1;
      if (ref) {
        const result = bestVerticalShift(
          ref,
          profile,
          Math.floor(frame.height * 0.65),
        );
        advanceFraction = result.shift / frame.height;
        confidence = result.confidence;
      }

      const action = sweepGate({
        isFirst: ref === null,
        sharp,
        framedWidth: framingStatus === 'good',
        advanceFraction,
        confidence,
      });
      setSweepAction(action);
      if (action !== 'snap') return;

      const v = videoRef.current;
      if (!v) return;
      sweepSnappingRef.current = true;
      void (async () => {
        try {
          const still = await blobToBase64(await captureStill(v));
          sweepSegmentsRef.current = [...sweepSegmentsRef.current, still];
          // Measure the next segment's advance from the frame we just kept.
          sweepRefProfileRef.current = profile;
          setSweepCount(sweepSegmentsRef.current.length);
        } catch {
          // Snap failed; the next tick retries.
        } finally {
          sweepSnappingRef.current = false;
        }
      })();
    };
    const id = window.setInterval(tick, 220);
    return () => window.clearInterval(id);
  }, [isOpen, mode, phase, readAnalysisFrame]);

  // Scan mode: pick this device's decoder, ONCE per session.
  //
  // Guarded on `mode` so no other flow pays for it: on a device with no native
  // Barcode Detection API this is what fetches the 1MB WebAssembly chunk, and
  // R8 says a user who never scans never downloads it. A failed load is a
  // state of its own rather than a silent no-op, because the alternative is a
  // camera that looks alive and never reads anything.
  useEffect(() => {
    if (!isOpen || mode !== 'scan') return;
    let cancelled = false;
    setScanStatus('loading');
    void (async () => {
      try {
        const decoder = await selectBarcodeDecoder();
        if (cancelled) return;
        scanDecoderRef.current = decoder;
        setScanStatus('ready');
      } catch {
        if (!cancelled) setScanStatus('error');
      }
    })();
    return () => {
      cancelled = true;
      scanDecoderRef.current = null;
    };
  }, [isOpen, mode, scanAttempt]);

  /**
   * Decode the current preview frame for the flow's barcode step. Reads the
   * frame at up to SCAN_FRAME_MAX_WIDTH into the shared analysis canvas and
   * hands it to this session's decoder; null when there is no frame or no
   * decoder yet. THIS NEVER TOUCHES THE STREAM (R9): starting, stopping and
   * re-binding the camera belong to the effects above, and a scan session
   * leaves both alone.
   */
  const decodePreviewFrame = useCallback(async (): Promise<
    DecodedBarcode[] | null
  > => {
    const decoder = scanDecoderRef.current;
    if (!decoder) return null;
    const frame = readAnalysisFrame(SCAN_FRAME_MAX_WIDTH);
    if (!frame) return null;
    return decoder.decode(frame);
  }, [readAnalysisFrame]);

  /**
   * The front-of-package still (P8 step 1). ONE still off the live preview,
   * downscaled before it leaves the camera. It touches neither the stream nor
   * the phase, which is what keeps it inside the session: the single-capture
   * shutter moves to `crop`, and that phase unmounts the <video>; a scan
   * session's camera opens once and stays open.
   *
   * DOWNSCALED BEFORE IT LEAVES THE CAMERA. The capture is the whole preview
   * frame off a stream asked for at 4096px, encoded at quality 0.95, so on a
   * phone with a good camera it is several megabytes, and the photograph
   * travels twice (the read, then the write, whose route caps it at
   * 1_900_000 base64 characters). Sent raw, an oversized picture does not
   * merely fail to upload: it 400s the write, and the barcode is not attached
   * either.
   */
  const takePackageStill = useCallback(async (): Promise<CapturedStill> => {
    const v = videoRef.current;
    if (!v) throw new Error('The preview is not on screen');
    return preparePackagePhoto(await blobToBase64(await captureStill(v)));
  }, []);

  const handleCapture = useCallback(async () => {
    const v = videoRef.current;
    if (!v || !streamRef.current) return;
    setBusy(true);
    try {
      // Sample the small analysis frame at the shutter moment, off the same
      // video element the still is captured from, so the auto-crop analyzes
      // what was actually photographed.
      const analysisFrame = readAnalysisFrame();
      const blob = await captureStill(v);
      const url = URL.createObjectURL(blob);
      reviewUrlRef.current = url;
      reviewBlobRef.current = blob;
      setReviewUrl(url);
      // Straight into the cropper, corners pre-placed around the detected
      // receipt (full frame when detection is not confident).
      setCropRect(initialCropRect(analysisFrame));
      setPhase('crop');
    } catch {
      // Capture failed; stay in preview so the user can retry.
    } finally {
      setBusy(false);
    }
  }, [readAnalysisFrame]);

  const handleUse = useCallback(
    async (rect: CropRect) => {
      const blob = reviewBlobRef.current;
      if (!blob) return;
      setBusy(true);
      try {
        // A full-frame (untouched) crop uploads the original bytes unchanged. A
        // real crop trims to the box; if cropping fails, fall back to the full
        // image - the backend re-encodes every upload regardless.
        const finalBlob = isFullCrop(rect)
          ? blob
          : await cropBlob(blob, rect).catch(() => blob);
        const still = await blobToBase64(finalBlob);
        stopStream();
        clearReview();
        onResult(still);
      } finally {
        setBusy(false);
      }
    },
    [onResult, stopStream, clearReview],
  );

  // The optional pinch-zoom focus check, reached from the cropper (and back).
  // The crop box is kept as-is across the round trip.
  const handleCheckFocus = useCallback(() => setPhase('review'), []);

  const handleBackToCrop = useCallback(() => setPhase('crop'), []);

  const handleRetake = useCallback(() => {
    clearReview();
    setPhase('preview');
  }, [clearReview]);

  // Sweep: hand back the captured segments (empty reads as a cancel upstream).
  const finishSweep = useCallback(() => {
    stopStream();
    onSweepResult?.(sweepSegmentsRef.current);
  }, [stopStream, onSweepResult]);

  // Scan: hand back every package captured this session. THIS is where the
  // stream stops, once, at the end - not between packages.
  const finishScan = useCallback(() => {
    stopStream();
    onScanResult?.(scanResultsRef.current);
  }, [stopStream, onScanResult]);

  // The X. Single and sweep cancel outright. A scan session hands back what
  // was COMPLETED: a package is a photograph, a confirmation and a barcode
  // read, and throwing those away on the one button a person reaches for to
  // leave is a trap; a package in progress is dropped, and a session with
  // nothing completed cancels exactly as before.
  const handleClose = useCallback(() => {
    stopStream();
    clearReview();
    if (mode === 'sweep') onSweepResult?.([]);
    else if (mode === 'scan') onScanResult?.(scanResultsRef.current);
    else onResult(null);
  }, [mode, onResult, onSweepResult, onScanResult, stopStream, clearReview]);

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

  // Colour the sweep width guide: green while advancing, neutral while aligning,
  // amber when moving too fast / too far. Sweep mode only - single capture has no
  // guide overlay.
  const guideStatus: FramingStatus =
    sweepAction === 'advance' || sweepAction === 'snap'
      ? 'good'
      : sweepAction === 'align'
        ? 'unknown'
        : 'closer';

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
      ) : phase === 'crop' && reviewUrl ? (
        <div className="receipt-camera__review" data-testid="camera-crop">
          <ReceiptCropOverlay
            src={reviewUrl}
            alt="Crop the receipt"
            rect={cropRect}
            onRectChange={setCropRect}
            testId="camera-crop-overlay"
          />
          <div className="receipt-camera__hint">
            Drag the corners to trim out the background. Keep the whole receipt
            inside the box.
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
              fill="outline"
              disabled={busy}
              onClick={handleCheckFocus}
              data-testid="camera-focus-btn"
            >
              Check focus
            </IonButton>
            <IonButton
              disabled={busy}
              onClick={() => void handleUse(cropRect)}
              data-testid="camera-crop-use"
            >
              Use photo
            </IonButton>
          </div>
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
              onClick={handleBackToCrop}
              data-testid="camera-review-back"
            >
              Back
            </IonButton>
            <IonButton
              disabled={busy}
              onClick={() => void handleUse(cropRect)}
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
          {mode === 'sweep' && phase === 'preview' && (
            <div
              className={`receipt-camera__guide receipt-camera__guide--${guideStatus}`}
              data-testid="camera-guide"
              aria-hidden="true"
            />
          )}
          {reticle && (
            <div
              className="receipt-camera__reticle"
              style={{ left: reticle.x, top: reticle.y }}
            />
          )}
          {mode === 'scan' ? (
            /* The photo-first flow, drawn OVER the running preview: the
               <video> above stays mounted through every one of its steps
               (P11), and the decode tick is its effect, gated on its barcode
               step (P8). A scan session is always opened with its options;
               without them there is nothing to capture for, so nothing is
               drawn rather than a shutter that would leave the session. */
            scan && (
              <ReceiptPackageCapture
                budgetId={scan.budgetId}
                expectedGtin={scan.expectedGtin}
                ready={phase === 'preview'}
                decoderStatus={scanStatus}
                onRetryDecoder={retryDecoder}
                takeStill={takePackageStill}
                decodeFrame={decodePreviewFrame}
                packageCount={scanCount}
                onPackage={handlePackage}
                onDone={finishScan}
              />
            )
          ) : mode === 'sweep' ? (
            <>
              <div
                className="receipt-camera__sweep-count"
                data-testid="camera-sweep-count"
              >
                {sweepCount === 0
                  ? `Long receipt sweep (up to ${MAX_LONG_RECEIPT_PARTS} parts)`
                  : `Captured ${sweepCount} of ${MAX_LONG_RECEIPT_PARTS}`}
              </div>
              <div className="receipt-camera__hint" data-testid="camera-hint">
                {phase !== 'preview'
                  ? SWEEP_HINT.align
                  : sweepCount >= MAX_LONG_RECEIPT_PARTS
                    ? 'Got all parts. Tap Done.'
                    : SWEEP_HINT[sweepAction]}
              </div>
              <button
                className="receipt-camera__sweep-done"
                disabled={phase !== 'preview'}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={finishSweep}
                data-testid="camera-sweep-done"
              >
                {sweepCount > 0 ? 'Done' : 'Cancel'}
              </button>
            </>
          ) : (
            <>
              <div className="receipt-camera__hint" data-testid="camera-hint">
                {SINGLE_HINT}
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
            </>
          )}
        </div>
      )}
    </div>
  );
};

export default ReceiptCameraModal;
