import { z } from 'zod';
import {
  ConsultantEquityQuerySchema,
  ConsultantEquityResponseSchema,
  ConsultantListSchema,
  ConsultantResponseSchema,
  CreateConsultantSchema,
  type Consultant,
  type ConsultantEquity,
  type ConsultantList,
  type CreateConsultant,
} from '@my-eb-app/admin-shared';
import { toRefusal, type Refusal } from '@/app/(app)/support/strings';
import { CONSULTANT_STRINGS } from '@/app/(app)/consultants/strings';
import { proxyFetch } from '@/lib/proxy-client';

/** Staff consultant API; the proxy allowlist covers `api/admin/`. */
const BASE = 'api/admin/support/consultants';

export type ApiResult<T> =
  | { ok: true; data: T }
  | { ok: false; refusal: Refusal };

const RefusalBodySchema = z.object({ code: z.string() });

function refusalCode(json: unknown): string | null {
  const parsed = RefusalBodySchema.safeParse(json);
  return parsed.success ? parsed.data.code : null;
}

function segment(value: string): string {
  return encodeURIComponent(value);
}

const networkRefusal = (): Refusal => toRefusal('NETWORK_FAILED', 0);
const badResponseRefusal = (status: number): Refusal =>
  toRefusal('BAD_RESPONSE', status);
const invalidInputRefusal = (): Refusal => toRefusal('INVALID_INPUT', 0);

function overlapRefusal(status: number): Refusal {
  return {
    status,
    code: 'CONTRACT_OVERLAP',
    message: CONSULTANT_STRINGS.refusal.overlap,
  };
}

function jsonBody(body: unknown): RequestInit {
  return {
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  };
}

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
    const code = refusalCode(response.json);
    return {
      ok: false,
      refusal:
        code === 'CONTRACT_OVERLAP'
          ? overlapRefusal(response.status)
          : toRefusal(code, response.status),
    };
  }
  return { ok: true, status: response.status, json: response.json };
}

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

export async function listConsultants(): Promise<ApiResult<ConsultantList>> {
  return callJson(BASE, ConsultantListSchema);
}

export async function createConsultant(
  body: CreateConsultant,
): Promise<ApiResult<Consultant>> {
  const parsed = CreateConsultantSchema.safeParse(body);
  if (!parsed.success) return { ok: false, refusal: invalidInputRefusal() };
  const result = await callJson(BASE, ConsultantResponseSchema, {
    method: 'POST',
    ...jsonBody(parsed.data),
  });
  return result.ok ? { ok: true, data: result.data.consultant } : result;
}

export async function getConsultantEquity(
  consultantId: string,
  range: { from: string; to: string },
): Promise<ApiResult<ConsultantEquity>> {
  const parsed = ConsultantEquityQuerySchema.safeParse(range);
  if (!parsed.success) return { ok: false, refusal: invalidInputRefusal() };
  const search = new URLSearchParams({
    from: parsed.data.from,
    to: parsed.data.to,
  });
  const result = await callJson(
    `${BASE}/${segment(consultantId)}/equity?${search.toString()}`,
    ConsultantEquityResponseSchema,
  );
  return result.ok ? { ok: true, data: result.data.equity } : result;
}
