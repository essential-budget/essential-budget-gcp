/**
 * Pure parse + error-shaping for an AI budget-creation response.
 *
 * Extracted from the /create-with-ai handler so the parse/fallback/error-body
 * logic is unit-testable in isolation (the handler couples it to auth, the AI
 * provider, and DB writes). Takes the raw model text and returns either the
 * parsed JSON (the caller validates its shape) or a ready-to-send 422 body.
 *
 * Tolerates a leading markdown code fence (```json ... ```), including a
 * truncated closing fence, and falls back to extracting the first {...} block.
 */

/** The 422 error body shape returned to the client on an unparseable response. */
export interface AiBudgetErrorBody {
  error: string;
  details: string;
  /** A snippet of the raw model output, included only when exposeRaw is true. */
  rawResponse?: string;
}

export type ParsedAiBudget =
  | { ok: true; data: unknown }
  | { ok: false; status: 422; body: AiBudgetErrorBody };

/** How much of the raw model output to echo in a dev error body. */
const RAW_SNIPPET_CHARS = 500;

export function parseAiBudgetResponse(
  rawContent: string,
  opts: { exposeRaw: boolean },
): ParsedAiBudget {
  const fail = (error: string, details: string): ParsedAiBudget => ({
    ok: false,
    status: 422,
    body: {
      error,
      details,
      // Raw model output is the user's own data, but error bodies are often
      // persisted by crash reporters; only echo it outside production.
      ...(opts.exposeRaw
        ? { rawResponse: rawContent.substring(0, RAW_SNIPPET_CHARS) }
        : {}),
    },
  });

  let cleaned = rawContent.trim();

  // Strip a leading markdown code fence, tolerating a truncated closing fence.
  if (cleaned.startsWith('```')) {
    const endIndex = cleaned.lastIndexOf('```');
    const startIndex = cleaned.indexOf('\n') + 1;
    cleaned =
      endIndex > 3
        ? cleaned.substring(startIndex, endIndex).trim()
        : cleaned.substring(startIndex).trim();
  }

  try {
    return { ok: true, data: JSON.parse(cleaned) };
  } catch {
    // Fall back to the first {...} block embedded in the text.
    const match = cleaned.match(/\{[\s\S]*\}/);
    if (match) {
      try {
        return { ok: true, data: JSON.parse(match[0]) };
      } catch {
        return fail(
          'AI response was not valid JSON. Please try again or use manual budget creation.',
          'The AI generated an invalid response format',
        );
      }
    }
    return fail(
      'AI response did not contain valid JSON. Please try again or use manual budget creation.',
      'No JSON structure found in AI response',
    );
  }
}

/**
 * Whether the raw AI text looks truncated (no closing brace or fence). For
 * debug logging only; it does not affect parsing.
 */
export function aiResponseSeemsTruncated(rawContent: string): boolean {
  const trimmed = rawContent.trim();
  return !trimmed.endsWith('}') && !trimmed.endsWith('```');
}
