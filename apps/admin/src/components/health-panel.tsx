'use client';

import { useEffect, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import type { AdminKeyStatus } from '@/lib/admin-key';
import { proxyFetch, type ProxyResponse } from '@/lib/proxy-client';

// The Health page's body (R13): the backend's answer to /api/health and the
// signed-in account from /api/users/profile, both through the proxy, plus the
// admin-key status the server component passes in. The two requests are
// independent, so they start together (AGENTS.md rule 9); a 404 on the
// profile is "no account yet", not an error (S10: the first authenticated
// call creates the row).

export const NO_ACCOUNT_TEXT = 'No product account for this email yet';
/** Shown when the request itself failed (the proxy could not be reached). */
export const FETCH_FAILED = 'FETCH_FAILED';

interface Row {
  text: string;
  tone: 'ok' | 'neutral' | 'error';
}

interface Rows {
  backend: Row;
  account: Row;
}

/** `json.<key>` when it is a non-empty string, else null. */
function stringField(json: unknown, key: string): string | null {
  if (json && typeof json === 'object' && key in json) {
    const value = (json as Record<string, unknown>)[key];
    if (typeof value === 'string' && value.length > 0) return value;
  }
  return null;
}

/** The proxy's or the backend's error code, or the HTTP status. */
function errorRow(response: ProxyResponse): Row {
  return {
    text: stringField(response.json, 'code') ?? `HTTP ${response.status}`,
    tone: 'error',
  };
}

function backendRow(response: ProxyResponse): Row {
  const status = stringField(response.json, 'status');
  if (response.status === 200 && status !== null) {
    return { text: status, tone: status === 'ok' ? 'ok' : 'error' };
  }
  return errorRow(response);
}

function accountRow(response: ProxyResponse): Row {
  // The backend returns the `users` row in its API shape (abbreviated keys,
  // `packages/shared/src/schemas/budget-tracker/user.schema.ts`): the email
  // is `eml`. The D.1 live proof rendered "HTTP 200" while this read `email`.
  const email = stringField(response.json, 'eml');
  if (response.status === 200 && email !== null) {
    return { text: email, tone: 'ok' };
  }
  if (response.status === 404)
    return { text: NO_ACCOUNT_TEXT, tone: 'neutral' };
  return errorRow(response);
}

function settled(
  result: PromiseSettledResult<ProxyResponse>,
  toRow: (response: ProxyResponse) => Row,
): Row {
  return result.status === 'fulfilled'
    ? toRow(result.value)
    : { text: FETCH_FAILED, tone: 'error' };
}

async function loadRows(): Promise<Rows> {
  // Both requests are in flight before either answers.
  const [health, profile] = await Promise.allSettled([
    proxyFetch('api/health'),
    proxyFetch('api/users/profile'),
  ]);
  return {
    backend: settled(health, backendRow),
    account: settled(profile, accountRow),
  };
}

function RowValue({ row }: { row: Row }) {
  if (row.tone === 'neutral') {
    return <span className="text-muted-foreground">{row.text}</span>;
  }
  return (
    <Badge variant={row.tone === 'ok' ? 'secondary' : 'destructive'}>
      {row.text}
    </Badge>
  );
}

function AdminKeyValue({ status }: { status: AdminKeyStatus }) {
  const loaded = status.status === 'loaded';
  return (
    <span className="flex flex-wrap items-center gap-2">
      <Badge variant={loaded ? 'secondary' : 'destructive'}>
        {status.status}
      </Badge>
      <span className="text-muted-foreground">{status.message}</span>
    </span>
  );
}

export function HealthPanel({ adminKey }: { adminKey: AdminKeyStatus }) {
  const [rows, setRows] = useState<Rows | null>(null);

  useEffect(() => {
    let stale = false;
    loadRows().then((loaded) => {
      if (!stale) setRows(loaded);
    });
    return () => {
      stale = true;
    };
  }, []);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Status</CardTitle>
      </CardHeader>
      <CardContent>
        <dl className="grid grid-cols-[max-content_1fr] items-center gap-x-6 gap-y-3 text-sm">
          <dt className="font-medium">Backend</dt>
          <dd>
            {rows ? (
              <RowValue row={rows.backend} />
            ) : (
              <Skeleton className="h-5 w-24" />
            )}
          </dd>
          <dt className="font-medium">Account</dt>
          <dd>
            {rows ? (
              <RowValue row={rows.account} />
            ) : (
              <Skeleton className="h-5 w-48" />
            )}
          </dd>
          <dt className="font-medium">Admin key</dt>
          <dd>
            <AdminKeyValue status={adminKey} />
          </dd>
        </dl>
        {adminKey.status === 'unavailable' && (
          <p className="mt-4 text-xs text-muted-foreground">
            Until the key can be read, every proxied call answers 503
            ADMIN_KEY_UNAVAILABLE. Reloading this page retries the read; the
            prerequisites are in docs/admin/admin-app.md.
          </p>
        )}
      </CardContent>
    </Card>
  );
}
