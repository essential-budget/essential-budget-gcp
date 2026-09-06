import { randomUUID } from 'crypto';
import type {
  SupportAttachmentMime,
  UploadAttachment,
  UploadAttachmentResponse,
} from '@my-eb-app/shared/schemas/support';
import { SUPPORT_ATTACHMENT_BYTES_MAX } from '@my-eb-app/shared/schemas/support';
import {
  downloadObject,
  REAL_STORAGE_DEPS,
  uploadObject,
  type ObjectStorageDeps,
} from './object-storage.service';
import type { SupportRepository } from '../repositories/support.repository';

/**
 * Support attachments (support tickets A1, spec §7 `POST /attachments`,
 * milestone R10, S7, S8): the bytes are sniffed, bounded, staged as a row
 * owned by the caller, and uploaded under a path derived on the server.
 *
 * SNIFFING IS THE TYPE. The client's `mimeType` is a claim; the stored
 * `mime` is what the first bytes say (jpeg `FF D8 FF`, png's 8-byte
 * signature, webp `RIFF....WEBP`, heic an `ftyp` box with an HEIF brand),
 * and a claim that disagrees with the bytes is refused (400
 * `ATTACHMENT_REJECTED`), as is anything the sniffer does not recognise.
 * `FILE_SIGNATURES` in `middleware/security.ts` is left alone (S8): it is
 * unexported, has no webp or heic entry, and validates a claim rather than
 * naming a type.
 *
 * THE PATH NEVER LEAVES THE SERVER. `support/{user_id}/{id}.{ext}` is built
 * from the authenticated caller and a fresh row id; the response carries
 * the id, the sniffed mime and the size, and the object streams back
 * through the API by id (S7: no signed URLs). A failed upload removes the
 * staged row and answers 502 `STORAGE_UNAVAILABLE`, so no row ever points
 * at an object that is not there.
 *
 * A STORAGE FAULT NEVER LEAVES THE SERVER EITHER. The driver's error names
 * the object path, the storage root, the bucket or the service account
 * (`ENOENT ... open '/root/support/<user>/<id>.png'`, `No such object:
 * <bucket>/support/...`, `<sa>@<project>.iam.gserviceaccount.com does not
 * have storage.objects.get access`). `STORAGE_UNAVAILABLE` therefore carries
 * one of two FIXED messages (`STORAGE_FAULT_MESSAGES`) and the driver's
 * error as its `cause`, which the refusal helper writes to the server log
 * with the correlation id and never to the body.
 *
 * Storage goes through `ObjectStorageDeps` (the receipts and recipe photo
 * seam), so the integration suite runs with the filesystem driver and the
 * unit tests with a double; nothing here is `mock.module`d.
 */

export type SupportAttachmentErrorCode =
  | 'ATTACHMENT_REJECTED'
  | 'STORAGE_UNAVAILABLE';

export class SupportAttachmentError extends Error {
  constructor(
    readonly code: SupportAttachmentErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'SupportAttachmentError';
  }
}

/**
 * The only two `STORAGE_UNAVAILABLE` messages. Fixed text, because the
 * driver's own message is a server-side detail (see the module comment);
 * that error travels as the `cause`, for the log.
 */
export const STORAGE_FAULT_MESSAGES = {
  store: 'The image could not be stored',
  read: 'The image could not be read',
} as const;

const EXTENSIONS: Record<SupportAttachmentMime, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
};

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** The `ftyp` brands an HEIF-family still image may carry. */
const HEIF_BRANDS = new Set([
  'heic',
  'heix',
  'hevc',
  'hevx',
  'heif',
  'mif1',
  'msf1',
]);

function ascii(bytes: Uint8Array, start: number, end: number): string {
  return String.fromCharCode(...bytes.subarray(start, end));
}

/** The image type the bytes declare, or null when they declare none of the four. */
export function sniffImageType(
  bytes: Uint8Array,
): SupportAttachmentMime | null {
  if (
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  ) {
    return 'image/jpeg';
  }
  if (
    bytes.length >= PNG_SIGNATURE.length &&
    PNG_SIGNATURE.every((b, i) => bytes[i] === b)
  ) {
    return 'image/png';
  }
  if (
    bytes.length >= 12 &&
    ascii(bytes, 0, 4) === 'RIFF' &&
    ascii(bytes, 8, 12) === 'WEBP'
  ) {
    return 'image/webp';
  }
  if (
    bytes.length >= 12 &&
    ascii(bytes, 4, 8) === 'ftyp' &&
    HEIF_BRANDS.has(ascii(bytes, 8, 12))
  ) {
    return 'image/heic';
  }
  return null;
}

export function attachmentExtension(mime: SupportAttachmentMime): string {
  return EXTENSIONS[mime];
}

/** `support/{user_id}/{id}.{ext}`, from authorized ids only (spec §4). */
export function attachmentObjectPath(
  pgUserId: string,
  attachmentId: string,
  mime: SupportAttachmentMime,
): string {
  return `support/${pgUserId}/${attachmentId}.${attachmentExtension(mime)}`;
}

const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

export interface DecodedAttachment {
  bytes: Buffer;
  /** The sniffed type (the client's claim agreed with it). */
  mime: SupportAttachmentMime;
  sizeBytes: number;
}

/**
 * The bytes behind an upload, or `ATTACHMENT_REJECTED`: not base64, no
 * recognised signature, a claim that disagrees with the bytes, or more than
 * `SUPPORT_ATTACHMENT_BYTES_MAX` decoded bytes (the database CHECK's cap).
 */
export function decodeAttachment(upload: UploadAttachment): DecodedAttachment {
  if (!BASE64_RE.test(upload.imageBase64)) {
    throw new SupportAttachmentError(
      'ATTACHMENT_REJECTED',
      'The image is not valid base64',
    );
  }
  const bytes = Buffer.from(upload.imageBase64, 'base64');
  if (bytes.length > SUPPORT_ATTACHMENT_BYTES_MAX) {
    throw new SupportAttachmentError(
      'ATTACHMENT_REJECTED',
      `The image is larger than ${SUPPORT_ATTACHMENT_BYTES_MAX} bytes`,
    );
  }
  const sniffed = sniffImageType(bytes);
  if (sniffed === null) {
    throw new SupportAttachmentError(
      'ATTACHMENT_REJECTED',
      'The image is not a JPEG, PNG, WebP or HEIC file',
    );
  }
  if (sniffed !== upload.mimeType) {
    throw new SupportAttachmentError(
      'ATTACHMENT_REJECTED',
      `The image is ${sniffed}, not the declared ${upload.mimeType}`,
    );
  }
  return { bytes, mime: sniffed, sizeBytes: bytes.length };
}

export interface SupportAttachmentDeps {
  repository: Pick<
    SupportRepository,
    'createStagedAttachment' | 'deleteStagedAttachment'
  >;
  storage: ObjectStorageDeps;
  /** The fresh row id; injected so a test can predict the path. */
  newId: () => string;
}

export function createSupportAttachmentDeps(
  repository: SupportRepository,
): SupportAttachmentDeps {
  return { repository, storage: REAL_STORAGE_DEPS, newId: randomUUID };
}

/**
 * Stage one upload for the caller (R10): decode and sniff, insert the
 * staged row (`ticket_id NULL`) under a server-derived path, upload the
 * bytes. Returns the id, the sniffed mime and the size, nothing else.
 */
export async function stageAttachment(
  pgUserId: string,
  upload: UploadAttachment,
  deps: SupportAttachmentDeps,
): Promise<UploadAttachmentResponse> {
  const decoded = decodeAttachment(upload);
  const id = deps.newId();
  const gcsPath = attachmentObjectPath(pgUserId, id, decoded.mime);

  const staged = await deps.repository.createStagedAttachment(pgUserId, {
    id,
    gcsPath,
    mime: decoded.mime,
    sizeBytes: decoded.sizeBytes,
  });

  try {
    await uploadObject(gcsPath, decoded.bytes, decoded.mime, deps.storage);
  } catch (error) {
    // Best effort: the outage that failed the upload may also take the
    // database. The caller must still see STORAGE_UNAVAILABLE, and an
    // orphaned staged row is what the staged-row purge exists for (code
    // review F3).
    try {
      await deps.repository.deleteStagedAttachment(pgUserId, staged.id);
    } catch (cleanupError) {
      console.warn(
        `support attachment: staged row ${staged.id} could not be removed after a storage failure: ${
          cleanupError instanceof Error
            ? cleanupError.message
            : String(cleanupError)
        }`,
      );
    }
    throw new SupportAttachmentError(
      'STORAGE_UNAVAILABLE',
      STORAGE_FAULT_MESSAGES.store,
      { cause: error },
    );
  }

  return {
    attachmentId: staged.id,
    mime: staged.mime,
    sizeBytes: staged.sizeBytes,
  };
}

/**
 * The stored bytes for a path the repository returned under its predicate
 * (`findOwnAttachment` / `findAttachmentForStaff`); the route streams them
 * with the row's mime (S7). Callers never build the path themselves. A
 * driver failure (the object is gone, the bucket refuses) is
 * `STORAGE_UNAVAILABLE` with the fixed read message and the driver's error
 * as the `cause`, so the user and staff routes map it through the one
 * refusal helper and neither can echo the path.
 */
export async function loadAttachment(
  gcsPath: string,
  storage: ObjectStorageDeps = REAL_STORAGE_DEPS,
): Promise<Buffer> {
  try {
    return await downloadObject(gcsPath, storage);
  } catch (error) {
    throw new SupportAttachmentError(
      'STORAGE_UNAVAILABLE',
      STORAGE_FAULT_MESSAGES.read,
      { cause: error },
    );
  }
}
