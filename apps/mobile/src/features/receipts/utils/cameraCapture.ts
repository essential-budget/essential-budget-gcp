/**
 * Web camera capture helpers (receipt camera, browser/PWA path).
 *
 * The default Capacitor web camera (@ionic/pwa-elements) grabs a frame off the
 * live <video> and draws it to a canvas - a soft, low-res result with no focus
 * control. These helpers back a custom camera that instead uses
 * ImageCapture.takePhoto() for a full-resolution still that runs the device's
 * real photo pipeline (autofocus + full sensor), and applies a tap-to-focus
 * point where the browser exposes it. Both degrade gracefully: takePhoto falls
 * back to a canvas frame, and focus is a no-op when the device does not expose
 * focus control (it is genuinely device dependent on the web).
 *
 * Kept DOM-light and side-effect-free at module scope so the branching logic is
 * unit testable with small fakes.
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

/** Capture a full-resolution still from a track, falling back to a video frame. */
export async function captureStill(
  track: MediaStreamTrack,
  video: HTMLVideoElement,
): Promise<Blob> {
  // ImageCapture is not in this project's TS lib; type it structurally.
  const ImageCaptureCtor = (
    globalThis as {
      ImageCapture?: new (t: MediaStreamTrack) => {
        takePhoto(): Promise<Blob>;
      };
    }
  ).ImageCapture;
  if (ImageCaptureCtor) {
    try {
      const blob = await new ImageCaptureCtor(track).takePhoto();
      if (blob && blob.size > 0) return blob;
    } catch {
      // Some Android Chrome builds expose ImageCapture but throw on takePhoto;
      // fall through to the canvas frame so capture still works.
    }
  }
  const canvas = document.createElement('canvas');
  canvas.width = video.videoWidth || 1280;
  canvas.height = video.videoHeight || 720;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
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
