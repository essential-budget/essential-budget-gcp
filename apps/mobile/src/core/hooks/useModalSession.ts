import { useRef, useState, useEffect, useCallback } from 'react';

/**
 * Hook for managing modal dialog sessions with proper race condition handling.
 *
 * Solves common modal bugs:
 * 1. Parent updating props before dialog closes (causing wrong dirty calculations)
 * 2. Stale async operations affecting newly opened dialogs
 * 3. "Discard Changes?" showing after successful save
 *
 * Usage:
 * ```typescript
 * const {
 *   initialData,    // Captured at open - use for isEditing and dirty checks
 *   didSave,        // True after markSaved() - bypasses dirty checks
 *   markSaved,      // Call after successful save, before onClose()
 *   createOperation // Wrap async ops to detect stale sessions
 * } = useModalSession(isOpen, entityToEdit);
 *
 * // Stable isEditing (won't flip when parent sets entity to null)
 * const isEditing = initialData !== null;
 *
 * // Dirty check against captured data, not live props
 * const isDirty = isEditing
 *   ? name !== initialData.nm
 *   : name !== '';
 *
 * // Dirty check respects successful save
 * const canDismiss = didSave || !isDirty;
 *
 * // Async operations are session-aware
 * const handleSave = async () => {
 *   const op = createOperation();
 *   await saveToServer();
 *   if (op.isStale()) return; // Dialog was closed/reopened during save
 *   markSaved();
 *   onClose();
 * };
 * ```
 */
export function useModalSession<T>(isOpen: boolean, data: T) {
  // Session state - captured when dialog opens, stable during session
  const sessionRef = useRef<{
    id: number;
    initialData: T;
  }>({ id: 0, initialData: data });

  // Track previous isOpen to detect open transition
  const wasOpenRef = useRef(false);

  // Save flag - allows closing without dirty prompt after successful save
  const [didSave, setDidSave] = useState(false);

  // Initialize session when dialog opens (not on every prop change)
  useEffect(() => {
    const justOpened = isOpen && !wasOpenRef.current;
    wasOpenRef.current = isOpen;

    if (justOpened) {
      sessionRef.current = {
        id: sessionRef.current.id + 1,
        initialData: data,
      };
      setDidSave(false);
    }
  }, [isOpen, data]);

  // Mark save as successful - call before onClose() after save succeeds
  const markSaved = useCallback(() => {
    setDidSave(true);
  }, []);

  // Create an operation handle for async work
  // Allows checking if the session changed during the operation
  const createOperation = useCallback(() => {
    const operationSessionId = sessionRef.current.id;
    return {
      /** Returns true if dialog was closed/reopened since operation started */
      isStale: () => sessionRef.current.id !== operationSessionId,
      /** The session ID when operation was created */
      sessionId: operationSessionId,
    };
  }, []);

  return {
    /** Data captured when dialog opened - stable during session */
    initialData: sessionRef.current.initialData,
    /** Current session ID */
    sessionId: sessionRef.current.id,
    /** Whether save was successful this session */
    didSave,
    /** Mark save as successful - call before onClose() */
    markSaved,
    /** Create handle for async operation to check staleness */
    createOperation,
  };
}
