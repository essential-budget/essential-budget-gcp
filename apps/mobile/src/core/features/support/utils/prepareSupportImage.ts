import {
  SUPPORT_ATTACHMENT_BASE64_MAX,
  SUPPORT_ATTACHMENT_BYTES_MAX,
  SUPPORT_ATTACHMENT_MIMES,
  SupportAttachmentMimeSchema,
  type UploadAttachment,
} from '@my-eb-app/shared/schemas/support';
import { encodeDownscaledJpeg } from '@/features/receipts/utils/encodeJpeg';
import {
  readFileAsDataUrl,
  splitDataUrl,
} from '@/core/utils/readFileAsDataUrl';
import { SUPPORT_STRINGS } from '../supportStrings';

/**
 * A chosen screenshot as the upload body `POST /api/support/attachments`
 * accepts (support modal A2, R7 / Amendment A1 #6).
 *
 * The server caps an attachment at 1.5 MB of bytes and 1.9 M base64
 * characters (ground truth §1). A jpeg, png or webp over the cap is
 * re-encoded through the receipts' `encodeDownscaledJpeg` (longest edge
 * 1600, quality 0.85, colour kept: a screenshot is read by a person, not a
 * model); a heic over the cap is refused, because the browser cannot decode
 * it to re-encode. Anything that is still over the cap, and any file whose
 * type is not one of the four, is refused with the R13 attachment line.
 */

/** The picker's `accept` attribute: exactly the four server-side types (R7). */
export const SUPPORT_ATTACHMENT_ACCEPT = SUPPORT_ATTACHMENT_MIMES.join(',');

export const SUPPORT_SCREENSHOT_MAX_DIMENSION = 1600;
export const SUPPORT_SCREENSHOT_JPEG_QUALITY = 0.85;

/** A file the picker cannot use; `message` is the R13 text for the thumbnail. */
export class SupportImageRejectedError extends Error {
  constructor() {
    super(SUPPORT_STRINGS.errors.attachmentInvalid);
    this.name = 'SupportImageRejectedError';
  }
}

/** Both server caps, checked on the base64 the request will carry. */
export function isOverAttachmentCap(base64: string): boolean {
  const bytes = Math.floor((base64.length * 3) / 4);
  return (
    base64.length > SUPPORT_ATTACHMENT_BASE64_MAX ||
    bytes > SUPPORT_ATTACHMENT_BYTES_MAX
  );
}

export async function prepareSupportImage(
  file: File,
): Promise<UploadAttachment> {
  const declared = SupportAttachmentMimeSchema.safeParse(file.type);
  if (!declared.success) throw new SupportImageRejectedError();

  const { base64 } = splitDataUrl(await readFileAsDataUrl(file), file.type);
  if (!base64) throw new SupportImageRejectedError();
  if (!isOverAttachmentCap(base64)) {
    return { imageBase64: base64, mimeType: declared.data };
  }
  if (declared.data === 'image/heic') throw new SupportImageRejectedError();

  let encoded: { base64: string; mimeType: string };
  try {
    encoded = await encodeDownscaledJpeg(
      base64,
      declared.data,
      SUPPORT_SCREENSHOT_MAX_DIMENSION,
      SUPPORT_SCREENSHOT_JPEG_QUALITY,
      false,
    );
  } catch {
    throw new SupportImageRejectedError();
  }
  if (isOverAttachmentCap(encoded.base64)) {
    throw new SupportImageRejectedError();
  }
  const mimeType = SupportAttachmentMimeSchema.safeParse(encoded.mimeType);
  if (!mimeType.success) throw new SupportImageRejectedError();
  return { imageBase64: encoded.base64, mimeType: mimeType.data };
}
