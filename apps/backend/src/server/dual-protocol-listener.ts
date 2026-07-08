import { getRequestListener } from '@hono/node-server';
import { createServer as createHttp1Server } from 'node:http';
import { createServer as createHttp2Server } from 'node:http2';
import {
  createConnection,
  createServer as createTcpServer,
  type AddressInfo,
  type Socket,
} from 'node:net';

const HTTP2_PREFACE = Buffer.from('PRI * HTTP/2.0\r\n\r\nSM\r\n\r\n');

type FetchCallback = Parameters<typeof getRequestListener>[0];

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
  const http2RequestListener = getRequestListener(options.fetch);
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
