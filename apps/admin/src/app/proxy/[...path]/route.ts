import type { NextRequest } from 'next/server';
import { handleProxy } from '@/lib/proxy-handler';

// /proxy/[...path] (R9): every method the backend's proxied routes use, each
// handed to `handleProxy`, which owns the whole contract. Never cached: each
// call is a live, per-session upstream request.

export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ path: string[] }> };

async function proxy(
  request: NextRequest,
  context: Context,
): Promise<Response> {
  const { path } = await context.params;
  return handleProxy(request, path);
}

export {
  proxy as DELETE,
  proxy as GET,
  proxy as PATCH,
  proxy as POST,
  proxy as PUT,
};
