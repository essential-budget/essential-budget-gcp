import { useState, useEffect } from 'react';

/**
 * Custom hook to track when a form becomes valid for the first time
 * and trigger a highlight animation on the save button.
 *
 * @param isFormValid - Whether the form is currently valid
 * @param isOpen - Whether the modal/dialog is open (for reset)
 * @returns Whether to highlight the save button
 */
export function useFormValidationHighlight(
  isFormValid: boolean,
  isOpen: boolean,
): boolean {
  const [hasSeenValid, setHasSeenValid] = useState(false);

  // Track when form becomes valid for the first time
  useEffect(() => {
    if (!hasSeenValid && isFormValid) {
      setHasSeenValid(true);
    }
  }, [hasSeenValid, isFormValid]);

  // Reset when modal closes
  useEffect(() => {
    if (!isOpen) {
      setHasSeenValid(false);
    }
  }, [isOpen]);

  // Return true if we've seen it become valid and it's currently valid
  return hasSeenValid && isFormValid;
}
