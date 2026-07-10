import { describe, expect, it } from 'bun:test';
import { connect } from 'node:http2';
import { createConnection } from 'node:net';
import type { Server } from 'node:net';
import { isHttp2Preface, serveDualProtocol } from '../dual-protocol-listener';

const requireSocketTest =
  process.env.CI === 'true' ||
  process.env.REQUIRE_DUAL_PROTOCOL_SOCKET_TEST === '1';

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((error) => {
      if (error) {
        reject(error);
        return;
      }
      resolve();
    });
  });
}

function startTestServer(): Promise<{ port: number; server: Server }> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const server = serveDualProtocol(
      {
        fetch: async (request) => {
          const path = new URL(request.url).pathname;
          if (path === '/stream') {
            const body = new ReadableStream<Uint8Array>({
              start(controller) {
                controller.enqueue(new TextEncoder().encode('first\n'));
              },
            });
            return new Response(body, {
              headers: { 'content-type': 'text/plain; charset=utf-8' },
            });
          }

          if (path === '/echo-json') {
            // Yield before reading the body, like every real route does
            // (auth middleware, logger). This is the exact failure mode of
            // the prod "Invalid JSON" bug: Bun's node:http2 compat dropped
            // DATA frames that arrived before a consumer attached, so a
            // yield here lost bodies coalesced with HEADERS.
            await new Promise((resolve) => setTimeout(resolve, 5));
            const parsed = await request.json();
            return Response.json(parsed, {
              headers: {
                'x-correlation-echo':
                  request.headers.get('x-correlation-id') ?? 'missing',
              },
            });
          }

          if (path === '/echo-length') {
            await new Promise((resolve) => setTimeout(resolve, 5));
            const raw = await request.arrayBuffer();
            return Response.json({ length: raw.byteLength });
          }

          if (path === '/boom') {
            throw new Error('handler exploded');
          }

          if (path === '/multi-header') {
            return Response.json({
              multi: request.headers.get('x-multi'),
            });
          }

          if (path === '/cookie') {
            const headers = new Headers({ 'content-type': 'text/plain' });
            headers.append('set-cookie', 'a=1; Path=/');
            headers.append('set-cookie', 'b=2; Path=/');
            return new Response('ok', { headers });
          }

          if (path === '/no-content') {
            return new Response(null, { status: 204 });
          }

          return Response.json({
            method: request.method,
            path,
          });
        },
        hostname: '127.0.0.1',
        port: 0,
      },
      ({ port }) => {
        settled = true;
        server.off('error', onError);
        resolve({ port, server });
      },
    );
    const onError = (error: Error) => {
      if (settled) {
        return;
      }
      settled = true;
      reject(error);
    };
    server.once('error', onError);
  });
}

function isLocalListenUnavailable(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.message.includes('Failed to listen') ||
      error.message.includes('EACCES') ||
      error.message.includes('EPERM'))
  );
}

async function h2cRequest(
  port: number,
  path: string,
  options: {
    method?: string;
    body?: string | Buffer;
    headers?: Record<string, string>;
    /** Resolve as soon as the body contains this needle (streaming reads). */
    until?: string;
  } = {},
) {
  const session = connect(`http://127.0.0.1:${port}`);

  try {
    await new Promise<void>((resolve, reject) => {
      session.once('connect', resolve);
      session.once('error', reject);
    });

    return await new Promise<{
      body: string;
      status: number;
      headers: Record<string, string | string[] | undefined>;
    }>((resolve, reject) => {
      const req = session.request({
        ':authority': `127.0.0.1:${port}`,
        ':method': options.method ?? 'GET',
        ':path': path,
        ':scheme': 'http',
        ...options.headers,
      });
      let body = '';
      let status = 0;
      let responseHeaders: Record<string, string | string[] | undefined> = {};
      const timeout = setTimeout(
        () => reject(new Error('h2c test request timed out')),
        2000,
      );
      const finish = () => {
        clearTimeout(timeout);
        resolve({ body, status, headers: responseHeaders });
      };

      req.setEncoding('utf8');
      req.on('response', (headers) => {
        status = Number(headers[':status'] ?? 0);
        responseHeaders = headers;
      });
      req.on('data', (chunk) => {
        body += chunk;
        if (options.until && body.includes(options.until)) {
          req.close();
          finish();
        }
      });
      req.on('end', finish);
      req.on('error', (error) => {
        clearTimeout(timeout);
        reject(error);
      });
      req.end(options.body);
    });
  } finally {
    session.close();
  }
}

function readHttp1Until(port: number, path: string, needle: string) {
  return new Promise<string>((resolve, reject) => {
    const socket = createConnection({ host: '127.0.0.1', port });
    let response = '';
    const timeout = setTimeout(() => {
      cleanup();
      socket.destroy();
      reject(new Error('streaming response timed out'));
    }, 1000);

    const cleanup = () => {
      clearTimeout(timeout);
      socket.off('data', onData);
      socket.off('error', onError);
    };
    const onData = (chunk: Buffer) => {
      response += chunk.toString('utf8');
      if (response.includes(needle)) {
        cleanup();
        socket.destroy();
        resolve(response);
      }
    };
    const onError = (error: Error) => {
      cleanup();
      reject(error);
    };

    socket.on('data', onData);
    socket.once('error', onError);
    socket.once('connect', () => {
      socket.write(
        [`GET ${path} HTTP/1.1`, `Host: 127.0.0.1:${port}`, '', ''].join(
          '\r\n',
        ),
      );
    });
  });
}

describe('dual-protocol-listener', () => {
  it('detects the h2c connection preface', () => {
    expect(
      isHttp2Preface(Buffer.from('PRI * HTTP/2.0\r\n\r\nSM\r\n\r\n')),
    ).toBe(true);
  });

  it('does not classify HTTP/1.1 requests as h2c', () => {
    expect(isHttp2Preface(Buffer.from('GET /api/health HTTP/1.1\r\n'))).toBe(
      false,
    );
  });

  it('does not classify partial h2c prefaces as complete', () => {
    expect(isHttp2Preface(Buffer.from('PRI * HTTP/2.0\r\n'))).toBe(false);
  });

  it('serves HTTP/1.1 and h2c requests on the same plaintext port', async () => {
    let started: Awaited<ReturnType<typeof startTestServer>>;
    try {
      started = await startTestServer();
    } catch (error) {
      if (!requireSocketTest && isLocalListenUnavailable(error)) {
        return;
      }
      throw error;
    }

    const { port, server } = started;

    try {
      const http1Response = await fetch(`http://127.0.0.1:${port}/http1`, {
        headers: { Connection: 'close' },
      });
      expect(http1Response.status).toBe(200);
      expect(await http1Response.json()).toEqual({
        method: 'GET',
        path: '/http1',
      });

      const http2Response = await h2cRequest(port, '/h2c');
      expect(http2Response.status).toBe(200);
      expect(JSON.parse(http2Response.body)).toEqual({
        method: 'GET',
        path: '/h2c',
      });
    } finally {
      await closeServer(server);
    }
  });

  it('delivers h2c request bodies to handlers that read after an async yield', async () => {
    // Regression for prod 400 "Invalid JSON" (notifications read, SSE ping,
    // register-app-version): bodies coalesced with HEADERS were lost as soon
    // as any middleware yielded before the body read.
    let started: Awaited<ReturnType<typeof startTestServer>>;
    try {
      started = await startTestServer();
    } catch (error) {
      if (!requireSocketTest && isLocalListenUnavailable(error)) {
        return;
      }
      throw error;
    }

    const { port, server } = started;

    try {
      const payload = JSON.stringify({ notificationIds: ['a', 'b'] });
      const response = await h2cRequest(port, '/echo-json', {
        method: 'PATCH',
        body: payload,
        headers: {
          'content-type': 'application/json',
          'x-correlation-id': 'corr-123',
        },
      });

      expect(response.status).toBe(200);
      expect(JSON.parse(response.body)).toEqual({
        notificationIds: ['a', 'b'],
      });
      // Request and response headers survive the bridge in both directions.
      expect(response.headers['x-correlation-echo']).toBe('corr-123');
    } finally {
      await closeServer(server);
    }
  });

  it('delivers multi-frame h2c request bodies intact', async () => {
    let started: Awaited<ReturnType<typeof startTestServer>>;
    try {
      started = await startTestServer();
    } catch (error) {
      if (!requireSocketTest && isLocalListenUnavailable(error)) {
        return;
      }
      throw error;
    }

    const { port, server } = started;

    try {
      // ~200KB spans many 16KB HTTP/2 DATA frames.
      const body = Buffer.alloc(200 * 1024, 0x61);
      const response = await h2cRequest(port, '/echo-length', {
        method: 'POST',
        body,
        headers: { 'content-type': 'application/octet-stream' },
      });

      expect(response.status).toBe(200);
      expect(JSON.parse(response.body)).toEqual({ length: body.length });
    } finally {
      await closeServer(server);
    }
  });

  it('streams h2c response bodies before the response ends', async () => {
    // SSE runs over this leg in production: the bridge must flush chunks
    // from a still-open ReadableStream instead of waiting for stream end.
    let started: Awaited<ReturnType<typeof startTestServer>>;
    try {
      started = await startTestServer();
    } catch (error) {
      if (!requireSocketTest && isLocalListenUnavailable(error)) {
        return;
      }
      throw error;
    }

    const { port, server } = started;

    try {
      const response = await h2cRequest(port, '/stream', {
        until: 'first\n',
      });
      expect(response.status).toBe(200);
      expect(response.body).toContain('first\n');
    } finally {
      await closeServer(server);
    }
  });

  it('bridges multi-value and edge-case headers plus bodyless responses over h2c', async () => {
    let started: Awaited<ReturnType<typeof startTestServer>>;
    try {
      started = await startTestServer();
    } catch (error) {
      if (!requireSocketTest && isLocalListenUnavailable(error)) {
        return;
      }
      throw error;
    }

    const { port, server } = started;

    try {
      // Duplicate request headers arrive as an array from node:http2 and
      // must be joined, not dropped.
      const multi = await h2cRequest(port, '/multi-header', {
        headers: { 'x-multi': ['one', 'two'] as unknown as string },
      });
      expect(JSON.parse(multi.body)).toEqual({ multi: 'one, two' });

      // Multiple Set-Cookie values must survive as separate cookies.
      const cookie = await h2cRequest(port, '/cookie');
      expect(cookie.status).toBe(200);
      expect(cookie.headers['set-cookie']).toEqual([
        'a=1; Path=/',
        'b=2; Path=/',
      ]);

      // A null-body response (204) ends the stream cleanly.
      const noContent = await h2cRequest(port, '/no-content');
      expect(noContent.status).toBe(204);
      expect(noContent.body).toBe('');
    } finally {
      await closeServer(server);
    }
  });

  it('survives a client aborting an h2c request mid-body', async () => {
    let started: Awaited<ReturnType<typeof startTestServer>>;
    try {
      started = await startTestServer();
    } catch (error) {
      if (!requireSocketTest && isLocalListenUnavailable(error)) {
        return;
      }
      throw error;
    }

    const { port, server } = started;

    try {
      const session = connect(`http://127.0.0.1:${port}`);
      await new Promise<void>((resolve, reject) => {
        session.once('connect', resolve);
        session.once('error', reject);
      });

      // Declare a body, send part of it, then cancel the stream.
      const req = session.request({
        ':authority': `127.0.0.1:${port}`,
        ':method': 'POST',
        ':path': '/echo-length',
        ':scheme': 'http',
        'content-length': '1000',
      });
      req.on('error', () => {
        /* RST_STREAM surfaces here on some runtimes; expected */
      });
      req.write(Buffer.alloc(10));
      await new Promise((resolve) => setTimeout(resolve, 20));
      req.close(8); // NGHTTP2_CANCEL
      await new Promise((resolve) => setTimeout(resolve, 50));
      session.close();

      // The listener must keep serving after the aborted stream.
      const after = await h2cRequest(port, '/h2c');
      expect(after.status).toBe(200);
    } finally {
      await closeServer(server);
    }
  });

  it('maps h2c handler failures to a 500 instead of hanging the stream', async () => {
    let started: Awaited<ReturnType<typeof startTestServer>>;
    try {
      started = await startTestServer();
    } catch (error) {
      if (!requireSocketTest && isLocalListenUnavailable(error)) {
        return;
      }
      throw error;
    }

    const { port, server } = started;
    const consoleError = console.error;
    console.error = () => {};

    try {
      const response = await h2cRequest(port, '/boom', { method: 'POST' });
      expect(response.status).toBe(500);
    } finally {
      console.error = consoleError;
      await closeServer(server);
    }
  });

  it('streams HTTP/1.1 response bodies before the response ends', async () => {
    let started: Awaited<ReturnType<typeof startTestServer>>;
    try {
      started = await startTestServer();
    } catch (error) {
      if (!requireSocketTest && isLocalListenUnavailable(error)) {
        return;
      }
      throw error;
    }

    const { port, server } = started;

    try {
      const response = await readHttp1Until(port, '/stream', 'first\n');
      expect(response).toContain('HTTP/1.1 200 OK');
      expect(response.toLowerCase()).toContain('transfer-encoding: chunked');
      expect(response).toContain('first\n');
    } finally {
      await closeServer(server);
    }
  });
});
