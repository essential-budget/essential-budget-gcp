import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  SUPPORT_ATTACHMENTS_MAX,
  type UploadAttachment,
} from '@my-eb-app/shared/schemas/support';
import { openFilePicker } from '@/core/utils/openFilePicker';
import { supportApiService } from '../services/SupportApiService';
import { SupportApiError } from '../services/SupportApiError';
import {
  prepareSupportImage,
  SUPPORT_ATTACHMENT_ACCEPT,
} from '../utils/prepareSupportImage';
import { SUPPORT_STRINGS } from '../supportStrings';

/**
 * The screenshots a message carries, from pick to id (support modal A2, R7 /
 * S5 / R13). Shared by the modal and, in C.2, the thread composer.
 *
 * Each pick uploads at once (`POST /attachments`, 30 s), outside the form's
 * save, and shows as a thumbnail with its own state. At most three: the
 * picker is not opened at three, and a multi-select is trimmed to the free
 * slots. A file the client refuses (type, cap) is a thumbnail in the error
 * state with the R13 attachment line and no retry; an upload the server
 * refuses for the image (`ATTACHMENT_INVALID`, `ATTACHMENT_REJECTED`) is the
 * same; any other failure (storage, network, timeout) keeps the body and
 * offers Retry. `attachmentIds` is what rides on the create or reply.
 */
export type SupportAttachmentDraftStatus = 'uploading' | 'ready' | 'error';

export interface SupportAttachmentDraft {
  localId: string;
  /** A data URL of the bytes that were (or would be) uploaded. */
  previewUrl: string | null;
  status: SupportAttachmentDraftStatus;
  attachmentId: string | null;
  /** The R13 line, in the error state. */
  errorMessage: string | null;
  /** Retry is offered only while the upload body is still usable. */
  canRetry: boolean;
}

export interface UseSupportAttachmentsResult {
  drafts: SupportAttachmentDraft[];
  canAddMore: boolean;
  isUploading: boolean;
  /** The ids of every uploaded screenshot, in pick order. */
  attachmentIds: string[];
  pick: () => Promise<void>;
  remove: (localId: string) => void;
  retry: (localId: string) => Promise<void>;
  reset: () => void;
}

/** Server codes that say the image itself is unusable: no retry (R13). */
const IMAGE_REFUSAL_CODES: ReadonlySet<string> = new Set([
  'ATTACHMENT_INVALID',
  'ATTACHMENT_REJECTED',
  'INVALID_INPUT',
]);

let nextLocalId = 0;

export function useSupportAttachments(): UseSupportAttachmentsResult {
  const [drafts, setDrafts] = useState<SupportAttachmentDraft[]>([]);
  /** The upload bodies, by local id, kept out of state (they are large). */
  const bodies = useRef(new Map<string, UploadAttachment>());
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const patch = useCallback(
    (localId: string, update: Partial<SupportAttachmentDraft>) => {
      if (!mounted.current) return;
      setDrafts((current) =>
        current.map((d) => (d.localId === localId ? { ...d, ...update } : d)),
      );
    },
    [],
  );

  const upload = useCallback(
    async (localId: string) => {
      const body = bodies.current.get(localId);
      if (!body) return;
      patch(localId, { status: 'uploading', errorMessage: null });
      try {
        const { attachmentId } = await supportApiService.uploadAttachment(body);
        patch(localId, { status: 'ready', attachmentId, canRetry: false });
      } catch (thrown) {
        const error = SupportApiError.fromUnknown(thrown);
        const refused = IMAGE_REFUSAL_CODES.has(error.code);
        if (refused) bodies.current.delete(localId);
        patch(localId, {
          status: 'error',
          errorMessage: error.message,
          canRetry: !refused,
        });
      }
    },
    [patch],
  );

  const add = useCallback(
    async (file: File) => {
      const localId = `support-attachment-${++nextLocalId}`;
      setDrafts((current) => [
        ...current,
        {
          localId,
          previewUrl: null,
          status: 'uploading',
          attachmentId: null,
          errorMessage: null,
          canRetry: false,
        },
      ]);
      let body: UploadAttachment;
      try {
        body = await prepareSupportImage(file);
      } catch {
        // Refused by type or cap, or unreadable: the R13 attachment line, no retry.
        patch(localId, {
          status: 'error',
          errorMessage: SUPPORT_STRINGS.errors.attachmentInvalid,
        });
        return;
      }
      bodies.current.set(localId, body);
      patch(localId, {
        previewUrl: `data:${body.mimeType};base64,${body.imageBase64}`,
      });
      await upload(localId);
    },
    [patch, upload],
  );

  const pick = useCallback(async () => {
    const remaining = SUPPORT_ATTACHMENTS_MAX - drafts.length;
    if (remaining <= 0) return;
    const files = await openFilePicker({
      accept: SUPPORT_ATTACHMENT_ACCEPT,
      multiple: true,
    });
    await Promise.all(files.slice(0, remaining).map(add));
  }, [drafts.length, add]);

  const remove = useCallback((localId: string) => {
    bodies.current.delete(localId);
    setDrafts((current) => current.filter((d) => d.localId !== localId));
  }, []);

  const retry = useCallback(
    async (localId: string) => {
      await upload(localId);
    },
    [upload],
  );

  const reset = useCallback(() => {
    bodies.current.clear();
    setDrafts([]);
  }, []);

  const attachmentIds = useMemo(
    () =>
      drafts.flatMap((d) =>
        d.status === 'ready' && d.attachmentId ? [d.attachmentId] : [],
      ),
    [drafts],
  );

  return {
    drafts,
    canAddMore: drafts.length < SUPPORT_ATTACHMENTS_MAX,
    isUploading: drafts.some((d) => d.status === 'uploading'),
    attachmentIds,
    pick,
    remove,
    retry,
    reset,
  };
}
