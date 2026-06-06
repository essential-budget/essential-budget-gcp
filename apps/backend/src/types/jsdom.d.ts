/**
 * Minimal local typing for the `jsdom` runtime dependency.
 *
 * We intentionally do NOT use `@types/jsdom`: its declarations carry a
 * `/// <reference lib="dom" />` that pulls the entire DOM lib into the backend's
 * Bun type environment, which then shadows Bun's `Response`/`BufferSource` and
 * breaks unrelated files (icon/theme downloads, the Plaid webhook verifier).
 *
 * The only thing the backend does with jsdom is construct a window and hand it
 * (as `unknown`) to the shared SVG sanitizer, so this tiny surface is enough.
 */
declare module 'jsdom' {
  export class JSDOM {
    constructor(html?: string, options?: unknown);
    readonly window: unknown;
  }
}
