/**
 * Utility functions for JSON parsing, especially from AI responses.
 */

/**
 * Extract JSON from AI response text.
 * Strips markdown code blocks and any text before/after the JSON.
 *
 * Handles:
 * - ```json ... ``` code blocks
 * - ``` ... ``` code blocks without language
 * - Text before/after JSON
 * - Both objects ({...}) and arrays ([...])
 * - Nested structures (finds matching closing bracket/brace)
 */
export function extractJsonFromAIResponse(response: string): string {
  let cleaned = response.trim();

  // Remove any markdown code blocks
  const backtickRegex = /```(?:json)?\s*([\s\S]*?)```/;
  const backtickMatch = cleaned.match(backtickRegex);
  if (backtickMatch) {
    cleaned = backtickMatch[1].trim();
  }

  // Find where the JSON starts - could be object or array
  const objectStart = cleaned.indexOf('{');
  const arrayStart = cleaned.indexOf('[');

  // Determine which comes first (or exists)
  let jsonStartIndex: number;
  let openChar: string;
  let closeChar: string;

  if (objectStart === -1 && arrayStart === -1) {
    // No JSON found
    return cleaned;
  } else if (objectStart === -1) {
    jsonStartIndex = arrayStart;
    openChar = '[';
    closeChar = ']';
  } else if (arrayStart === -1) {
    jsonStartIndex = objectStart;
    openChar = '{';
    closeChar = '}';
  } else {
    // Both exist - use whichever comes first
    if (arrayStart < objectStart) {
      jsonStartIndex = arrayStart;
      openChar = '[';
      closeChar = ']';
    } else {
      jsonStartIndex = objectStart;
      openChar = '{';
      closeChar = '}';
    }
  }

  // Find the matching closing bracket/brace (handles nested structures)
  let bracketCount = 0;
  let jsonEndIndex = -1;
  for (let i = jsonStartIndex; i < cleaned.length; i++) {
    if (cleaned[i] === openChar) bracketCount++;
    if (cleaned[i] === closeChar) bracketCount--;
    if (bracketCount === 0) {
      jsonEndIndex = i;
      break;
    }
  }

  if (jsonEndIndex !== -1) {
    cleaned = cleaned.substring(jsonStartIndex, jsonEndIndex + 1);
  }

  return cleaned;
}
