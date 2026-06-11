/**
 * Cache-Control guard tests (Phase 8a, finding B-L2).
 *
 * Ships BEFORE the GCP compression change: with Cloud CDN in front of the
 * API (USE_ORIGIN_HEADERS), no response may be cacheable unless a route
 * explicitly opts in.
 */

import { describe, expect, it } from 'bun:test';
import { Hono } from 'hono';
import { defaultCacheControl } from '../cache-control';

function makeApp() {
  const app = new Hono();
  app.use('/api/*', defaultCacheControl);
  app.get('/api/data', (c) => c.json({ ok: true }));
  app.get('/api/opted-in', (c) => {
    c.header('Cache-Control', 'public, max-age=60');
    return c.json({ ok: true });
  });
  app.get('/api/error', (c) => c.json({ error: 'nope' }, 500));
  app.get('/outside', (c) => c.json({ ok: true }));
  return app;
}

describe('defaultCacheControl', () => {
  it('stamps private, no-store on API responses without a cache header', async () => {
    const res = await makeApp().request('/api/data');
    expect(res.headers.get('Cache-Control')).toBe('private, no-store');
  });

  it('stamps error responses too', async () => {
    const res = await makeApp().request('/api/error');
    expect(res.status).toBe(500);
    expect(res.headers.get('Cache-Control')).toBe('private, no-store');
  });

  it('leaves routes that set their own Cache-Control untouched', async () => {
    const res = await makeApp().request('/api/opted-in');
    expect(res.headers.get('Cache-Control')).toBe('public, max-age=60');
  });

  it('does not touch non-API paths', async () => {
    const res = await makeApp().request('/outside');
    expect(res.headers.get('Cache-Control')).toBeNull();
  });
});
