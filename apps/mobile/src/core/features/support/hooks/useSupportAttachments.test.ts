/**
 * useSupportAttachments (support modal A2, R7 / S5 / R13): pick -> upload at
 * once -> a thumbnail with its own state; three at most; the R13 lines per
 * refusal; Retry only when the body is still usable.
 */
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockOpenFilePicker, mockPrepare, mockUpload } = vi.hoisted(() => ({
  mockOpenFilePicker: vi.fn(),
  mockPrepare: vi.fn(),
  mockUpload: vi.fn(),
}));

vi.mock('@/core/utils/openFilePicker', () => ({
  openFilePicker: mockOpenFilePicker,
}));
vi.mock('../utils/prepareSupportImage', () => ({
  prepareSupportImage: mockPrepare,
  SUPPORT_ATTACHMENT_ACCEPT: 'image/jpeg,image/png,image/webp,image/heic',
}));
vi.mock('../services/SupportApiService', () => ({
  supportApiService: { uploadAttachment: mockUpload },
}));

import { useSupportAttachments } from './useSupportAttachments';
import { SupportApiError } from '../services/SupportApiError';
import { SUPPORT_STRINGS } from '../supportStrings';

const png = (name = 'a.png') => new File(['x'], name, { type: 'image/png' });
const body = (n: number) => ({ imageBase64: `B${n}`, mimeType: 'image/png' });
const uploaded = (id: string) => ({
  attachmentId: id,
  mime: 'image/png',
  sizeBytes: 10,
});

/** A promise the test resolves or rejects by hand. */
function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  mockOpenFilePicker.mockReset();
  mockPrepare.mockReset();
  mockUpload.mockReset();
});

describe('useSupportAttachments', () => {
  it('starts empty, can add, and carries no ids', () => {
    const { result } = renderHook(() => useSupportAttachments());
    expect(result.current.drafts).toEqual([]);
    expect(result.current.canAddMore).toBe(true);
    expect(result.current.isUploading).toBe(false);
    expect(result.current.attachmentIds).toEqual([]);
  });

  it('opens the picker with the four image types and multi-select, uploads each pick at once, and lists the ids in pick order', async () => {
    mockOpenFilePicker.mockResolvedValue([png('1.png'), png('2.png')]);
    mockPrepare.mockResolvedValueOnce(body(1)).mockResolvedValueOnce(body(2));
    mockUpload
      .mockResolvedValueOnce(uploaded('id-1'))
      .mockResolvedValueOnce(uploaded('id-2'));
    const { result } = renderHook(() => useSupportAttachments());

    await act(async () => {
      await result.current.pick();
    });

    expect(mockOpenFilePicker).toHaveBeenCalledWith({
      accept: 'image/jpeg,image/png,image/webp,image/heic',
      multiple: true,
    });
    expect(mockUpload).toHaveBeenCalledTimes(2);
    expect(mockUpload).toHaveBeenNthCalledWith(1, body(1));
    expect(mockUpload).toHaveBeenNthCalledWith(2, body(2));
    expect(result.current.drafts.map((d) => d.status)).toEqual([
      'ready',
      'ready',
    ]);
    expect(result.current.drafts[0].previewUrl).toBe(
      'data:image/png;base64,B1',
    );
    expect(result.current.attachmentIds).toEqual(['id-1', 'id-2']);
    expect(result.current.isUploading).toBe(false);
  });

  it('is uploading (no preview yet) between the pick and the answer', async () => {
    const upload = deferred<ReturnType<typeof uploaded>>();
    mockOpenFilePicker.mockResolvedValue([png()]);
    mockPrepare.mockResolvedValue(body(1));
    mockUpload.mockReturnValue(upload.promise);
    const { result } = renderHook(() => useSupportAttachments());

    let picking: Promise<void>;
    act(() => {
      picking = result.current.pick();
    });
    await waitFor(() => expect(mockUpload).toHaveBeenCalledTimes(1));
    expect(result.current.isUploading).toBe(true);
    expect(result.current.drafts[0].status).toBe('uploading');
    expect(result.current.attachmentIds).toEqual([]);

    await act(async () => {
      upload.resolve(uploaded('id-1'));
      await picking;
    });
    expect(result.current.isUploading).toBe(false);
    expect(result.current.attachmentIds).toEqual(['id-1']);
  });

  it('never opens the picker at three, and trims a multi-select to the free slots (R7: a 4th is refused)', async () => {
    mockOpenFilePicker.mockResolvedValue([
      png('1.png'),
      png('2.png'),
      png('3.png'),
      png('4.png'),
    ]);
    mockPrepare.mockImplementation(async (f: File) => body(Number(f.name[0])));
    mockUpload.mockImplementation(async (b: { imageBase64: string }) =>
      uploaded(`id-${b.imageBase64}`),
    );
    const { result } = renderHook(() => useSupportAttachments());

    await act(async () => {
      await result.current.pick();
    });
    expect(result.current.drafts).toHaveLength(3);
    expect(mockUpload).toHaveBeenCalledTimes(3);
    expect(result.current.canAddMore).toBe(false);

    await act(async () => {
      await result.current.pick();
    });
    expect(mockOpenFilePicker).toHaveBeenCalledTimes(1);
    expect(result.current.drafts).toHaveLength(3);
  });

  it('shows the R13 attachment line, no retry, for a file the client refuses', async () => {
    mockOpenFilePicker.mockResolvedValue([png()]);
    mockPrepare.mockRejectedValue(new Error('refused'));
    const { result } = renderHook(() => useSupportAttachments());

    await act(async () => {
      await result.current.pick();
    });
    expect(mockUpload).not.toHaveBeenCalled();
    expect(result.current.drafts[0]).toMatchObject({
      status: 'error',
      errorMessage: SUPPORT_STRINGS.errors.attachmentInvalid,
      canRetry: false,
      attachmentId: null,
    });
    expect(result.current.attachmentIds).toEqual([]);
  });

  it.each(['ATTACHMENT_INVALID', 'ATTACHMENT_REJECTED'] as const)(
    'a 400 %s from the server is the attachment line on the thumbnail with no retry',
    async (code) => {
      mockOpenFilePicker.mockResolvedValue([png()]);
      mockPrepare.mockResolvedValue(body(1));
      mockUpload.mockRejectedValue(new SupportApiError(400, { code }));
      const { result } = renderHook(() => useSupportAttachments());

      await act(async () => {
        await result.current.pick();
      });
      expect(result.current.drafts[0]).toMatchObject({
        status: 'error',
        errorMessage: SUPPORT_STRINGS.errors.attachmentInvalid,
        canRetry: false,
      });

      // Retry on a refused image is a no-op: the body was dropped.
      await act(async () => {
        await result.current.retry(result.current.drafts[0].localId);
      });
      expect(mockUpload).toHaveBeenCalledTimes(1);
    },
  );

  it('a 502 STORAGE_UNAVAILABLE is "Upload failed. Try again." with Retry, and the retry re-sends the same body', async () => {
    mockOpenFilePicker.mockResolvedValue([png()]);
    mockPrepare.mockResolvedValue(body(1));
    mockUpload
      .mockRejectedValueOnce(
        new SupportApiError(502, { code: 'STORAGE_UNAVAILABLE' }),
      )
      .mockResolvedValueOnce(uploaded('id-1'));
    const { result } = renderHook(() => useSupportAttachments());

    await act(async () => {
      await result.current.pick();
    });
    expect(result.current.drafts[0]).toMatchObject({
      status: 'error',
      errorMessage: SUPPORT_STRINGS.errors.uploadFailed,
      canRetry: true,
    });

    await act(async () => {
      await result.current.retry(result.current.drafts[0].localId);
    });
    expect(mockUpload).toHaveBeenCalledTimes(2);
    expect(mockUpload).toHaveBeenNthCalledWith(2, body(1));
    expect(result.current.drafts[0]).toMatchObject({
      status: 'ready',
      attachmentId: 'id-1',
      errorMessage: null,
    });
    expect(result.current.attachmentIds).toEqual(['id-1']);
  });

  it('a thrown fetch (network, timeout) keeps Retry with the generic line', async () => {
    mockOpenFilePicker.mockResolvedValue([png()]);
    mockPrepare.mockResolvedValue(body(1));
    mockUpload.mockRejectedValue(new Error('timeout'));
    const { result } = renderHook(() => useSupportAttachments());

    await act(async () => {
      await result.current.pick();
    });
    expect(result.current.drafts[0]).toMatchObject({
      status: 'error',
      errorMessage: SUPPORT_STRINGS.errors.generic,
      canRetry: true,
    });
  });

  it('remove drops a thumbnail and its id; reset drops everything', async () => {
    mockOpenFilePicker.mockResolvedValue([png('1.png'), png('2.png')]);
    mockPrepare.mockResolvedValueOnce(body(1)).mockResolvedValueOnce(body(2));
    mockUpload
      .mockResolvedValueOnce(uploaded('id-1'))
      .mockResolvedValueOnce(uploaded('id-2'));
    const { result } = renderHook(() => useSupportAttachments());
    await act(async () => {
      await result.current.pick();
    });

    act(() => {
      result.current.remove(result.current.drafts[0].localId);
    });
    expect(result.current.drafts).toHaveLength(1);
    expect(result.current.attachmentIds).toEqual(['id-2']);
    expect(result.current.canAddMore).toBe(true);

    act(() => {
      result.current.reset();
    });
    expect(result.current.drafts).toEqual([]);
    expect(result.current.attachmentIds).toEqual([]);
  });

  it('sets nothing after unmount when an upload answers late', async () => {
    const upload = deferred<ReturnType<typeof uploaded>>();
    mockOpenFilePicker.mockResolvedValue([png()]);
    mockPrepare.mockResolvedValue(body(1));
    mockUpload.mockReturnValue(upload.promise);
    const { result, unmount } = renderHook(() => useSupportAttachments());

    let picking: Promise<void>;
    act(() => {
      picking = result.current.pick();
    });
    await waitFor(() => expect(mockUpload).toHaveBeenCalledTimes(1));
    unmount();
    await act(async () => {
      upload.resolve(uploaded('id-1'));
      await picking;
    });
    // No React "update on an unmounted component" and no thrown error: the
    // late answer was dropped by the mounted guard.
    expect(mockUpload).toHaveBeenCalledTimes(1);
  });
});
