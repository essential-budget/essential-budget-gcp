import { z } from 'zod';
import {
  CreateMacroSchema,
  MacroListSchema,
  MacroResponseSchema,
  PatchMacroSchema,
  PatchTicketResponseSchema,
  PatchTicketSchema,
  QueuePageSchema,
  QueueQuerySchema,
  StaffMessageResponseSchema,
  StaffMessageSchema,
  StaffThreadSchema,
  type CreateMacro,
  type Macro,
  type MacroList,
  type PatchMacro,
  type PatchTicket,
  type PatchTicketResponse,
  type QueuePage,
  type QueueQuery,
  type StaffMessage,
  type StaffMessageResponse,
  type StaffThread,
} from '@my-eb-app/admin-shared';
import { toRefusal, type Refusal } from '@/app/(app)/support/strings';
import { proxyFetch, proxyFetchBlob } from '@/lib/proxy-client';

/**
 * The support module's data layer (slice plan representation decision 9):
 * one function per staff route, each going out through the app's own proxy,
 * each parsing what comes back with the shared `@my-eb-app/admin-shared`
 * schema, and each answering the same result union. A component never sees
 * a status code, a raw body, or a `fetch` rejection: it sees `data` or a
 * `Refusal` that already carries the words to show (`support/strings.ts`
 * owns the mapping, so the queue and the thread cannot word the same
 * refusal differently).
 *
 * DOUBLE VALIDATION, the house rule: every request body and query is parsed
 * with the SAME schema the backend validates it with before the request
 * leaves the browser, so a malformed write is refused here and never
 * reaches SQL. The backend's Zod validator is still the authority; this is
 * the near half of the pair.
 *
 * A RESPONSE THAT DOES NOT PARSE IS A REFUSAL, not data. The alternative -
 * casting the body to the type - is how an admin app renders `undefined`
 * into a staff member's screen after a backend deploy changes a field.
 */

/** The whole staff API lives under this path; the proxy allowlist covers `api/admin/`. */
const BASE = 'api/admin/support';

/** Every call answers this: the parsed body, or a refusal with its words. */
export type ApiResult<T> =
  | { ok: true; data: T }
  | { ok: false; refusal: Refusal };

/** The refusal envelope every layer uses: `{ error, code }` (`support-errors.ts`). */
const RefusalBodySchema = z.object({ code: z.string() });

/** The `code` a refusal body carried, or null when it carried none. */
function refusalCode(json: unknown): string | null {
  const parsed = RefusalBodySchema.safeParse(json);
  return parsed.success ? parsed.data.code : null;
}

/** One path segment, safe to place in a URL whatever the id turns out to be. */
function segment(value: string): string {
  return encodeURIComponent(value);
}

/** A request that never left the browser (`fetch` rejected). */
const networkRefusal = (): Refusal => toRefusal('NETWORK_FAILED', 0);

/** A body this app cannot read: a shape mismatch, not a server refusal. */
const badResponseRefusal = (status: number): Refusal =>
  toRefusal('BAD_RESPONSE', status);

/** A body or query this app refused to send. */
const invalidInputRefusal = (): Refusal => toRefusal('INVALID_INPUT', 0);

/** The JSON body of a write, validated against its own schema before sending. */
function jsonBody(body: unknown): RequestInit {
  return {
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  };
}

/**
 * One proxied call: the transport and the status check, so no route
 * function repeats them. A rejected `fetch` and an HTTP refusal come back
 * as the same `Refusal`; a success carries the body, still unparsed.
 */
async function send(
  path: string,
  init?: RequestInit,
): Promise<
  { ok: true; status: number; json: unknown } | { ok: false; refusal: Refusal }
> {
  let response;
  try {
    response = await proxyFetch(path, init);
  } catch {
    return { ok: false, refusal: networkRefusal() };
  }
  if (response.status >= 400) {
    return {
      ok: false,
      refusal: toRefusal(refusalCode(response.json), response.status),
    };
  }
  return { ok: true, status: response.status, json: response.json };
}

/** `send` for a route that answers a body, parsed with its schema. */
async function callJson<T>(
  path: string,
  schema: z.ZodType<T>,
  init?: RequestInit,
): Promise<ApiResult<T>> {
  const response = await send(path, init);
  if (!response.ok) return response;
  const parsed = schema.safeParse(response.json);
  return parsed.success
    ? { ok: true, data: parsed.data }
    : { ok: false, refusal: badResponseRefusal(response.status) };
}

/** `send` for a route that answers no content (`204`); there is nothing to parse. */
async function callNoContent(
  path: string,
  init?: RequestInit,
): Promise<ApiResult<null>> {
  const response = await send(path, init);
  return response.ok ? { ok: true, data: null } : response;
}

/**
 * A write whose body is validated with `schema` before it is sent. An
 * invalid body never reaches the network.
 */
async function write<TBody, TResult>(
  path: string,
  method: 'POST' | 'PATCH',
  bodySchema: z.ZodType<TBody>,
  body: unknown,
  responseSchema: z.ZodType<TResult>,
): Promise<ApiResult<TResult>> {
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) return { ok: false, refusal: invalidInputRefusal() };
  return callJson(path, responseSchema, {
    method,
    ...jsonBody(parsed.data),
  });
}

// ---------------------------------------------------------------------------
// Tickets
// ---------------------------------------------------------------------------

/**
 * `GET /tickets`: one page of the queue, newest first. A filter that is not
 * set is left OUT of the query string rather than sent empty, and the
 * cursor is the caller's to carry or drop - a filter change must start a
 * new page, or the operator silently reads the wrong one.
 */
export async function listTickets(
  query: QueueQuery = {},
): Promise<ApiResult<QueuePage>> {
  const parsed = QueueQuerySchema.safeParse(query);
  if (!parsed.success) return { ok: false, refusal: invalidInputRefusal() };
  const search = new URLSearchParams();
  if (parsed.data.status) search.set('status', parsed.data.status);
  if (parsed.data.category) search.set('category', parsed.data.category);
  if (parsed.data.cursor) search.set('cursor', parsed.data.cursor);
  const suffix = search.size > 0 ? `?${search.toString()}` : '';
  return callJson(`${BASE}/tickets${suffix}`, QueuePageSchema);
}

/** `GET /tickets/:id`: the whole thread, capsule included, in one request (S6). */
export async function getTicket(
  ticketId: string,
): Promise<ApiResult<StaffThread>> {
  return callJson(`${BASE}/tickets/${segment(ticketId)}`, StaffThreadSchema);
}

/** `POST /tickets/:id/messages`: a public reply or an internal note. */
export async function postMessage(
  ticketId: string,
  message: StaffMessage,
): Promise<ApiResult<StaffMessageResponse>> {
  return write(
    `${BASE}/tickets/${segment(ticketId)}/messages`,
    'POST',
    StaffMessageSchema,
    message,
    StaffMessageResponseSchema,
  );
}

/** `PATCH /tickets/:id`: the staff-editable fields, only the changed ones. */
export async function patchTicket(
  ticketId: string,
  patch: PatchTicket,
): Promise<ApiResult<PatchTicketResponse>> {
  return write(
    `${BASE}/tickets/${segment(ticketId)}`,
    'PATCH',
    PatchTicketSchema,
    patch,
    PatchTicketResponseSchema,
  );
}

// ---------------------------------------------------------------------------
// Macros
// ---------------------------------------------------------------------------

/**
 * `GET /macros`: the whole library in one call. The composer filters it
 * client-side by the ticket's category plus the global (null-category)
 * macros, so picking one costs no request (S4, S6).
 */
export async function listMacros(): Promise<ApiResult<MacroList>> {
  return callJson(`${BASE}/macros`, MacroListSchema);
}

/** `POST /macros`: a new canned reply. */
export async function createMacro(
  macro: CreateMacro,
): Promise<ApiResult<Macro>> {
  const result = await write(
    `${BASE}/macros`,
    'POST',
    CreateMacroSchema,
    macro,
    MacroResponseSchema,
  );
  return result.ok ? { ok: true, data: result.data.macro } : result;
}

/** `PATCH /macros/:id`: an edit; `category: null` makes a macro global. */
export async function patchMacro(
  macroId: string,
  patch: PatchMacro,
): Promise<ApiResult<Macro>> {
  const result = await write(
    `${BASE}/macros/${segment(macroId)}`,
    'PATCH',
    PatchMacroSchema,
    patch,
    MacroResponseSchema,
  );
  return result.ok ? { ok: true, data: result.data.macro } : result;
}

/** `DELETE /macros/:id`: answers `204`, so there is no body to parse. */
export async function deleteMacro(macroId: string): Promise<ApiResult<null>> {
  return callNoContent(`${BASE}/macros/${segment(macroId)}`, {
    method: 'DELETE',
  });
}

// ---------------------------------------------------------------------------
// Attachments
// ---------------------------------------------------------------------------

/**
 * `GET /tickets/:id/attachments/:aid`: the bytes, through the proxy
 * (representation decision 7). The caller turns the `Blob` into an object
 * URL and revokes it; the backend's object path never reaches the browser.
 *
 * A refusal here is worded from its STATUS, not its code: a binary reader
 * does not read the error body, and re-fetching it to name the code would
 * double every failed image request. That is the whole cost of the
 * code-first mapper not applying to this one route, and it is bounded: an
 * attachment failure renders a placeholder (R7), never a call to action.
 */
export async function fetchAttachment(
  ticketId: string,
  attachmentId: string,
): Promise<ApiResult<Blob>> {
  const path = `${BASE}/tickets/${segment(ticketId)}/attachments/${segment(
    attachmentId,
  )}`;
  let response;
  try {
    response = await proxyFetchBlob(path);
  } catch {
    return { ok: false, refusal: networkRefusal() };
  }
  if (response.blob === null) {
    return {
      ok: false,
      refusal:
        response.status >= 400
          ? toRefusal(null, response.status)
          : badResponseRefusal(response.status),
    };
  }
  return { ok: true, data: response.blob };
}
