// Next.js instrumentation hook: runs once when the server starts (R12 "at
// server start"). Warms the admin key so a missing secret, a missing ADC
// file or a missing IAM grant shows up in the start-up log immediately,
// while a failure never stops the server: the proxy answers 503
// `ADMIN_KEY_UNAVAILABLE` and the Health page shows the reason instead.
//
// The import is dynamic and guarded on the Node.js runtime, the pattern
// Next documents, so the edge runtime (which cannot load google-gax) and
// `next build` never evaluate the Secret Manager client.

export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const { getAdminKey } = await import('@/lib/admin-key');
  await getAdminKey().catch(() => undefined);
}
