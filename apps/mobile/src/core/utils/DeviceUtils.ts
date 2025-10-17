/**
 * Utility functions for device detection
 */

/**
 * Detects if the current device is a touch-capable device
 * @returns true if the device supports touch events
 */
export const isTouchDevice = (): boolean => {
  return (
    'ontouchstart' in window ||
    navigator.maxTouchPoints > 0 ||
    // @ts-expect-error - msMaxTouchPoints is IE-specific
    navigator.msMaxTouchPoints > 0
  );
};
