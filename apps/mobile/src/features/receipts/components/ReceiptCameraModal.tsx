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
 * `mode='scan'` is the barcode SCAN SESSION (barcode identity B.3, R9). It is
 * the one mode that captures no photograph at all: it reads package barcodes
 * off the live preview through the decoder seam
 * (`utils/decoder/selectBarcodeDecoder`) and hands back the verified GTINs.
 *
 * THE SESSION IS THE POINT. A shopper resolving a receipt has a bag of
 * packages, not one, so the stream is opened ONCE and held open across every
 * scan: nothing in this mode stops a track, re-requests getUserMedia, or
 * leaves the `preview` phase, and the <video> element is never unmounted (the
 * `review`/`crop` phases, which DO unmount it, are unreachable from here). A
 * mode that closed the camera after each read would make the second item cost
 * a fresh permission-checked camera start, which is the failure R9 exists to
 * prevent.
 *
 * Decoding is a plain interval, the same shape as the sweep tick above, with
 * one in-flight decode at a time (`scanDecodingRef`) so a slow frame cannot
 * queue up behind itself, and a session-scoped set of GTINs already reported
 * so one package held in front of the lens is one scan rather than one per
 * frame.
 *
 * NEW VERSUS KNOWN (C.5, R11). A package whose front has never been
 * photographed for this scanner is asked for one, inside the SAME open session:
 * the user turns the package around and presses the shutter, and the still
 * rides out with that barcode. A package already visible to them - their own
 * record's photograph, or one anybody in their shared budget took - is decode
 * only: no flip, no second capture, nothing on screen. The modal never decides
 * which it is; it asks `needsFrontPhoto`, because the answer lives in the
 * product records and the camera has no business knowing about those.
 *
 * The ask holds `scanDecodingRef`, which is what pauses decoding while a
 * package is turned around: the frames arriving during the flip are of the
 * wrong side of the box, and one lens pointed at two things at once is how a
 * photograph ends up filed against the wrong barcode.
 *
 * A VERIFIED READ IS KEPT BEFORE ANY OF THAT. The barcode is what the session
 * resolved; the photograph is an enrichment that may never arrive. So a read is
 * recorded the moment it decodes, and the still is attached to it afterwards if
 * one is taken - which is what makes a session the user ends mid-lookup report
 * every barcode it read rather than silently dropping the last one into the
 * seen set.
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
import './ReceiptCameraModal.scss';

export type ReceiptCameraMode = 'single' | 'sweep' | 'scan';

/**
 * One package read in a scan session: the verified barcode, and the front of
 * the package where the session asked for it (R11).
 *
 * A widening of `DecodedBarcode` rather than a parallel structure, so every
 * existing reader of a scan result keeps working unchanged and only a caller
 * that wants the photograph has to know it can be there. `photo` absent means
 * one of three things that are deliberately not distinguished here: the trade
 * item was already photographed, the user declined, or the capture failed.
 * None of them changes what the scan RESOLVED, and B8 makes a photograph the
 * price of contributing rather than a condition of using.
 */
export interface ScannedPackage extends DecodedBarcode {
  photo?: CapturedStill;
}

interface ReceiptCameraModalProps {
  isOpen: boolean;
  /**
   * 'single' = one still; 'sweep' = long-receipt pan capture; 'scan' = the
   * barcode scan session (no photograph, the stream is held open across
   * every scan).
   */
  mode?: ReceiptCameraMode;
  /** Single mode: resolves the still to use, or null if cancelled. */
  onResult: (image: CapturedStill | null) => void;
  /** Sweep mode: resolves the captured segments (empty = cancel). */
  onSweepResult?: (stills: CapturedStill[]) => void;
  /** Scan mode: the packages read this session (empty = cancel). */
  onScanResult?: (packages: ScannedPackage[]) => void;
  /**
   * Scan mode: does this trade item still need a front-of-package photograph
   * (R11)? Asked once per fresh barcode, before anything is shown, and the
   * only thing that can make the session ask for a second capture.
   *
   * Absent means never ask, which is what keeps every existing caller - and
   * the single and sweep modes - exactly as they were.
   */
  needsFrontPhoto?: (gtin: string) => Promise<boolean>;
}

type Phase = 'starting' | 'preview' | 'review' | 'crop' | 'error';

/**
 * Whether the scan session's decoder is usable yet. Modelled explicitly
 * rather than as "decoder or null": a chunk that failed to load is not the
 * same state as one still arriving, and only one of the two may leave the
 * user looking at a spinner.
 */
type ScanStatus = 'loading' | 'ready' | 'error';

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

/** Decode cadence. Slower than the sweep tick because a decode costs more
 * than a sharpness estimate, and a shopper needs a moment to present the next
 * package anyway. */
const SCAN_TICK_MS = 300;

/** Live scan-session guidance, keyed by what the session is waiting for. */
const SCAN_HINT = {
  loading: 'Getting the scanner ready.',
  error: 'The scanner could not load. Check your connection and try again.',
  first: 'Point the camera at the barcode on a package.',
  next: 'Got it. Point the camera at the next package.',
  /** The one moment this session asks for a second capture (R11). */
  front:
    'New product. Turn the package around and photograph the front, or skip it.',
} as const;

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
  onScanResult,
  needsFrontPhoto,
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

  // Scan-mode state: the decoder this session owns, a guard so only one decode
  // runs at a time, the GTINs already reported (one package in front of the
  // lens is ONE scan, not one per frame), and the reads themselves. The reads
  // live in a ref because the decode loop appends to them from an async
  // callback; `scanCount` is the render-visible projection of that ref.
  const scanDecoderRef = useRef<BarcodeDecoder | null>(null);
  const scanDecodingRef = useRef(false);
  const scanSeenRef = useRef<Set<string>>(new Set());
  const scanResultsRef = useRef<ScannedPackage[]>([]);
  const [scanCount, setScanCount] = useState(0);
  /**
   * The user has ended this session (Done, or the X): everything already read
   * has been handed back and nothing more may be added to it.
   *
   * A ref set SYNCHRONOUSLY by the two enders, not the decode effect's
   * `stopped` flag, because that one is set by an effect cleanup and a cleanup
   * runs after React commits - which is after the microtask an awaiting decode
   * resumes on. A read waiting on the new-versus-known lookup when Done is
   * pressed would otherwise open a photograph ask on a session nobody is
   * looking at, and hold `scanDecodingRef` on the promise nothing will settle.
   */
  const scanFinishedRef = useRef(false);
  // The front-photo ask (R11): the GTIN currently being asked about, which is
  // the render-visible half, and the resolver the user's answer settles.
  //
  // `needsFrontPhoto` is held in a ref rather than read from the closure so it
  // stays OUT of the decode effect's dependencies. A page re-render that hands
  // down a new function identity would otherwise tear the effect down and
  // rebuild it mid-ask, cancelling a photograph the user was in the middle of
  // taking - and it would do it for a change that means nothing.
  const needsFrontPhotoRef = useRef(needsFrontPhoto);
  const photoDecisionRef = useRef<
    ((still: CapturedStill | null) => void) | null
  >(null);
  const [photoRequestGtin, setPhotoRequestGtin] = useState<string | null>(null);
  const [scanStatus, setScanStatus] = useState<ScanStatus>('loading');
  // Bumped by Try again, so a failed decoder load is recoverable without
  // closing and re-opening the camera (and re-asking for permission).
  const [scanAttempt, setScanAttempt] = useState(0);

  useEffect(() => {
    needsFrontPhotoRef.current = needsFrontPhoto;
  }, [needsFrontPhoto]);

  /**
   * Keep a barcode this session verified. Called the MOMENT the decode comes
   * back, before the new-versus-known lookup and before any photograph ask.
   *
   * The order is the requirement, not a convenience. What the session resolved
   * is the barcode; the photograph is an enrichment that may never arrive (the
   * trade item is already photographed, the user skips, the capture fails), and
   * B8 makes it the price of contributing rather than a condition of using. A
   * read that waited for the ask to settle before being kept is a read the
   * session can LOSE - the user presses Done while the lookup is still in
   * flight, the results are handed back without it, and the barcode is reported
   * nowhere.
   */
  const recordScan = useCallback((barcode: DecodedBarcode) => {
    scanResultsRef.current = [...scanResultsRef.current, barcode];
    setScanCount(scanResultsRef.current.length);
  }, []);

  /** Put the front-of-package still on the read it belongs to, in place. */
  const attachFrontPhoto = useCallback((gtin: string, photo: CapturedStill) => {
    scanResultsRef.current = scanResultsRef.current.map((p) =>
      p.gtin === gtin ? { ...p, photo } : p,
    );
  }, []);

  /**
   * Ask the user to turn this package around, and resolve to what they did:
   * the still they captured, or null for a decline. Null is not a failure -
   * B8 makes the photograph the price of contributing, never a condition of
   * using - so a decline records the trade item and moves on.
   */
  const requestFrontPhoto = useCallback(
    (gtin: string) =>
      new Promise<CapturedStill | null>((resolve) => {
        photoDecisionRef.current = resolve;
        setPhotoRequestGtin(gtin);
      }),
    [],
  );

  /**
   * Settle a pending ask, from any of its three ends: the shutter, Skip, and
   * the session closing underneath it. The last one is why this is called from
   * `finishScan` and `handleClose` too - an ask left pending there would hang
   * the decode block that is awaiting it, holding `scanDecodingRef` forever on
   * a session nobody is looking at.
   */
  const settleFrontPhoto = useCallback((still: CapturedStill | null) => {
    const resolve = photoDecisionRef.current;
    photoDecisionRef.current = null;
    setPhotoRequestGtin(null);
    resolve?.(still);
  }, []);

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
    scanSeenRef.current = new Set();
    scanResultsRef.current = [];
    scanDecodingRef.current = false;
    scanFinishedRef.current = false;
    photoDecisionRef.current = null;
    setScanCount(0);
    setScanAttempt(0);
    setPhotoRequestGtin(null);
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

  // Scan mode: read barcodes off the live preview until the user is done.
  //
  // THIS LOOP NEVER TOUCHES THE STREAM (R9). It reads frames and appends
  // results; starting, stopping and re-binding the camera belong to the two
  // effects above the sweep gate, and a scan session leaves both alone, which
  // is what "the camera stays open across consecutive scans" means in code.
  //
  // `scanDecodingRef` keeps exactly one decode in flight: a decode slower than
  // the tick would otherwise pile up frames behind itself, each holding a
  // full-size ImageData. `stopped` covers the other side of the same race, a
  // decode that resolves AFTER the session closed, which must not report a
  // scan into a session the user has already left, and `scanFinishedRef`
  // covers the part of it a cleanup cannot: an ender runs synchronously, this
  // cleanup runs after the commit that follows it.
  //
  // Guarded on `isOpen` for the same reason the sweep gate above is: the modal
  // renders null on close but stays mounted, with `phase`, `mode` and
  // `scanStatus` exactly where the session left them, so a tick that tested
  // only those would run every 300ms for the life of the provider.
  useEffect(() => {
    if (
      !isOpen ||
      mode !== 'scan' ||
      phase !== 'preview' ||
      scanStatus !== 'ready'
    )
      return;
    let stopped = false;
    const tick = () => {
      if (stopped || scanDecodingRef.current) return;
      const decoder = scanDecoderRef.current;
      if (!decoder) return;
      const frame = readAnalysisFrame(SCAN_FRAME_MAX_WIDTH);
      if (!frame) return;
      scanDecodingRef.current = true;
      void (async () => {
        try {
          const found = await decoder.decode(frame);
          if (stopped || scanFinishedRef.current) return;
          // One package held in front of the lens decodes on every frame, so
          // the session reports each GTIN once. A second package is a second
          // scan; the same package again is not.
          const fresh = found.filter(
            (barcode) => !scanSeenRef.current.has(barcode.gtin),
          );
          if (fresh.length === 0) return;
          // Marked seen BEFORE the ask below, not after: turning a box around
          // takes seconds, its own barcode is in shot for some of them, and a
          // GTIN that is not yet seen would be read again as a second package.
          for (const barcode of fresh) scanSeenRef.current.add(barcode.gtin);
          // KEPT BEFORE ANYTHING IS ASKED. Everything below this line is a
          // round trip the user can end the session in the middle of, and a
          // barcode this session verified must survive that: it is already in
          // the seen set, so a read kept only afterwards would be reported
          // nowhere and could not be scanned again either.
          for (const barcode of fresh) recordScan(barcode);
          // A new product asks for its front; a known one is decode only
          // (R11). The await is what pauses this session: `scanDecodingRef`
          // stays held for the length of the flip, so no frame of the wrong
          // side of the box is decoded while the user turns it.
          for (const barcode of fresh) {
            const needs = needsFrontPhotoRef.current;
            if (!needs || !(await needs(barcode.gtin))) continue;
            // A session the user has already left is asked nothing: the ask
            // renders nothing on a closed camera, and the promise behind it
            // would never settle.
            if (stopped || scanFinishedRef.current) return;
            const photo = await requestFrontPhoto(barcode.gtin);
            if (photo && !stopped && !scanFinishedRef.current) {
              attachFrontPhoto(barcode.gtin, photo);
            }
          }
        } catch {
          // One lost frame. The decoder seam already retreats from a broken
          // native detector on its own, so there is nothing to repair here and
          // the next tick simply tries again.
        } finally {
          scanDecodingRef.current = false;
        }
      })();
    };
    const id = window.setInterval(tick, SCAN_TICK_MS);
    return () => {
      stopped = true;
      window.clearInterval(id);
    };
  }, [
    isOpen,
    mode,
    phase,
    scanStatus,
    readAnalysisFrame,
    requestFrontPhoto,
    recordScan,
    attachFrontPhoto,
  ]);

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

  /**
   * The front-of-package shutter (R11). Takes ONE still off the live preview
   * and settles the pending ask with it.
   *
   * It touches neither the stream nor the phase, which is what keeps it inside
   * B.3's session: the single-capture shutter moves to `crop`, and that phase
   * unmounts the <video>. A scan session's camera opens once and stays open,
   * so a photograph taken in the middle of one cannot be allowed to tear the
   * preview down and rebuild it.
   *
   * A failed capture settles as a decline rather than trapping the user in the
   * ask: the scan still records the trade item, without a photograph.
   */
  const handleFrontPhoto = useCallback(async () => {
    setBusy(true);
    try {
      const v = videoRef.current;
      if (!v) throw new Error('The preview is not on screen');
      // DOWNSCALED BEFORE IT LEAVES THE CAMERA. The capture is the whole
      // preview frame off a stream asked for at 4096px, encoded at quality
      // 0.95, so on a phone with a good camera it is several megabytes - and
      // the photograph travels in the SAME request as the barcode facts, whose
      // route caps it at 1_900_000 base64 characters. Sent raw, an oversized
      // picture does not merely fail to upload: it 400s the write, and the
      // barcode is not attached either. The shopper would lose the scan they
      // took the photograph for.
      settleFrontPhoto(
        await preparePackagePhoto(await blobToBase64(await captureStill(v))),
      );
    } catch {
      settleFrontPhoto(null);
    } finally {
      setBusy(false);
    }
  }, [settleFrontPhoto]);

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

  // Scan: hand back everything read this session. THIS is where the stream
  // stops, once, at the end - not between scans.
  //
  // The flag is raised FIRST and synchronously, so a read still waiting on its
  // new-versus-known lookup cannot open an ask behind this and cannot append to
  // a list that has already been handed back.
  const finishScan = useCallback(() => {
    scanFinishedRef.current = true;
    settleFrontPhoto(null);
    stopStream();
    onScanResult?.(scanResultsRef.current);
  }, [settleFrontPhoto, stopStream, onScanResult]);

  const handleClose = useCallback(() => {
    scanFinishedRef.current = true;
    settleFrontPhoto(null);
    stopStream();
    clearReview();
    if (mode === 'sweep') onSweepResult?.([]);
    else if (mode === 'scan') onScanResult?.([]);
    else onResult(null);
  }, [
    mode,
    onResult,
    onSweepResult,
    onScanResult,
    settleFrontPhoto,
    stopStream,
    clearReview,
  ]);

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
          {mode === 'scan' && photoRequestGtin !== null ? (
            /* The front-of-package ask (R11), inside the SAME open session:
               the preview keeps running behind it and the <video> is never
               unmounted, so the camera the user is holding does not blink.

               Existing classes only. The stylesheet belongs to a slice running
               beside this one, so the second control is placed with a local
               layout override rather than a new rule; it is two properties and
               a class away from being folded into the sheet later. */
            <>
              <div
                className="receipt-camera__sweep-count"
                data-testid="camera-scan-photo-chip"
              >
                New product
              </div>
              <div className="receipt-camera__hint" data-testid="camera-hint">
                {SCAN_HINT.front}
              </div>
              <button
                className="receipt-camera__shutter"
                disabled={busy}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => void handleFrontPhoto()}
                aria-label="Photograph the front of the package"
                data-testid="camera-scan-photo"
              >
                <IonIcon icon={cameraOutline} />
              </button>
              <button
                className="receipt-camera__sweep-done"
                style={{ left: 24, transform: 'none', minWidth: 0 }}
                disabled={busy}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => settleFrontPhoto(null)}
                data-testid="camera-scan-photo-skip"
              >
                Skip
              </button>
            </>
          ) : mode === 'scan' ? (
            <>
              {/* The sweep chip / hint / pill furniture, reused verbatim: a
                  count, a line of guidance and one pill where the shutter
                  would be is the same overlay, and a scan session has no
                  shutter either. */}
              <div
                className="receipt-camera__sweep-count"
                data-testid="camera-scan-count"
              >
                {scanCount === 0
                  ? 'No items scanned yet'
                  : scanCount === 1
                    ? 'Scanned 1 item'
                    : `Scanned ${scanCount} items`}
              </div>
              <div className="receipt-camera__hint" data-testid="camera-hint">
                {scanStatus === 'error'
                  ? SCAN_HINT.error
                  : scanStatus === 'loading' || phase !== 'preview'
                    ? SCAN_HINT.loading
                    : scanCount === 0
                      ? SCAN_HINT.first
                      : SCAN_HINT.next}
              </div>
              {scanStatus === 'error' ? (
                <button
                  className="receipt-camera__sweep-done"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() => setScanAttempt((attempt) => attempt + 1)}
                  data-testid="camera-scan-retry"
                >
                  Try again
                </button>
              ) : (
                <button
                  className="receipt-camera__sweep-done"
                  disabled={phase !== 'preview'}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={finishScan}
                  data-testid="camera-scan-done"
                >
                  {scanCount > 0 ? 'Done' : 'Cancel'}
                </button>
              )}
            </>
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
