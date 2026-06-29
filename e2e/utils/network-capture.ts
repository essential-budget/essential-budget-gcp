/**
 * Network-capture helpers for E2E assertions about requests the app makes:
 * lazy-chunk loading (Phase D bundle-laziness specs), request payload
 * contents (slim resolve payload), and request counting (SSE confirmation
 * specs assert NO bootstrap refetch / NO reconnect happened).
 *
 * Attach monitors BEFORE the navigation or action under test; Playwright
 * only reports requests that happen after the listener is registered.
 */

import { expect, Page, Request } from '@playwright/test';

/**
 * Records every request the page makes. Use `matching()` to inspect, or the
 * expect helpers for direct assertions.
 */
export class RequestMonitor {
  private requests: Request[] = [];
  private readonly listener: (request: Request) => void;

  constructor(private readonly page: Page) {
    this.listener = (request) => this.requests.push(request);
    page.on('request', this.listener);
  }

  /** Stop recording (optional; page close detaches automatically). */
  dispose(): void {
    this.page.off('request', this.listener);
  }

  /** All recorded requests whose URL matches the pattern. */
  matching(urlPattern: RegExp): Request[] {
    return this.requests.filter((r) => urlPattern.test(r.url()));
  }

  /** Number of recorded requests matching the pattern. */
  count(urlPattern: RegExp): number {
    return this.matching(urlPattern).length;
  }

  /**
   * Assert that no request matching the pattern has been made so far.
   * Use for chunk-laziness ("excel chunk never requested before Export")
   * and refetch-suppression ("no bootstrap call during SSE wait").
   */
  expectNone(urlPattern: RegExp, what: string): void {
    const hits = this.matching(urlPattern);
    expect(
      hits.map((r) => r.url()),
      `Expected no requests for ${what} (${urlPattern})`,
    ).toEqual([]);
  }

  /** Assert at least one request matching the pattern has been made. */
  expectSome(urlPattern: RegExp, what: string): void {
    expect(
      this.count(urlPattern),
      `Expected at least one request for ${what} (${urlPattern})`,
    ).toBeGreaterThan(0);
  }

  /** Clear recorded requests (e.g. after initial load, before the action). */
  reset(): void {
    this.requests = [];
  }
}

/**
 * Start monitoring the page's requests. Call before page.goto().
 */
export function monitorRequests(page: Page): RequestMonitor {
  return new RequestMonitor(page);
}

/**
 * Capture the JSON bodies of requests matching a URL pattern and method.
 * Use for wire-level payload assertions (e.g. the resolve POST must not
 * contain "sch"/"txs"/"ver").
 */
export interface CapturedBody {
  url: string;
  method: string;
  /** Parsed JSON body, or null if the body was not valid JSON. */
  json: unknown;
  /** Raw post data string. */
  raw: string | null;
}

export function captureRequestBodies(
  page: Page,
  urlPattern: RegExp,
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE' = 'POST',
): CapturedBody[] {
  const captured: CapturedBody[] = [];
  page.on('request', (request) => {
    if (request.method() !== method || !urlPattern.test(request.url())) return;
    const raw = request.postData();
    let json: unknown = null;
    if (raw) {
      try {
        json = JSON.parse(raw);
      } catch {
        // Non-JSON body; raw is still available
      }
    }
    captured.push({ url: request.url(), method, json, raw });
  });
  return captured;
}

/**
 * Wait for a specific response while performing an action, asserting success.
 * Thin wrapper to keep "register listener BEFORE acting" in one place.
 */
export async function actAndWaitForResponse(
  page: Page,
  urlPattern: RegExp,
  method: string,
  action: () => Promise<void>,
  timeout = 15000,
): Promise<void> {
  const responsePromise = page.waitForResponse(
    (response) =>
      urlPattern.test(response.url()) &&
      response.request().method() === method &&
      response.status() >= 200 &&
      response.status() < 300,
    { timeout },
  );
  await action();
  await responsePromise;
}
