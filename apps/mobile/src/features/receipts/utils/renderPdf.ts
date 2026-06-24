/**
 * Lazy PDF rasterization for electronic-receipt import (Plan 4 Milestone A).
 *
 * pdfjs-dist is heavy, so it is dynamically imported only when the user picks
 * a PDF; it never touches first-paint bundle size. Used to render the first
 * page of a small PDF (the display image + perceptual-dedup hash, while the
 * original document is what the model parses) and to rasterize pages of an
 * oversized PDF as the image-track fallback.
 */
import type { CapturedReceiptImage } from '../hooks/useReceiptCapture';

/** Longest edge of a rendered page (matches the image-capture downscale). */
const RENDER_MAX_DIMENSION = 1600;
const RENDER_JPEG_QUALITY = 0.82;

export interface PdfHandle {
  numPages: number;
  renderPage(pageNumber: number): Promise<CapturedReceiptImage>;
  destroy(): Promise<void>;
}

let workerConfigured = false;

async function loadPdfjs(): Promise<typeof import('pdfjs-dist')> {
  // Use the LEGACY build: it ships the core-js polyfills (e.g.
  // Map.prototype.getOrInsertComputed) that pdfjs v6 depends on. The default
  // build only calls those bleeding-edge APIs and throws in Capacitor WebViews
  // and older browsers that lack them. The legacy subpath has no bundled
  // types, so we keep the package's root types via the cast.
  const pdfjs = (await import(
    'pdfjs-dist/legacy/build/pdf.mjs'
  )) as typeof import('pdfjs-dist');
  if (!workerConfigured) {
    // pdfjs v6's worker is an ES module, so it must run as a MODULE worker.
    // Vite's ?worker import bundles it correctly and we hand pdfjs the worker
    // instance via workerPort (a plain workerSrc URL loads the .mjs as a
    // classic worker, which fails to parse in the browser).
    const PdfjsWorker = (
      await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?worker')
    ).default;
    pdfjs.GlobalWorkerOptions.workerPort = new PdfjsWorker();
    workerConfigured = true;
  }
  return pdfjs;
}

/** Open a PDF for rendering. The caller MUST destroy() the handle when done. */
export async function openPdf(bytes: Uint8Array): Promise<PdfHandle> {
  const pdfjs = await loadPdfjs();
  const loadingTask = pdfjs.getDocument({ data: bytes });
  const doc = await loadingTask.promise;
  return {
    numPages: doc.numPages,
    async renderPage(pageNumber: number): Promise<CapturedReceiptImage> {
      const page = await doc.getPage(pageNumber);
      const unscaled = page.getViewport({ scale: 1 });
      const scale = Math.min(
        RENDER_MAX_DIMENSION / Math.max(unscaled.width, unscaled.height),
        2,
      );
      const viewport = page.getViewport({ scale: scale > 0 ? scale : 1 });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      const canvasContext = canvas.getContext('2d');
      if (!canvasContext) throw new Error('Canvas unavailable');
      await page.render({ canvas, canvasContext, viewport }).promise;
      const dataUrl = canvas.toDataURL('image/jpeg', RENDER_JPEG_QUALITY);
      const base64 = dataUrl.split(',')[1];
      if (!base64) throw new Error('PDF page encode failed');
      return { base64, mimeType: 'image/jpeg' };
    },
    async destroy() {
      await loadingTask.destroy();
    },
  };
}
