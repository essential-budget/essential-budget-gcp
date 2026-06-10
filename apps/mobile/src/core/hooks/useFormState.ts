import { useState, useRef, useCallback } from 'react';

/**
 * Result type for the useFormState hook.
 */
export interface UseFormStateResult<
  TData extends object,
  TTouched extends object,
> {
  /** Current form data */
  formData: TData;
  /** Which fields have been interacted with */
  touched: TTouched;
  /** Whether user has attempted to save (triggers full validation display) */
  hasAttemptedSave: boolean;
  /** Ref indicating modal is closing (prevents validation flash) */
  isClosingRef: { current: boolean };
  /** Update a single field value */
  setField: <K extends keyof TData>(field: K, value: TData[K]) => void;
  /** Update multiple fields at once */
  setFields: (updates: Partial<TData>) => void;
  /** Replace the entire form data */
  setFormData: React.Dispatch<React.SetStateAction<TData>>;
  /** Mark a specific field as touched */
  markTouched: (field: keyof TTouched) => void;
  /** Mark all fields as touched (typically called on save attempt) */
  markAllTouched: () => void;
  /** Reset touched state for all fields */
  resetTouched: () => void;
  /** Set hasAttemptedSave flag */
  setHasAttemptedSave: (value: boolean) => void;
  /** Mark as closing (prevents validation errors during close) */
  markAsClosing: () => void;
  /** Reset form to initial state (typically called when modal opens) */
  resetForm: (data: TData) => void;
}

/**
 * Generic form state management hook.
 *
 * Provides consistent form state handling across entity edit modals:
 * - Form data state with type safety
 * - Touched field tracking for validation timing
 * - hasAttemptedSave flag for showing all validation on submit
 * - isClosing ref to prevent validation flash during modal close
 *
 * @example
 * ```tsx
 * interface FormData { name: string; balance: string; }
 * interface TouchedFields { name: boolean; balance: boolean; }
 *
 * const defaultData: FormData = { name: '', balance: '' };
 * const defaultTouched: TouchedFields = { name: false, balance: false };
 *
 * const {
 *   formData,
 *   touched,
 *   hasAttemptedSave,
 *   isClosingRef,
 *   setField,
 *   markTouched,
 *   markAllTouched,
 *   resetForm,
 * } = useFormState(defaultData, defaultTouched);
 * ```
 */
export function useFormState<TData extends object, TTouched extends object>(
  defaultData: TData,
  defaultTouched: TTouched,
): UseFormStateResult<TData, TTouched> {
  const [formData, setFormData] = useState<TData>(defaultData);
  const [touched, setTouched] = useState<TTouched>(defaultTouched);
  const [hasAttemptedSave, setHasAttemptedSave] = useState(false);
  const isClosingRef = useRef(false);

  const setField = useCallback(
    <K extends keyof TData>(field: K, value: TData[K]) => {
      setFormData((prev) => ({ ...prev, [field]: value }));
    },
    [],
  );

  const setFields = useCallback((updates: Partial<TData>) => {
    setFormData((prev) => ({ ...prev, ...updates }));
  }, []);

  const markTouched = useCallback((field: keyof TTouched) => {
    setTouched((prev) => ({ ...prev, [field]: true }));
  }, []);

  const markAllTouched = useCallback(() => {
    setTouched((prev) => {
      const allTouched = { ...prev };
      for (const key of Object.keys(allTouched)) {
        (allTouched as Record<string, boolean>)[key] = true;
      }
      return allTouched;
    });
  }, []);

  const resetTouched = useCallback(() => {
    setTouched(defaultTouched);
  }, [defaultTouched]);

  const markAsClosing = useCallback(() => {
    isClosingRef.current = true;
  }, []);

  const resetForm = useCallback(
    (data: TData) => {
      setFormData(data);
      setTouched(defaultTouched);
      setHasAttemptedSave(false);
      isClosingRef.current = false;
    },
    [defaultTouched],
  );

  return {
    formData,
    touched,
    hasAttemptedSave,
    isClosingRef,
    setField,
    setFields,
    setFormData,
    markTouched,
    markAllTouched,
    resetTouched,
    setHasAttemptedSave,
    markAsClosing,
    resetForm,
  };
}
