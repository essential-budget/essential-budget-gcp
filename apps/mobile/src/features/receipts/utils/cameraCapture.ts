/**
 * Web camera capture helpers (receipt camera, browser/PWA path).
 *
 * The custom camera requests a HIGH-resolution video stream and applies
 * tap-to-focus + continuous autofocus on it, then captures the CURRENT preview
 * frame (WYSIWYG). We deliberately avoid ImageCapture.takePhoto(): it runs a
 * SEPARATE still pipeline that re-runs autofocus at capture time, so on many
 * phones it returns a blurry photo that does not match the sharp live preview
 * the user is judging. Drawing the preview frame guarantees the capture equals
 * what they see, and the receipt is downscaled to 1600px on upload so the video
 * track's resolution is ample. This is NOT the soft, low-res @ionic/pwa-elements
 * grab: that used a low-res preview stream and exposed no focus control, whereas
 * here the stream is high-res and focused. Focus is a no-op where the device
 * does not expose focus control (genuinely device dependent on the web).
 *
 * Kept DOM-light and side-effect-free at module scope so the logic is unit
 * testable with small fakes.
 */

export interface CapturedStill {
  base64: string;
  mimeType: string;
}

/** Non-standard MediaTrack focus/zoom fields, surfaced where the browser has them. */
interface FocusCapabilities {
  focusMode?: string[];
  pointsOfInterest?: unknown;
}

/**
 * Capture a still that matches the live preview (WYSIWYG): the current <video>
 * frame at its native resolution. See the module header for why we do not use
 * ImageCapture.takePhoto(). Throws if the video has no frame yet (the shutter is
 * disabled until the preview is live, so this is only a defensive guard).
 */
export async function captureStill(video: HTMLVideoElement): Promise<Blob> {
  const width = video.videoWidth;
  const height = video.videoHeight;
  if (!width || !height) throw new Error('Camera not ready');
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');
  ctx.drawImage(video, 0, 0, width, height);
  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Capture failed'))),
      'image/jpeg',
      0.95,
    );
  });
}

/**
 * Ask the camera to focus at a normalized point (0..1 from the top-left of the
 * frame). Returns true if the device accepted a focus control, false if it does
 * not expose one (the common web case) - the caller uses that to decide whether
 * to show the focus reticle as "focusing" or just a tap acknowledgement.
 */
export async function focusAt(
  track: MediaStreamTrack,
  nx: number,
  ny: number,
): Promise<boolean> {
  const caps = track.getCapabilities?.() as
    | (MediaTrackCapabilities & FocusCapabilities)
    | undefined;
  if (!caps) return false;
  const advanced: Record<string, unknown> = {};
  if (caps.focusMode?.includes('single-shot')) {
    advanced.focusMode = 'single-shot';
  } else if (caps.focusMode?.includes('manual')) {
    advanced.focusMode = 'manual';
  }
  if (caps.pointsOfInterest !== undefined) {
    advanced.pointsOfInterest = [{ x: nx, y: ny }];
  }
  // Nothing to set -> the device exposes no focus control (common on the web).
  if (Object.keys(advanced).length === 0) return false;
  try {
    await track.applyConstraints({
      advanced: [advanced],
    } as unknown as MediaTrackConstraints);
    return true;
  } catch {
    return false;
  }
}

/** Try to keep the camera continuously autofocusing (best effort). */
export async function enableContinuousFocus(
  track: MediaStreamTrack,
): Promise<void> {
  const caps = track.getCapabilities?.() as
    | (MediaTrackCapabilities & FocusCapabilities)
    | undefined;
  if (!caps?.focusMode?.includes('continuous')) return;
  try {
    await track.applyConstraints({
      advanced: [{ focusMode: 'continuous' }],
    } as unknown as MediaTrackConstraints);
  } catch {
    // Ignore - the stream still autofocuses by default on most devices.
  }
}

export function blobToBase64(blob: Blob): Promise<CapturedStill> {
  return new Promise<CapturedStill>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result as string;
      const base64 = dataUrl.split(',')[1] ?? '';
      resolve({ base64, mimeType: blob.type || 'image/jpeg' });
    };
    reader.onerror = () => reject(new Error('Read failed'));
    reader.readAsDataURL(blob);
  });
}
