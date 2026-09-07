/**
 * prepareSupportImage (support modal A2, R7): the four accepted types, the two
 * cap paths (jpeg/png/webp re-encoded, heic refused) and the refusals.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  SUPPORT_ATTACHMENT_BASE64_MAX,
  SUPPORT_ATTACHMENT_BYTES_MAX,
} from '@my-eb-app/shared/schemas/support';

const { mockEncode } = vi.hoisted(() => ({ mockEncode: vi.fn() }));
vi.mock('@/features/receipts/utils/encodeJpeg', () => ({
  encodeDownscaledJpeg: mockEncode,
}));

import {
  isOverAttachmentCap,
  prepareSupportImage,
  SUPPORT_ATTACHMENT_ACCEPT,
  SUPPORT_SCREENSHOT_JPEG_QUALITY,
  SUPPORT_SCREENSHOT_MAX_DIMENSION,
  SupportImageRejectedError,
} from './prepareSupportImage';
import { SUPPORT_STRINGS } from '../supportStrings';

const SMALL = 'abc';
/** Enough bytes to exceed the 1.5 MB cap once base64-encoded. */
const OVER_CAP_BYTES = SUPPORT_ATTACHMENT_BYTES_MAX + 1000;

function file(type: string, bytes: number | string = SMALL): File {
  const content =
    typeof bytes === 'string' ? bytes : new Uint8Array(bytes).fill(65);
  return new File([content], 'shot', { type });
}

beforeEach(() => {
  mockEncode.mockReset();
});

describe('SUPPORT_ATTACHMENT_ACCEPT (R7)', () => {
  it('is exactly the four server-side image types, no PDF', () => {
    expect(SUPPORT_ATTACHMENT_ACCEPT).toBe(
      'image/jpeg,image/png,image/webp,image/heic',
    );
  });
});

describe('isOverAttachmentCap', () => {
  it('is false under both caps and true over either', () => {
    expect(isOverAttachmentCap('AAAA')).toBe(false);
    expect(isOverAttachmentCap('A'.repeat(SUPPORT_ATTACHMENT_BASE64_MAX))).toBe(
      false,
    );
    expect(
      isOverAttachmentCap('A'.repeat(SUPPORT_ATTACHMENT_BASE64_MAX + 4)),
    ).toBe(true);
  });
});

describe('prepareSupportImage', () => {
  it('returns a small accepted image as its own base64 without re-encoding', async () => {
    const body = await prepareSupportImage(file('image/png'));
    expect(body).toEqual({ imageBase64: btoa(SMALL), mimeType: 'image/png' });
    expect(mockEncode).not.toHaveBeenCalled();
  });

  it.each(['image/jpeg', 'image/webp', 'image/heic'])(
    'accepts %s under the cap as is',
    async (type) => {
      const body = await prepareSupportImage(file(type));
      expect(body.mimeType).toBe(type);
      expect(body.imageBase64).toBe(btoa(SMALL));
    },
  );

  it('refuses a type outside the four with the R13 attachment line', async () => {
    await expect(
      prepareSupportImage(file('application/pdf')),
    ).rejects.toBeInstanceOf(SupportImageRejectedError);
    await expect(prepareSupportImage(file('image/gif'))).rejects.toThrow(
      SUPPORT_STRINGS.errors.attachmentInvalid,
    );
    expect(mockEncode).not.toHaveBeenCalled();
  });

  it('refuses an empty file', async () => {
    await expect(
      prepareSupportImage(file('image/png', '')),
    ).rejects.toBeInstanceOf(SupportImageRejectedError);
  });

  it('re-encodes a jpeg/png/webp over the cap through encodeDownscaledJpeg (1600, 0.85, colour kept)', async () => {
    mockEncode.mockResolvedValue({ base64: 'ENCODED', mimeType: 'image/jpeg' });
    const body = await prepareSupportImage(file('image/png', OVER_CAP_BYTES));
    expect(mockEncode).toHaveBeenCalledTimes(1);
    const [base64, mime, maxDim, quality, grayscale] = mockEncode.mock.calls[0];
    expect(base64.length).toBeGreaterThan(SUPPORT_ATTACHMENT_BASE64_MAX);
    expect(mime).toBe('image/png');
    expect(maxDim).toBe(SUPPORT_SCREENSHOT_MAX_DIMENSION);
    expect(maxDim).toBe(1600);
    expect(quality).toBe(SUPPORT_SCREENSHOT_JPEG_QUALITY);
    expect(quality).toBe(0.85);
    expect(grayscale).toBe(false);
    expect(body).toEqual({ imageBase64: 'ENCODED', mimeType: 'image/jpeg' });
  });

  it('refuses a heic over the cap without trying to re-encode it', async () => {
    await expect(
      prepareSupportImage(file('image/heic', OVER_CAP_BYTES)),
    ).rejects.toBeInstanceOf(SupportImageRejectedError);
    expect(mockEncode).not.toHaveBeenCalled();
  });

  it('refuses an image that is still over the cap after re-encoding', async () => {
    mockEncode.mockResolvedValue({
      base64: 'A'.repeat(SUPPORT_ATTACHMENT_BASE64_MAX + 4),
      mimeType: 'image/jpeg',
    });
    await expect(
      prepareSupportImage(file('image/jpeg', OVER_CAP_BYTES)),
    ).rejects.toBeInstanceOf(SupportImageRejectedError);
  });

  it('refuses an image the browser could not re-encode', async () => {
    mockEncode.mockRejectedValue(new Error('Canvas unavailable'));
    await expect(
      prepareSupportImage(file('image/webp', OVER_CAP_BYTES)),
    ).rejects.toBeInstanceOf(SupportImageRejectedError);
  });

  it('refuses a re-encode that answered with a type the server does not take', async () => {
    mockEncode.mockResolvedValue({ base64: 'X', mimeType: 'image/bmp' });
    await expect(
      prepareSupportImage(file('image/jpeg', OVER_CAP_BYTES)),
    ).rejects.toBeInstanceOf(SupportImageRejectedError);
  });
});
