import type { ZodType } from 'zod';
import {
  CreateMessageResponseSchema,
  SupportProfileSchema,
  TicketListSchema,
  TicketWithThreadSchema,
  UploadAttachmentResponseSchema,
  type CreateMessage,
  type CreateMessageResponse,
  type CreateTicket,
  type SupportProfile,
  type TicketList,
  type TicketWithThread,
  type UploadAttachment,
  type UploadAttachmentResponse,
} from '@my-eb-app/shared/schemas/support';
import {
  fetchWithAuth,
  type FetchWithAuthOptions,
} from '@/services/api/fetchWithAuth';
import type { ApiCallOptions } from '@/core/hooks/useApiRequest';
import { SupportApiError } from './SupportApiError';

/**
 * The client of `/api/support` (support modal A2, S13; ground truth §1).
 *
 * A singleton over `fetchWithAuth`, not `ApiClient`: the shared
 * `ApiErrorHandler.sanitize` drops `retryAfterSeconds` and `ticketId` and
 * (outside 403 and 410) the server's code, so every refusal is read here
 * into a `SupportApiError` whose `message` is already the R13 text. Every
 * 2xx body is parsed with the shared schema before a caller sees it.
 *
 * `addMessage` answers a result union rather than throwing: the thread
 * page calls it through `useApiRequest.request`, which sanitizes a thrown
 * error, and a 409 must reach the page as "closed" with its `ticketId`.
 *
 * The correlation id a `useApiRequest` caller passes (`opts`) rides on the
 * request; support publishes no SSE, so nothing awaits it.
 */

const BASE = '/api/support';

/** S5: the upload's own timeout (a 1.5 MB base64 body on a slow link). */
export const SUPPORT_UPLOAD_TIMEOUT_MS = 30_000;

export type AddMessageResult =
  | { ok: true; response: CreateMessageResponse }
  | {
      ok: false;
      reason: 'closed' | 'rate_limited' | 'error';
      error: SupportApiError;
    };

function ticketPath(ticketId: string): string {
  return `${BASE}/tickets/${encodeURIComponent(ticketId)}`;
}

export class SupportApiService {
  private static instance: SupportApiService | undefined;

  private constructor() {}

  static getInstance(): SupportApiService {
    if (!SupportApiService.instance) {
      SupportApiService.instance = new SupportApiService();
    }
    return SupportApiService.instance;
  }

  /** `POST /tickets` -> the new ticket with its opening message (201). */
  createTicket(
    body: CreateTicket,
    opts: ApiCallOptions = {},
  ): Promise<TicketWithThread> {
    return this.requestJson(`${BASE}/tickets`, TicketWithThreadSchema, {
      method: 'POST',
      body: JSON.stringify(body),
      correlationId: opts.correlationId,
    });
  }

  /** `GET /tickets` -> the caller's tickets, newest first. */
  listTickets(): Promise<TicketList> {
    return this.requestJson(`${BASE}/tickets`, TicketListSchema, {
      method: 'GET',
    });
  }

  /** `GET /tickets/:id` -> the thread (public messages only). */
  getTicket(ticketId: string): Promise<TicketWithThread> {
    return this.requestJson(ticketPath(ticketId), TicketWithThreadSchema, {
      method: 'GET',
    });
  }

  /** `POST /tickets/:id/messages` -> the reply, or why it was refused. */
  async addMessage(
    ticketId: string,
    body: CreateMessage,
    opts: ApiCallOptions = {},
  ): Promise<AddMessageResult> {
    try {
      const response = await this.requestJson(
        `${ticketPath(ticketId)}/messages`,
        CreateMessageResponseSchema,
        {
          method: 'POST',
          body: JSON.stringify(body),
          correlationId: opts.correlationId,
        },
      );
      return { ok: true, response };
    } catch (error) {
      const supportError = SupportApiError.fromUnknown(error);
      return {
        ok: false,
        reason: supportError.isClosed
          ? 'closed'
          : supportError.isRateLimited
            ? 'rate_limited'
            : 'error',
        error: supportError,
      };
    }
  }

  /** `POST /attachments` (base64, 30 s) -> the id to ride on a create or reply. */
  uploadAttachment(body: UploadAttachment): Promise<UploadAttachmentResponse> {
    return this.requestJson(
      `${BASE}/attachments`,
      UploadAttachmentResponseSchema,
      {
        method: 'POST',
        body: JSON.stringify(body),
        timeoutMs: SUPPORT_UPLOAD_TIMEOUT_MS,
      },
    );
  }

  /** `GET /profile` -> the latest name the caller gave (null when none). */
  getProfile(): Promise<SupportProfile> {
    return this.requestJson(`${BASE}/profile`, SupportProfileSchema, {
      method: 'GET',
    });
  }

  /**
   * `GET /tickets/:id/attachments/:aid` -> the bytes (S7). The bearer rides
   * on the request, so the caller turns the blob into an object URL and
   * revokes it; an `<img src>` of the API path would carry no token.
   */
  async fetchAttachmentBlob(
    ticketId: string,
    attachmentId: string,
  ): Promise<Blob> {
    const response = await this.send(
      `${ticketPath(ticketId)}/attachments/${encodeURIComponent(attachmentId)}`,
      { method: 'GET' },
    );
    return response.blob();
  }

  /** A request whose 2xx body must match `schema`. */
  private async requestJson<T>(
    path: string,
    schema: ZodType<T>,
    init: FetchWithAuthOptions,
  ): Promise<T> {
    const response = await this.send(path, init);
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw SupportApiError.badResponse(response.status);
    }
    const parsed = schema.safeParse(body);
    if (!parsed.success) throw SupportApiError.badResponse(response.status);
    return parsed.data;
  }

  /** The one place a response becomes an error: any non-2xx, or a thrown fetch. */
  private async send(
    path: string,
    init: FetchWithAuthOptions,
  ): Promise<Response> {
    let response: Response;
    try {
      response = await fetchWithAuth(path, init);
    } catch (error) {
      throw SupportApiError.fromUnknown(error);
    }
    if (!response.ok) throw await SupportApiError.fromResponse(response);
    return response;
  }
}

export const supportApiService = SupportApiService.getInstance();
