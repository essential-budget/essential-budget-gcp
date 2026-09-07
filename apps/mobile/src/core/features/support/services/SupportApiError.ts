import {
  readSupportEnvelope,
  supportUserMessage,
  type SupportErrorCode,
  type SupportEnvelope,
} from '../supportErrors';
import { SUPPORT_STRINGS } from '../supportStrings';

/**
 * A refusal from `/api/support/*`, typed (support modal A2, S13, decision 3).
 *
 * `message` is the R13 user text, so a caller that throws it through
 * `useApiRequest.requestOrThrow` (the modal's save) shows the right words:
 * the shared sanitizer keeps a plain `Error`'s message and this class
 * deliberately carries no `response` property, which is the shape the
 * sanitizer would rewrite. `retryAfterSeconds` and `ticketId` survive here
 * because the service reads the envelope itself.
 */
export class SupportApiError extends Error {
  readonly status: number;
  readonly code: SupportErrorCode;
  readonly retryAfterSeconds?: number;
  readonly ticketId?: string;

  constructor(status: number, envelope: SupportEnvelope, message?: string) {
    super(message ?? supportUserMessage(envelope));
    this.name = 'SupportApiError';
    this.status = status;
    this.code = envelope.code;
    if (envelope.retryAfterSeconds !== undefined) {
      this.retryAfterSeconds = envelope.retryAfterSeconds;
    }
    if (envelope.ticketId !== undefined) this.ticketId = envelope.ticketId;
  }

  /** Any 403 from the support API means the flag is off (S8, R12). */
  get isGateOff(): boolean {
    return this.status === 403;
  }

  /** The thread does not exist for this caller (R10's not-found state). */
  get isNotFound(): boolean {
    return this.code === 'NOT_FOUND';
  }

  /** The ticket is closed (R10's closed notice). */
  get isClosed(): boolean {
    return this.code === 'TICKET_CLOSED';
  }

  get isRateLimited(): boolean {
    return this.code === 'RATE_LIMITED';
  }

  /** The error for a non-2xx response, from its envelope (a non-JSON body reads as empty). */
  static async fromResponse(response: Response): Promise<SupportApiError> {
    let body: unknown = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }
    return new SupportApiError(
      response.status,
      readSupportEnvelope(response.status, body),
    );
  }

  /** A 2xx whose body did not match the shared schema. */
  static badResponse(status: number): SupportApiError {
    return new SupportApiError(status, { code: 'UNKNOWN' });
  }

  /** A thrown fetch failure (network, timeout, abort) as a support error; a support error passes through. */
  static fromUnknown(error: unknown): SupportApiError {
    if (error instanceof SupportApiError) return error;
    return new SupportApiError(
      0,
      { code: 'NETWORK' },
      SUPPORT_STRINGS.errors.generic,
    );
  }
}
