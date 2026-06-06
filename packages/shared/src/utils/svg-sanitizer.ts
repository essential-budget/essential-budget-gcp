import createDOMPurify from 'dompurify';

type SvgSanitizer = (dirty: string) => string;

/**
 * Build an SVG sanitizer bound to a DOM window.
 *
 * Browser: pass `window`. Bun/Node: pass `new JSDOM('').window`.
 *
 * `windowRef` is typed `unknown` because packages/shared compiles with
 * `lib: ["ES2020"]` (no DOM lib), so the global `Window` type does not resolve
 * here. DOMPurify accepts the window object structurally at runtime.
 *
 * Strips `on*` handlers, `<script>`, `<foreignObject>`, `<animate>`/`<set>`,
 * `javascript:`/`data:` hrefs and `<style>` mXSS, while preserving normal icon
 * markup (viewBox/fill/currentColor/url(#g)/defs/gradients/mask/filters).
 */
export function makeSvgSanitizer(windowRef: unknown): SvgSanitizer {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- DOMPurify's WindowLike requires the DOM lib; shared has none, so cast structurally.
  const purifier = createDOMPurify(windowRef as any);
  return (dirty: string): string =>
    purifier.sanitize(dirty, {
      // USE_PROFILES overrides ALLOWED_TAGS — do not also set ALLOWED_TAGS.
      USE_PROFILES: { svg: true, svgFilters: true },
      FORBID_TAGS: [
        'foreignObject',
        'script',
        'a',
        'style',
        'set',
        'animate',
        'animateMotion',
        'animateTransform',
      ],
      // Raw style="" is not deep-CSS-sanitized by the SVG profile; icons don't need it.
      FORBID_ATTR: ['style'],
    });
}
