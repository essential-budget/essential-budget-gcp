import type { StreamWriter } from '@eb-app/sse-server';
import {
  ReadableStream,
  type ReadableStreamDefaultController,
} from 'node:stream/web';

interface SseResponseWriter {
  response: Response;
  writer: StreamWriter;
}

interface AbortSignalLike {
  addEventListener(
    type: 'abort',
    listener: () => void,
    options?: { once?: boolean },
  ): void;
  removeEventListener(type: 'abort', listener: () => void): void;
}

function formatSseField(name: string, value: string): string {
  return value
    .split(/\r\n|\r|\n/)
    .map((line) => `${name}: ${line}\n`)
    .join('');
}

export function formatSseFrame(data: {
  id?: string;
  event?: string;
  data: string;
}): string {
  let frame = '';
  if (data.id) {
    frame += formatSseField('id', data.id);
  }
  if (data.event) {
    frame += formatSseField('event', data.event);
  }
  frame += formatSseField('data', data.data);
  return `${frame}\n`;
}

export function createSseResponseWriter(
  signal: AbortSignalLike,
): SseResponseWriter {
  const encoder = new TextEncoder();
  const abortCallbacks = new Set<() => void>();
  let controller: ReadableStreamDefaultController<Uint8Array> | null = null;
  let closed = false;

  const notifyAbort = () => {
    if (closed) return;
    closed = true;
    for (const callback of abortCallbacks) {
      callback();
    }
  };

  const stream = new ReadableStream<Uint8Array>({
    start(nextController) {
      controller = nextController;
    },
    cancel() {
      notifyAbort();
    },
  });

  signal.addEventListener('abort', notifyAbort, { once: true });

  const writer: StreamWriter = {
    async writeSSE(data) {
      if (closed || !controller) {
        return;
      }

      controller.enqueue(encoder.encode(formatSseFrame(data)));
    },
    onAbort(callback) {
      abortCallbacks.add(callback);
    },
    close() {
      if (closed) return;
      closed = true;
      signal.removeEventListener('abort', notifyAbort);
      try {
        controller?.close();
      } catch {
        /* already closed or canceled */
      }
    },
  };

  const response = new Response(stream, {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no',
    },
  });

  return { response, writer };
}
