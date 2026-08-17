/**
 * The photo-first package capture (photo-first capture C.2; P8, P11, P14;
 * decisions D1, D2, D10, D13, D14).
 *
 * This is the scan-mode overlay `ReceiptCameraModal` draws over its live
 * preview, and the step machine behind it. One package is captured per pass,
 * in this order and no other:
 *
 *   front    the shutter: photograph the FRONT of the package, or take the
 *            secondary road, Barcode only (D2), straight to `barcode` with no
 *            photograph and no read
 *   review   the still, over the still-running preview: Use photo / Retake
 *   reading  the server reads the front (`readPackageFront`, P1) and HOLDS
 *            what it read; a failed read offers Try again or Continue without
 *            details, which keeps the photograph and drops the read
 *   confirm  its own scrolling panel (D10): the photo, then Name, Size (a
 *            quantity and a unit picked by its human label, D14) and Pack,
 *            prefilled from the read, validated with the shared
 *            `ProductCaptureSchema` before Next and its message shown inline
 *   barcode  the live decoder, and the STEP THAT SAVES (D1): the first barcode
 *            it reads is handed up with the capture
 *   handed   Next package, or Done
 *
 * SCAN AGAIN IS SHORTER (P14 as amended 2026-08-17). A session opened for ONE
 * known product (`expectedGtin`, Scan again in the details dialog) already
 * holds a verified barcode: the row's own. So it has no barcode step at all,
 * no Barcode only (there is nothing for it to add), no package count and no
 * "Next package": photograph the front, confirm what was read, then SAVE,
 * which hands the row's barcode up with the capture and ends the session in
 * one tap. The confirm panel is the check that the right package was
 * photographed: it shows the name that was read before anything is saved. In
 * production the step that asked for the barcode a second time read as the
 * app failing to close, and closing it there saved nothing.
 *
 * THE DECODER RUNS ONLY IN `barcode` (P8). The decode tick is an effect of
 * THIS component gated on that step, so a frame cannot be decoded while a
 * person is photographing the front, reading the confirm panel or typing a
 * name: not "should not", cannot, since the interval does not exist then. It
 * is a plain interval with one decode in flight at a time, the shape the
 * previous scan session used, reading frames through the modal's `decodeFrame`
 * (the modal owns the video, the frame canvas and the decoder chunk; this
 * component owns when they are asked).
 *
 * THE VIDEO STAYS MOUNTED THROUGH EVERY STEP (P11). Everything here renders
 * INSIDE the modal's preview container, beside its `<video>`, as absolutely
 * positioned layers: the review still, the reading spinner and the confirm
 * panel are drawn OVER the preview, and none of them replaces it. The stream is
 * opened once per session, held open across steps and across packages, and
 * `getUserMedia` is asked once, which the e2e counts.
 *
 * WHAT LEAVES HERE. `onPackage` receives one `CapturedPackage`: the decoded
 * barcode and, when the front was photographed, the capture exactly as the
 * request schema states it: the photograph as bytes, the held read's id when
 * the read succeeded, and the confirmed values, with NO provenance. The server
 * derives every provenance by comparing the confirmed values against the read
 * it holds; the client cannot say `camera_read`, and this component does not
 * try to.
 */

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  IonButton,
  IonIcon,
  IonInput,
  IonItem,
  IonLabel,
  IonList,
  IonNote,
  IonSelect,
  IonSelectOption,
  IonSpinner,
} from '@ionic/react';
import { cameraOutline } from 'ionicons/icons';
import {
  ProductCaptureSchema,
  type ProductCapture,
} from '@my-eb-app/shared/schemas/budget-tracker';
import {
  normalizeReceiptUnit,
  RECEIPT_MEASURE_UNIT_TOKENS,
} from '@my-eb-app/shared';
import type { CapturedStill } from '../utils/cameraCapture';
import type { DecodedBarcode } from '../utils/decoder/barcodeDecoder';
import { productRecordService } from '../services/productRecord.service';
import './ReceiptPackageCapture.scss';

/**
 * One package a scan session captured: the verified barcode, and the capture
 * the write carries when the front was photographed (P3). `capture` absent is
 * the barcode-only package (D2).
 *
 * A decoded barcode fits it as it is (a session that read one hands the
 * decoder's object up whole), so every reader of a decoded barcode keeps
 * working; a Scan again save hands up the row's own key with the capture and
 * nothing the decoder would have said.
 */
export interface CapturedPackage {
  /** The canonical 14-digit GTIN the record is keyed on. */
  gtin: string;
  /**
   * The decoder's symbology and raw value, when a barcode was READ in this
   * session. Absent for a Scan again save, whose barcode is the row's own
   * record's and was verified when that record was made.
   */
  format?: DecodedBarcode['format'];
  rawValue?: string;
  capture?: ProductCapture;
}

/** What a caller opens a scan session with (C.2; D.1 wires both). */
export interface ScanSessionOptions {
  /** The budget the read is held under and the record is written in. */
  budgetId: string;
  /**
   * Scan again for ONE known product (P14, amended 2026-08-17): the row's own
   * barcode. The session photographs and confirms, then SAVES against this
   * key without a barcode step; nothing is decoded in it.
   */
  expectedGtin?: string;
}

/** Whether the scan session's decoder is usable yet (owned by the modal). */
export type ScanDecoderStatus = 'loading' | 'ready' | 'error';

interface ReceiptPackageCaptureProps {
  budgetId: string;
  expectedGtin?: string;
  /** The live preview is up: the shutter and Barcode only are usable. */
  ready: boolean;
  decoderStatus: ScanDecoderStatus;
  /** Try again after a decoder chunk failed to load (no second permission). */
  onRetryDecoder: () => void;
  /** One downscaled still off the live preview. Throws when it cannot. */
  takeStill: () => Promise<CapturedStill>;
  /**
   * Decode the current preview frame: what the decoder found, or null when
   * there is no frame or no decoder yet. Called only in the `barcode` step.
   */
  decodeFrame: () => Promise<DecodedBarcode[] | null>;
  /** How many packages this session has handed up so far (the chip). */
  packageCount: number;
  onPackage: (pkg: CapturedPackage) => void;
  /** Done: the session ends and hands back every package. */
  onDone: () => void;
}

export type PackageCaptureStep =
  | 'front'
  | 'review'
  | 'reading'
  | 'read-failed'
  | 'confirm'
  | 'barcode'
  | 'handed';

/** Decode cadence: a decode costs more than a sharpness estimate, and a
 * shopper needs a moment to present the barcode anyway. */
export const SCAN_TICK_MS = 300;

/** The words shown for each moment of the flow (`camera-hint`). */
export const CAPTURE_HINT = {
  starting: 'Getting the camera ready.',
  front: 'Photograph the front of the package.',
  review: 'Use this photo, or take it again.',
  reading: 'Reading the package.',
  readFailed: 'The package could not be read.',
  barcode: 'Now scan the barcode.',
  decoderLoading: 'Getting the scanner ready.',
  decoderError:
    'The scanner could not load. Check your connection and try again.',
  handed: 'Package captured. Scan the next one, or finish.',
} as const;

/**
 * The confirm panel's introduction, by what the read produced (D14). The last
 * clause names the step that follows: scanning the barcode in an ordinary
 * session, saving in a Scan again session (`CONFIRM_LEAD_SAVE`).
 */
export const CONFIRM_LEAD = {
  /** The read found something: the fields hold it. */
  read: 'This is what was read off the front. Fix anything that is wrong, then scan the barcode.',
  /** The read succeeded and found nothing (a plain or unreadable front). */
  nothingRead:
    'Nothing could be read off the front. Type what you can see, or leave it blank, then scan the barcode.',
  /** No read at all (Continue without details). */
  noRead:
    'Type what you can read on the front, or leave it blank, then scan the barcode.',
} as const;

/** The same three leads for a Scan again session, where Save is next. */
export const CONFIRM_LEAD_SAVE = {
  read: 'This is what was read off the front. Fix anything that is wrong, then save.',
  nothingRead:
    'Nothing could be read off the front. Type what you can see, or leave it blank, then save.',
  noRead: 'Type what you can read on the front, or leave it blank, then save.',
} as const;

/** The count chip's words. */
export function packageCountLabel(count: number): string {
  if (count === 0) return 'No packages yet';
  return count === 1 ? '1 package captured' : `${count} packages captured`;
}

/**
 * The confirm panel's fields, as typed. Strings throughout: an input holds
 * text, and turning it into the request's numbers is the job of `buildCapture`
 * so the schema, not the input, decides what a number is.
 */
interface ConfirmForm {
  nm: string;
  sizeQuantity: string;
  sizeUnit: string;
  packCount: string;
}

const EMPTY_FORM: ConfirmForm = {
  nm: '',
  sizeQuantity: '',
  sizeUnit: '',
  packCount: '',
};

/** The size quantity must be a number, and the pack count a whole one of at
 * least two (a single item is no pack: leave it blank). The schema says so
 * too, but its wording is for a developer. */
export const SIZE_QUANTITY_NUMBER_MESSAGE =
  'Enter the size as a number, such as 10 or 1.5.';
export const PACK_COUNT_NUMBER_MESSAGE =
  'Enter the pack count as a whole number, such as 12.';
export const PACK_COUNT_MIN_MESSAGE =
  'A pack count is 2 or more. Leave it blank for a single item.';

/**
 * Turn the typed fields into the request's capture, or the message to show
 * (D14). A blank field is ABSENT from the capture (the record keeps what it
 * holds), never null and never an empty string.
 */
export function buildCapture(
  form: ConfirmForm,
  still: CapturedStill,
  readId: string | undefined,
): { capture: ProductCapture } | { message: string; field: string | null } {
  const raw: Record<string, unknown> = { photoData: still };
  if (readId !== undefined) raw.readId = readId;
  const nm = form.nm.trim();
  if (nm !== '') raw.nm = nm;
  const sizeQuantity = form.sizeQuantity.trim();
  if (sizeQuantity !== '') {
    const n = Number(sizeQuantity);
    if (!Number.isFinite(n)) {
      return { message: SIZE_QUANTITY_NUMBER_MESSAGE, field: 'sizeQuantity' };
    }
    raw.sizeQuantity = n;
  }
  if (form.sizeUnit !== '') raw.sizeUnit = form.sizeUnit;
  const packCount = form.packCount.trim();
  if (packCount !== '') {
    const n = Number(packCount);
    if (!Number.isInteger(n)) {
      return { message: PACK_COUNT_NUMBER_MESSAGE, field: 'packCount' };
    }
    if (n < 2) {
      return { message: PACK_COUNT_MIN_MESSAGE, field: 'packCount' };
    }
    raw.packCount = n;
  }
  const parsed = ProductCaptureSchema.safeParse(raw);
  if (parsed.success) return { capture: parsed.data };
  const issue = parsed.error.issues[0];
  const field = issue?.path[0];
  return {
    message: issue?.message ?? 'Check the package details.',
    field: typeof field === 'string' ? field : null,
  };
}

/**
 * The unit picker's popover is an Ionic overlay appended to `ion-app`, whose
 * z-index Ionic sets INLINE (20000 and up), while the camera sits at 100000 so
 * it clears every modal it can be opened from. Named here and raised in the
 * stylesheet, or the picker opens BEHIND the camera and looks dead.
 */
export const UNIT_POPOVER_CLASS = 'receipt-package-capture__unit-popover';

/** The unit picker's options: the stored token, shown by its human label. */
const UNIT_OPTIONS = RECEIPT_MEASURE_UNIT_TOKENS.map((token) => ({
  token,
  label: normalizeReceiptUnit(token)?.label ?? token,
}));

/** A field is a value or nothing; the read's null is the input's blank. */
function prefilled(value: string | number | null): string {
  return value === null ? '' : String(value);
}

const stop = (e: React.SyntheticEvent) => e.stopPropagation();

const ReceiptPackageCapture: React.FC<ReceiptPackageCaptureProps> = ({
  budgetId,
  expectedGtin,
  ready,
  decoderStatus,
  onRetryDecoder,
  takeStill,
  decodeFrame,
  packageCount,
  onPackage,
  onDone,
}) => {
  const [step, setStep] = useState<PackageCaptureStep>('front');
  const [busy, setBusy] = useState(false);
  const [still, setStill] = useState<CapturedStill | null>(null);
  const [readId, setReadId] = useState<string | undefined>(undefined);
  // Whether the held read found anything at all: the panel says so, since a
  // read that found nothing must not be introduced as "what was read".
  const [readFoundFacts, setReadFoundFacts] = useState(false);
  const [readError, setReadError] = useState<string | null>(null);
  const [form, setForm] = useState<ConfirmForm>(EMPTY_FORM);
  const [validation, setValidation] = useState<{
    message: string;
    field: string | null;
  } | null>(null);
  const [capture, setCapture] = useState<ProductCapture | undefined>(undefined);
  // A read is one request per still. The sequence number and the mounted
  // flag are what let a response that arrives after the pass was restarted
  // (Retake) or the session closed under it (the X, which unmounts this) be
  // dropped instead of prefilling a form for a photograph that no longer
  // exists.
  const readSeqRef = useRef(0);
  const mountedRef = useRef(true);
  useEffect(
    () => () => {
      mountedRef.current = false;
    },
    [],
  );

  const stillUrl = useMemo(
    () => (still ? `data:${still.mimeType};base64,${still.base64}` : null),
    [still],
  );

  /** Back to the start of a package: nothing captured, nothing read. */
  const startOver = useCallback(() => {
    readSeqRef.current += 1;
    setStill(null);
    setReadId(undefined);
    setReadFoundFacts(false);
    setReadError(null);
    setForm(EMPTY_FORM);
    setValidation(null);
    setCapture(undefined);
    setStep('front');
  }, []);

  const handleShutter = useCallback(async () => {
    setBusy(true);
    try {
      setStill(await takeStill());
      setStep('review');
    } catch {
      // Capture failed; stay on the shutter so the person can try again.
    } finally {
      setBusy(false);
    }
  }, [takeStill]);

  /** Read the front the person accepted (P1); prefill the confirm panel. */
  const readFront = useCallback(
    async (photo: CapturedStill) => {
      const seq = ++readSeqRef.current;
      setStep('reading');
      setReadError(null);
      try {
        const result = await productRecordService.readPackageFront(
          budgetId,
          photo,
        );
        if (!mountedRef.current || seq !== readSeqRef.current) return;
        setReadId(result.readId);
        setReadFoundFacts(
          Object.values(result.facts).some((value) => value !== null),
        );
        setForm({
          nm: prefilled(result.facts.nm),
          sizeQuantity: prefilled(result.facts.sizeQuantity),
          sizeUnit: prefilled(result.facts.sizeUnit),
          packCount: prefilled(result.facts.packCount),
        });
        setValidation(null);
        setStep('confirm');
      } catch (error) {
        if (!mountedRef.current || seq !== readSeqRef.current) return;
        // A rate limit (the daily photo cap, or a spent AI budget) says so in
        // the server's own words; anything else is "could not be read".
        const code = (error as { code?: unknown } | null)?.code;
        setReadError(
          code === 'RATE_LIMITED' && error instanceof Error
            ? error.message
            : CAPTURE_HINT.readFailed,
        );
        setStep('read-failed');
      }
    },
    [budgetId],
  );

  const handleUsePhoto = useCallback(() => {
    if (still) void readFront(still);
  }, [still, readFront]);

  /** Continue without details: the photograph stays, the read does not. */
  const handleContinueWithoutDetails = useCallback(() => {
    setReadId(undefined);
    setReadFoundFacts(false);
    setForm(EMPTY_FORM);
    setValidation(null);
    setStep('confirm');
  }, []);

  const handleNext = useCallback(() => {
    if (!still) return;
    const built = buildCapture(form, still, readId);
    if ('message' in built) {
      setValidation(built);
      return;
    }
    setValidation(null);
    // Scan again (P14 as amended): the barcode is the row's own and already
    // verified, so this IS the save. The package goes up and the session
    // ends, in the one tap; the page writes and refreshes the row.
    if (expectedGtin !== undefined) {
      onPackage({ gtin: expectedGtin, capture: built.capture });
      onDone();
      return;
    }
    setCapture(built.capture);
    setStep('barcode');
  }, [form, still, readId, expectedGtin, onPackage, onDone]);

  const handleBarcodeOnly = useCallback(() => {
    setCapture(undefined);
    setStep('barcode');
  }, []);

  // The decode tick: ONLY in the barcode step, ONLY once the decoder is ready
  // (P8). One decode in flight at a time; a decode that resolves after the
  // step moved on, or after the first accepted barcode, is dropped.
  useEffect(() => {
    if (step !== 'barcode' || decoderStatus !== 'ready') return;
    let stopped = false;
    let inFlight = false;
    const tick = () => {
      if (stopped || inFlight) return;
      inFlight = true;
      void (async () => {
        try {
          const found = await decodeFrame();
          if (stopped || !found || found.length === 0) return;
          const accepted = found[0]!;
          stopped = true;
          onPackage(capture ? { ...accepted, capture } : { ...accepted });
          setStep('handed');
        } catch {
          // One lost frame; the next tick simply tries again.
        } finally {
          inFlight = false;
        }
      })();
    };
    const id = window.setInterval(tick, SCAN_TICK_MS);
    return () => {
      stopped = true;
      window.clearInterval(id);
    };
  }, [step, decoderStatus, decodeFrame, capture, onPackage]);

  const setField = (field: keyof ConfirmForm) => (value: string) => {
    setForm((prev) => ({ ...prev, [field]: value }));
    setValidation((prev) => (prev?.field === field ? null : prev));
  };

  /** Ionic's own invalid styling on the field the message is about. */
  const invalidClass = (field: keyof ConfirmForm) =>
    validation?.field === field ? 'ion-invalid ion-touched' : undefined;

  const leads = expectedGtin === undefined ? CONFIRM_LEAD : CONFIRM_LEAD_SAVE;

  const hint = (() => {
    switch (step) {
      case 'front':
        return ready ? CAPTURE_HINT.front : CAPTURE_HINT.starting;
      case 'review':
        return CAPTURE_HINT.review;
      case 'reading':
        return CAPTURE_HINT.reading;
      case 'read-failed':
        return readError ?? CAPTURE_HINT.readFailed;
      case 'confirm':
        return null;
      case 'barcode':
        if (decoderStatus === 'error') return CAPTURE_HINT.decoderError;
        if (decoderStatus === 'loading') return CAPTURE_HINT.decoderLoading;
        return CAPTURE_HINT.barcode;
      case 'handed':
        return CAPTURE_HINT.handed;
    }
  })();

  const donePill = (label: string) => (
    <button
      type="button"
      className="receipt-package-capture__pill receipt-package-capture__pill--end"
      onPointerDown={stop}
      onClick={onDone}
      data-testid="camera-scan-done"
    >
      {label}
    </button>
  );

  return (
    <div
      className="receipt-package-capture"
      data-testid="camera-scan-capture"
      data-step={step}
    >
      {stillUrl && (step === 'review' || step === 'read-failed') && (
        <img
          className="receipt-package-capture__still"
          src={stillUrl}
          alt="The front of the package"
          onPointerDown={stop}
          data-testid="camera-scan-still"
        />
      )}
      {stillUrl && step === 'reading' && (
        <div
          className="receipt-package-capture__reading"
          onPointerDown={stop}
          data-testid="camera-scan-reading"
        >
          <img
            className="receipt-package-capture__still receipt-package-capture__still--dim"
            src={stillUrl}
            alt="The front of the package"
          />
          <IonSpinner />
        </div>
      )}

      {/* The chip and the hint come AFTER the still layers above, so they
          stay readable over a photograph under review. */}
      {/* A Scan again session is for one product: no count to show. */}
      {step !== 'confirm' && expectedGtin === undefined && (
        <div
          className="receipt-camera__sweep-count"
          data-testid="camera-scan-count"
        >
          {packageCountLabel(packageCount)}
        </div>
      )}

      {hint !== null && (
        <div className="receipt-camera__hint" data-testid="camera-hint">
          {hint}
        </div>
      )}

      {step === 'front' && (
        <>
          {/* Barcode only has nothing to add to a product whose barcode is
              already known: absent in a Scan again session. */}
          {expectedGtin === undefined && (
            <button
              type="button"
              className="receipt-package-capture__pill receipt-package-capture__pill--start"
              disabled={!ready || busy}
              onPointerDown={stop}
              onClick={handleBarcodeOnly}
              data-testid="camera-scan-barcode-only"
            >
              Barcode only
            </button>
          )}
          <button
            type="button"
            className="receipt-camera__shutter"
            disabled={!ready || busy}
            onPointerDown={stop}
            onClick={() => void handleShutter()}
            aria-label="Photograph the front of the package"
            data-testid="camera-scan-shutter"
          >
            <IonIcon icon={cameraOutline} />
          </button>
          {donePill(packageCount > 0 ? 'Done' : 'Cancel')}
        </>
      )}

      {step === 'review' && (
        <div className="receipt-package-capture__actions" onPointerDown={stop}>
          <IonButton
            fill="outline"
            disabled={busy}
            onClick={startOver}
            data-testid="camera-scan-retake"
          >
            Retake
          </IonButton>
          <IonButton
            disabled={busy}
            onClick={handleUsePhoto}
            data-testid="camera-scan-use-photo"
          >
            Use photo
          </IonButton>
        </div>
      )}

      {step === 'read-failed' && (
        <div className="receipt-package-capture__actions" onPointerDown={stop}>
          {/* Retake sits here too: a front too blurry to read is retaken, not
              retried, and the person should not have to go through Continue
              without details to reach the shutter again. */}
          <IonButton
            fill="clear"
            onClick={startOver}
            data-testid="camera-scan-failed-retake"
          >
            Retake
          </IonButton>
          <IonButton
            fill="outline"
            onClick={handleUsePhoto}
            data-testid="camera-scan-try-again"
          >
            Try again
          </IonButton>
          <IonButton
            onClick={handleContinueWithoutDetails}
            data-testid="camera-scan-continue"
          >
            Continue without details
          </IonButton>
        </div>
      )}

      {step === 'confirm' && stillUrl && (
        <div
          className="receipt-package-capture__confirm"
          onPointerDown={stop}
          data-testid="camera-scan-confirm"
        >
          <img
            className="receipt-package-capture__confirm-photo"
            src={stillUrl}
            alt="The front of the package"
          />
          <h2 className="receipt-package-capture__title">
            Check the package details
          </h2>
          <p
            className="receipt-package-capture__lead"
            data-testid="camera-scan-lead"
          >
            {readFoundFacts
              ? leads.read
              : readId
                ? leads.nothingRead
                : leads.noRead}
          </p>
          <IonList inset lines="none" className="receipt-package-capture__form">
            <IonItem>
              <IonInput
                label="Name"
                labelPlacement="stacked"
                aria-label="Name"
                value={form.nm}
                autocapitalize="words"
                className={invalidClass('nm')}
                onIonInput={(e) => setField('nm')(e.detail.value ?? '')}
                data-testid="camera-scan-name"
              />
            </IonItem>
            <IonItem>
              <IonInput
                label="Size"
                labelPlacement="stacked"
                aria-label="Size quantity"
                inputmode="decimal"
                value={form.sizeQuantity}
                className={invalidClass('sizeQuantity')}
                onIonInput={(e) =>
                  setField('sizeQuantity')(e.detail.value ?? '')
                }
                data-testid="camera-scan-size-quantity"
              />
              <IonSelect
                slot="end"
                aria-label="Size unit"
                placeholder="Unit"
                interface="popover"
                interfaceOptions={{ cssClass: UNIT_POPOVER_CLASS }}
                className={invalidClass('sizeUnit')}
                value={form.sizeUnit === '' ? undefined : form.sizeUnit}
                onIonChange={(e) =>
                  setField('sizeUnit')(String(e.detail.value ?? ''))
                }
                data-testid="camera-scan-size-unit"
              >
                <IonSelectOption value="">No unit</IonSelectOption>
                {UNIT_OPTIONS.map(({ token, label }) => (
                  <IonSelectOption key={token} value={token}>
                    {label}
                  </IonSelectOption>
                ))}
              </IonSelect>
            </IonItem>
            <IonItem>
              <IonInput
                label="Pack"
                labelPlacement="stacked"
                aria-label="Pack count"
                inputmode="numeric"
                value={form.packCount}
                className={invalidClass('packCount')}
                onIonInput={(e) => setField('packCount')(e.detail.value ?? '')}
                data-testid="camera-scan-pack"
              />
            </IonItem>
            {validation && (
              <IonItem lines="none">
                <IonLabel className="ion-text-wrap">
                  <IonNote color="danger" data-testid="camera-scan-validation">
                    {validation.message}
                  </IonNote>
                </IonLabel>
              </IonItem>
            )}
          </IonList>
          <div className="receipt-package-capture__confirm-actions">
            <IonButton
              fill="outline"
              onClick={startOver}
              data-testid="camera-scan-retake"
            >
              Retake
            </IonButton>
            <IonButton onClick={handleNext} data-testid="camera-scan-next">
              {expectedGtin === undefined ? 'Next' : 'Save'}
            </IonButton>
          </div>
        </div>
      )}

      {step === 'barcode' &&
        (decoderStatus === 'error' ? (
          <button
            type="button"
            className="receipt-package-capture__pill receipt-package-capture__pill--center"
            onPointerDown={stop}
            onClick={onRetryDecoder}
            data-testid="camera-scan-retry"
          >
            Try again
          </button>
        ) : (
          <button
            type="button"
            className="receipt-package-capture__pill receipt-package-capture__pill--center"
            onPointerDown={stop}
            onClick={startOver}
            data-testid="camera-scan-retake"
          >
            {capture ? 'Retake' : 'Back'}
          </button>
        ))}

      {step === 'handed' && (
        <>
          <button
            type="button"
            className="receipt-package-capture__pill receipt-package-capture__pill--start"
            onPointerDown={stop}
            onClick={startOver}
            data-testid="camera-scan-next-package"
          >
            Next package
          </button>
          {donePill('Done')}
        </>
      )}
    </div>
  );
};

export default ReceiptPackageCapture;
