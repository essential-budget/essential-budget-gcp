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
        fetch: (request) => {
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

async function h2cRequest(port: number, path: string) {
  const session = connect(`http://127.0.0.1:${port}`);

  try {
    await new Promise<void>((resolve, reject) => {
      session.once('connect', resolve);
      session.once('error', reject);
    });

    return await new Promise<{ body: string; status: number }>(
      (resolve, reject) => {
        const req = session.request({
          ':authority': `127.0.0.1:${port}`,
          ':method': 'GET',
          ':path': path,
          ':scheme': 'http',
        });
        let body = '';
        let status = 0;
        const timeout = setTimeout(
          () => reject(new Error('h2c test request timed out')),
          2000,
        );

        req.setEncoding('utf8');
        req.on('response', (headers) => {
          status = Number(headers[':status'] ?? 0);
        });
        req.on('data', (chunk) => {
          body += chunk;
        });
        req.on('end', () => {
          clearTimeout(timeout);
          resolve({ body, status });
        });
        req.on('error', (error) => {
          clearTimeout(timeout);
          reject(error);
        });
        req.end();
      },
    );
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
