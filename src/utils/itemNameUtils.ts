/**
 * Utility functions for parsing and formatting item names with index numbers
 */

/**
 * Parses an item name to extract the base name and optional index number
 * @param displayName - The full display name, e.g., "Food (1)"
 * @returns Object with name and optional number
 */
export function parseItemName(displayName: string): { name: string; number?: string } {
  // Regular expression to match name with parenthetical number
  // e.g., "Food (1)" -> ["Food", "1"]
  const match = displayName.match(/^(.+?)\s*\((\d+)\)$/);
  
  if (match) {
    const [, name, number] = match;
    return { name: name.trim(), number };
  }
  
  // If no parenthetical number, return the name as is
  return { name: displayName };
}

/**
 * Formats an item name by stripping the parenthetical number if present
 * @param displayName - The full display name, e.g., "Food (1)"
 * @returns The name without the parenthetical number
 */
export function stripItemNumber(displayName: string): string {
  return parseItemName(displayName).name;
}