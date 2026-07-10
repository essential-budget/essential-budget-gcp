import { getRequestListener } from '@hono/node-server';
import { createServer as createHttp1Server } from 'node:http';
import {
  createServer as createHttp2Server,
  type Http2ServerRequest,
  type Http2ServerResponse,
} from 'node:http2';
import {
  createConnection,
  createServer as createTcpServer,
  type AddressInfo,
  type Socket,
} from 'node:net';
import { Readable } from 'node:stream';

const HTTP2_PREFACE = Buffer.from('PRI * HTTP/2.0\r\n\r\nSM\r\n\r\n');

type FetchCallback = Parameters<typeof getRequestListener>[0];

/**
 * Convert incoming HTTP/2 headers to fetch Headers, dropping the ':' pseudo
 * headers (:method, :path, ...) that the Request constructor rejects.
 */
function toRequestHeaders(incoming: Http2ServerRequest['headers']): Headers {
  const headers = new Headers();
  for (const [name, value] of Object.entries(incoming)) {
    if (name.startsWith(':') || value === undefined) {
      continue;
    }
    // node folds duplicate request headers into one string; the array shape
    // exists in the type (set-cookie style headers) so honor it anyway.
    for (const item of Array.isArray(value) ? value : [value]) {
      headers.append(name, item);
    }
  }
  return headers;
}

function writeFetchResponse(
  res: Http2ServerResponse,
  response: Response,
): void {
  const headers: Record<string, string | string[]> = {};
  response.headers.forEach((value, name) => {
    if (name !== 'set-cookie') {
      headers[name] = value;
    }
  });
  const setCookie = response.headers.getSetCookie();
  if (setCookie.length > 0) {
    headers['set-cookie'] = setCookie;
  }

  res.writeHead(response.status, headers);

  if (!response.body) {
    res.end();
    return;
  }

  // Pipe so streaming responses (SSE) flush chunk by chunk; destroying the
  // reader on close cancels the upstream web stream when the client drops.
  const body = Readable.fromWeb(
    response.body as Parameters<typeof Readable.fromWeb>[0],
  );
  res.once('close', () => body.destroy());
  body.pipe(res);
}

async function dispatchHttp2Request(
  req: Http2ServerRequest,
  res: Http2ServerResponse,
  bodyChunks: Buffer[],
  fetchCallback: FetchCallback,
): Promise<void> {
  try {
    const authority = req.authority || req.headers.host || 'localhost';
    const url = `${req.scheme || 'http'}://${authority}${req.url}`;
    const method = req.method.toUpperCase();
    const body =
      bodyChunks.length > 0 && method !== 'GET' && method !== 'HEAD'
        ? Buffer.concat(bodyChunks)
        : undefined;

    const response = (await fetchCallback(
      new Request(url, {
        method,
        headers: toRequestHeaders(req.headers),
        body,
      }),
      { incoming: req, outgoing: res },
    )) as Response;

    writeFetchResponse(res, response);
  } catch (error) {
    console.error('[HTTP/2] request bridge failed:', error);
    if (!res.headersSent) {
      res.writeHead(500, { 'content-type': 'text/plain' });
    }
    res.end('Internal Server Error');
  }
}

/**
 * h2c requests get a hand-rolled bridge to the fetch handler instead of
 * @hono/node-server's getRequestListener.
 *
 * Why: Bun's node:http2 compat DISCARDS request DATA frames that are emitted
 * while the request stream has no 'data' consumer, and pausing the stream
 * hangs it instead of buffering. getRequestListener attaches its consumer
 * lazily (when the route first reads the body), so any async middleware
 * before the body read (auth, logger) yields the event loop and a body that
 * arrived coalesced with HEADERS is silently lost. In production every
 * request is h2c (Cloud Run --use-http2), which surfaced as 400 "Invalid
 * JSON" from empty bodies on small-payload endpoints. This bridge attaches
 * its collector SYNCHRONOUSLY in the request event, buffers the full body,
 * and only then dispatches, so downstream awaits can never lose data.
 * Regression-tested in __tests__/dual-protocol-listener.test.ts.
 */
function createHttp2RequestListener(fetchCallback: FetchCallback) {
  return (req: Http2ServerRequest, res: Http2ServerResponse): void => {
    const bodyChunks: Buffer[] = [];
    const abort = () => {
      res.destroy();
    };
    req.on('data', (chunk: Buffer) => {
      bodyChunks.push(chunk);
    });
    req.once('error', abort);
    req.once('aborted', abort);
    req.once('end', () => {
      void dispatchHttp2Request(req, res, bodyChunks, fetchCallback);
    });
  };
}

export interface DualProtocolServerInfo {
  port: number;
}

export function isHttp2Preface(buffer: Buffer): boolean {
  return (
    buffer.length >= HTTP2_PREFACE.length &&
    buffer.subarray(0, HTTP2_PREFACE.length).equals(HTTP2_PREFACE)
  );
}

function canStillMatchHttp2Preface(buffer: Buffer): boolean {
  if (buffer.length > HTTP2_PREFACE.length) {
    return false;
  }
  return HTTP2_PREFACE.subarray(0, buffer.length).equals(buffer);
}

function pipeToLoopbackServer(
  socket: Socket,
  initialBuffer: Buffer,
  port: number,
) {
  const upstream = createConnection({ host: '127.0.0.1', port }, () => {
    upstream.write(initialBuffer);
    socket.pipe(upstream);
    upstream.pipe(socket);
    socket.resume();
  });

  const closeUpstream = () => upstream.destroy();
  const closeSocket = () => socket.destroy();
  const closeBoth = (error: Error) => {
    upstream.destroy(error);
    socket.destroy(error);
  };

  upstream.once('error', closeBoth);
  socket.once('error', closeUpstream);
  socket.once('close', closeUpstream);
  upstream.once('close', closeSocket);
}

export function serveDualProtocol(
  options: { fetch: FetchCallback; port: number; hostname?: string },
  listeningListener?: (info: DualProtocolServerInfo) => void,
) {
  const http1RequestListener = getRequestListener(options.fetch);
  const http2RequestListener = createHttp2RequestListener(options.fetch);
  const http1Server = createHttp1Server(http1RequestListener);
  const http2Server = createHttp2Server({}, http2RequestListener);
  let http1Port = 0;

  const tcpServer = createTcpServer((socket) => {
    const chunks: Buffer[] = [];
    let totalLength = 0;

    const routeToHttp2 = () => {
      socket.removeListener('data', onData);
      socket.setTimeout(0);
      socket.pause();
      socket.unshift(Buffer.concat(chunks, totalLength));
      http2Server.emit('connection', socket);
      socket.resume();
    };

    const routeToHttp1 = () => {
      socket.removeListener('data', onData);
      socket.setTimeout(0);
      socket.pause();
      pipeToLoopbackServer(
        socket,
        Buffer.concat(chunks, totalLength),
        http1Port,
      );
    };

    const onData = (chunk: Buffer) => {
      chunks.push(chunk);
      totalLength += chunk.length;
      const buffered = Buffer.concat(chunks, totalLength);

      if (isHttp2Preface(buffered)) {
        routeToHttp2();
        return;
      }

      if (!canStillMatchHttp2Preface(buffered)) {
        routeToHttp1();
      }
    };

    socket.pause();
    socket.setTimeout(5000, () => socket.destroy());
    socket.on('data', onData);
    socket.resume();
  });

  tcpServer.on('close', () => {
    http1Server.close();
    http2Server.close();
  });

  let publicServerStarted = false;
  const handleLoopbackError = (name: string, error: Error) => {
    if (publicServerStarted) {
      console.error(`[HTTP/2] ${name} loopback server failed:`, error);
      return;
    }
    tcpServer.emit('error', error);
  };

  const maybeStartPublicServer = () => {
    if (!http1Port || publicServerStarted) {
      return;
    }

    tcpServer.listen(options.port, options.hostname, () => {
      publicServerStarted = true;
      const address = tcpServer.address() as AddressInfo | null;
      listeningListener?.({ port: address?.port ?? options.port });
    });
  };

  http1Server.once('error', (error) => handleLoopbackError('HTTP/1', error));
  http1Server.listen(0, '127.0.0.1', () => {
    const address = http1Server.address() as AddressInfo;
    http1Port = address.port;
    maybeStartPublicServer();
  });

  return tcpServer;
}
