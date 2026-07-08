import { describe, expect, it } from 'bun:test';
import { createSseResponseWriter, formatSseFrame } from '../sse-writer';

describe('sse-writer', () => {
  it('formats SSE frames with id, event, and multiline data', () => {
    expect(
      formatSseFrame({
        id: 'event-1',
        event: 'system.connected',
        data: 'line one\nline two',
      }),
    ).toBe(
      'id: event-1\nevent: system.connected\ndata: line one\ndata: line two\n\n',
    );
  });

  it('does not set Transfer-Encoding on the response', () => {
    const controller = new AbortController();
    const { response, writer } = createSseResponseWriter(controller.signal);

    expect(response.headers.get('content-type')).toContain('text/event-stream');
    expect(response.headers.get('transfer-encoding')).toBeNull();
    expect(response.headers.get('connection')).toBeNull();

    writer.close();
  });
});
