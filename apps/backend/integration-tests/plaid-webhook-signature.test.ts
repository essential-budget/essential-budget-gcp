/**
 * Plaid webhook body-buffering check
 *
 * The Plaid webhook handler reads the raw body via c.req.text() and then
 * verifies a Plaid-issued JWT whose payload contains request_body_sha256
 * (see services/PlaidWebhookVerifier.ts). If node:http2 buffers the request
 * body differently than Bun.serve — extra/missing chunks, length divergence —
 * the SHA-256 of the raw body will not match the JWT claim and verification
 * will fail. The migration plan calls this out as a known risk.
 *
 * We can't sign a real JWT without Plaid's private key, so this test does the
 * narrower thing: it confirms the route reaches the signature-check stage
 * (returning 401 with a specific error shape) under both protocols. If the
 * body never arrived, or arrived corrupted enough to break JSON parsing of
 * the route's preliminary read, we'd get a 500 or hang instead.
 *
 * Run in both HTTP/1 and HTTP/2 modes.
 */
import { describe, it, expect } from 'bun:test';
import { connect } from 'node:http2';
import { TEST_BASE_URL } from './utils/test-helpers';

const isHttp2Mode = process.env.USE_HTTP2 === '1';

const samplePayload = JSON.stringify({
  webhook_type: 'TRANSACTIONS',
  webhook_code: 'SYNC_UPDATES_AVAILABLE',
  item_id: 'test-item-id',
  // Add filler bytes so the body is large enough to potentially split across
  // h2 DATA frames (default frame size is 16KiB; we deliberately exceed it).
  _filler: 'x'.repeat(20 * 1024),
});

describe('Plaid webhook body buffering', () => {
  it('returns 401 with "Missing verification header" when header absent (HTTP/1.1)', async () => {
    if (isHttp2Mode) return;

    const res = await fetch(`${TEST_BASE_URL}/api/webhooks/plaid`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: samplePayload,
    });

    expect(res.status).toBe(401);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe('Missing verification header');
  }, 10000);

  it('returns 401 with "Invalid signature" when JWT is malformed (HTTP/1.1)', async () => {
    if (isHttp2Mode) return;

    const res = await fetch(`${TEST_BASE_URL}/api/webhooks/plaid`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Plaid-Verification': 'not.a.real.jwt',
      },
      body: samplePayload,
    });

    expect(res.status).toBe(401);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe('Invalid signature');
  }, 10000);

  it('returns 401 with "Missing verification header" when header absent (h2c)', async () => {
    if (!isHttp2Mode) return;

    const session = connect('http://localhost:9000');
    const errors: Error[] = [];
    session.on('error', (e) => errors.push(e));

    const req = session.request({
      ':method': 'POST',
      ':path': '/api/webhooks/plaid',
      'content-type': 'application/json',
      'content-length': String(Buffer.byteLength(samplePayload)),
    });

    req.write(samplePayload);
    req.end();

    const headers = await new Promise<
      Record<string, string | string[] | undefined>
    >((resolve, reject) => {
      const t = setTimeout(
        () => reject(new Error('h2c headers timeout')),
        5000,
      );
      req.once('response', (h) => {
        clearTimeout(t);
        resolve(h);
      });
      req.once('error', (e) => {
        clearTimeout(t);
        reject(e);
      });
    });

    expect(Number(headers[':status'])).toBe(401);

    const bodyText = await new Promise<string>((resolve) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => resolve(Buffer.concat(chunks).toString('utf-8')));
    });
    const body = JSON.parse(bodyText) as { error: string };
    expect(body.error).toBe('Missing verification header');

    session.close();
    expect(errors.length).toBe(0);
  }, 10000);

  it('returns 401 with "Invalid signature" when JWT is malformed (h2c)', async () => {
    if (!isHttp2Mode) return;

    const session = connect('http://localhost:9000');
    const errors: Error[] = [];
    session.on('error', (e) => errors.push(e));

    const req = session.request({
      ':method': 'POST',
      ':path': '/api/webhooks/plaid',
      'content-type': 'application/json',
      'plaid-verification': 'not.a.real.jwt',
      'content-length': String(Buffer.byteLength(samplePayload)),
    });

    req.write(samplePayload);
    req.end();

    const headers = await new Promise<
      Record<string, string | string[] | undefined>
    >((resolve, reject) => {
      const t = setTimeout(
        () => reject(new Error('h2c headers timeout')),
        5000,
      );
      req.once('response', (h) => {
        clearTimeout(t);
        resolve(h);
      });
      req.once('error', (e) => {
        clearTimeout(t);
        reject(e);
      });
    });

    expect(Number(headers[':status'])).toBe(401);

    const bodyText = await new Promise<string>((resolve) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => resolve(Buffer.concat(chunks).toString('utf-8')));
    });
    const body = JSON.parse(bodyText) as { error: string };
    expect(body.error).toBe('Invalid signature');

    session.close();
    expect(errors.length).toBe(0);
  }, 10000);
});
