/**
 * Choosing between the two decoder implementations (R7).
 *
 * This is the ONE entry a scan session calls. It returns a decoder, never a
 * capability report, because there is no useful thing a caller could do with
 * the answer "the platform has no native decoder" other than use the other
 * implementation.
 *
 * THREE ROUTES TO THE WEBASSEMBLY DECODER, and they are not the same event:
 *
 *   1. The interface is absent. Every iOS browser, Firefox, Chrome on Windows
 *      and Linux. Cheap, synchronous, no await.
 *   2. The interface is present but reports no usable format list: empty,
 *      short, or the probe itself rejects. Safari with the Shape Detection
 *      preference off, macOS Chrome below 113, an Android Chrome whose Play
 *      Services barcode module has not downloaded yet. This is the state a
 *      presence check cannot see, and the reason the predicate is the format
 *      list. `createNativeBarcodeDecoder` owns both of these.
 *   3. The native decoder was selected and then a `detect` threw. Nothing
 *      known before an image is decoded can predict this, so it is handled
 *      HERE, mid-session, by swapping the implementation underneath the
 *      caller and re-running the decode that failed. The caller gets results,
 *      not an exception: a frame that a working decoder could read must not
 *      be lost because the platform's decoder broke on it.
 *
 * THE SWAP IS PERMANENT, deliberately. A native detector that has thrown once
 * is in a state this code cannot inspect or repair, and a scan session decodes
 * repeatedly: retrying native per frame would buy a rejected promise and a
 * WebAssembly round trip on every one of them. `implementation` is a getter so
 * it keeps telling the truth about which one is answering NOW, which is what a
 * test and a diagnostic actually want to read.
 *
 * The WebAssembly decoder is reached through `loadWasmBarcodeDecoder`, so the
 * 1 MB binary and its glue stay behind a dynamic import on every route,
 * including this file's own module load (R8).
 */

import { logger } from '@/utils/Logger';

import { loadWasmBarcodeDecoder } from './loadWasmBarcodeDecoder';
import { createNativeBarcodeDecoder } from './nativeBarcodeDecoder';

import type {
  BarcodeDecoder,
  BarcodeImageSource,
  DecodedBarcode,
} from './barcodeDecoder';

/**
 * The native decoder, with a one-way retreat to WebAssembly on a thrown
 * `detect`.
 *
 * The load is memoized on the in-flight promise rather than on the resolved
 * decoder, so two decodes that fail together fetch the chunk once. A load
 * that fails propagates unchanged: the caller has to be able to show a
 * recoverable error, and pretending a scan found nothing would be a lie about
 * the image.
 */
function withWebAssemblyFallback(native: BarcodeDecoder): BarcodeDecoder {
  let fallback: BarcodeDecoder | null = null;
  let loading: Promise<BarcodeDecoder> | null = null;

  const retreatToWebAssembly = async (): Promise<BarcodeDecoder> => {
    loading ??= loadWasmBarcodeDecoder();
    fallback = await loading;
    return fallback;
  };

  return {
    get implementation() {
      return (fallback ?? native).implementation;
    },
    async decode(source: BarcodeImageSource): Promise<DecodedBarcode[]> {
      if (fallback !== null) return fallback.decode(source);
      try {
        return await native.decode(source);
      } catch (error) {
        logger.warn('Native barcode detect failed, falling back', error);
        return (await retreatToWebAssembly()).decode(source);
      }
    },
  };
}

/**
 * The decoder this device should use.
 *
 * Not memoized: a scan session owns one decoder for its own lifetime, and a
 * module-level cache would outlive the session, hold a native detector open
 * across it and keep a retreat to WebAssembly in force for a device that only
 * ever failed once.
 */
export async function selectBarcodeDecoder(): Promise<BarcodeDecoder> {
  const native = await createNativeBarcodeDecoder();
  if (native === null) return loadWasmBarcodeDecoder();
  return withWebAssemblyFallback(native);
}
