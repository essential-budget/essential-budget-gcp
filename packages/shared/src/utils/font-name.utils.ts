/**
 * Allowed characters for a font-family name.
 *
 * Theme font names are interpolated into a CSS `font-family` value
 * (`"<name>", system-ui, sans-serif`) and the result is applied as theme CSS.
 * Because budgets/themes are shareable, a malicious name that breaks out of the
 * CSS string/declaration context could inject arbitrary CSS rules into a
 * collaborator's session. This charset blocks every CSS-breakout character
 * (`"`, `'`, `;`, `{`, `}`, `<`, `>`, `(`, `)`, backslash, newline) while
 * accepting every legitimate font name:
 * - Google Font display names are ASCII letters/digits/spaces, e.g. "Open Sans",
 *   "Press Start 2P" (well under 50 chars).
 * - Hyphenated system keywords like "sans-serif" / "system-ui".
 */
export const FONT_NAME_REGEX = /^[A-Za-z0-9 \-]{1,50}$/;

/** True when `name` is a safe font-family name (see {@link FONT_NAME_REGEX}). */
export function isSafeFontName(name: unknown): name is string {
  return typeof name === 'string' && FONT_NAME_REGEX.test(name);
}
