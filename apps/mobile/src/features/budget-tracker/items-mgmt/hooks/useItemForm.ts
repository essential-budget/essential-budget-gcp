import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import type { Item, Category } from '@my-eb-app/shared/types/budget-tracker';
import type { ScheduleForItemUpdate } from '@my-eb-app/shared/schemas';
import { useFormState } from '@/core/hooks/useFormState';

/** Form data structure for item editing */
export interface ItemFormData {
  id: string;
  bgt: string;
  nm: string;
  des: string;
  act: string;
  cat: string;
  xfr?: string;
  auto: boolean;
  sort: number;
  bnk?: string;
  trk?: boolean;
  sch: ScheduleForItemUpdate[];
}

/** Touched fields for item form validation */
export interface ItemTouchedFields {
  nm: boolean;
  cat: boolean;
  act: boolean;
  xfr: boolean;
}

/** Schedule validation errors for a single schedule */
export interface ScheduleValidationErrors {
  amount?: string;
  onDate?: string;
  startDate?: string;
  selectedDates?: string;
  selectedDays?: string;
  endDate?: string;
}

const DEFAULT_ITEM_FORM: ItemFormData = {
  id: '',
  bgt: '',
  nm: '',
  des: '',
  act: '',
  cat: '',
  xfr: undefined,
  auto: false,
  trk: false,
  sort: 0,
  sch: [
    {
      amt: 0,
      rep: true,
      weekly: false,
      evy: 1,
    },
  ],
};

const DEFAULT_TOUCHED: ItemTouchedFields = {
  nm: false,
  cat: false,
  act: false,
  xfr: false,
};

interface UseItemFormProps {
  item?: Item;
  items: Item[];
  categories: Category[];
  isOpen: boolean;
}

interface UseItemFormResult {
  formData: ItemFormData;
  touched: ItemTouchedFields;
  hasAttemptedSave: boolean;
  isClosingRef: React.RefObject<boolean>;
  isEditing: boolean;
  isFormInitialized: boolean;
  isDuplicateName: boolean;
  isDirty: boolean;
  scheduleValidationErrors: Record<number, ScheduleValidationErrors>;
  isFormValid: boolean;
  isTransferType: boolean;
  setFormData: React.Dispatch<React.SetStateAction<ItemFormData>>;
  setField: <K extends keyof ItemFormData>(field: K, value: ItemFormData[K]) => void;
  markTouched: (field: keyof ItemTouchedFields) => void;
  markAllTouched: () => void;
  setHasAttemptedSave: (value: boolean) => void;
  markAsClosing: () => void;
  resetTouched: () => void;
  handleScheduleChange: (index: number, schedule: ScheduleForItemUpdate) => void;
  handleScheduleValidationChange: (index: number, errors: ScheduleValidationErrors) => void;
  handleAddSchedule: () => string;
  handleDeleteSchedule: (index: number) => void;
  scheduleHasErrors: (index: number) => boolean;
}

/**
 * Hook for managing item form state and validation.
 * Extracts form logic from ItemEditModal for better separation of concerns.
 */
export function useItemForm({
  item,
  items,
  categories,
  isOpen,
}: UseItemFormProps): UseItemFormResult {
  const [isEditing, setIsEditing] = useState(false);
  const [isFormInitialized, setIsFormInitialized] = useState(false);
  const [isDuplicateName, setIsDuplicateName] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const [scheduleValidationErrors, setScheduleValidationErrors] = useState<
    Record<number, ScheduleValidationErrors>
  >({});

  // Store the original item data when form opens to compare against
  // This prevents false positives when item prop changes during editing (e.g., from SSE)
  const originalItemRef = useRef<Item | null>(null);

  const {
    formData,
    touched,
    hasAttemptedSave,
    isClosingRef,
    setField,
    setFormData,
    markTouched,
    markAllTouched,
    resetTouched,
    setHasAttemptedSave,
    markAsClosing,
    resetForm,
  } = useFormState<ItemFormData, ItemTouchedFields>(DEFAULT_ITEM_FORM, DEFAULT_TOUCHED);

  // Reset form when modal opens/closes
  useEffect(() => {
    if (isOpen) {
      isClosingRef.current = false;
      setIsFormInitialized(false);
      if (item) {
        setIsEditing(true);
        // Store deep copy of original item for dirty comparison
        // This prevents false positives if item prop changes during editing
        originalItemRef.current = {
          ...item,
          sch: item.sch ? item.sch.map(s => ({ ...s })) : [],
        };
        resetForm({
          id: item.id,
          bgt: item.bgt,
          nm: item.nm,
          des: item.des || '',
          act: item.act,
          cat: item.cat,
          xfr: item.xfr,
          auto: item.auto,
          sort: item.sort,
          bnk: item.bnk || '',
          trk: item.trk || false,
          sch: item.sch ? [...item.sch] : [],
        });
      } else {
        setIsEditing(false);
        originalItemRef.current = null;
        resetForm(DEFAULT_ITEM_FORM);
      }
      setScheduleValidationErrors({});
      setIsDuplicateName(false);
      setJustSaved(false);
      setTimeout(() => setIsFormInitialized(true), 50);
    } else {
      resetTouched();
      setIsDuplicateName(false);
      originalItemRef.current = null;
      if (justSaved) {
        setJustSaved(false);
      }
    }
  }, [item, item?.nm, isOpen, justSaved, resetForm, resetTouched, isClosingRef]);

  // Check for duplicate name
  useEffect(() => {
    if (!isOpen || justSaved) {
      return;
    }

    if (!formData.nm?.trim()) {
      setIsDuplicateName(false);
      return;
    }

    const duplicate = items.some((i) => {
      if (isEditing && i.id === item?.id) return false;
      if (i.id.startsWith('temp-')) return false;
      return i.nm.toLowerCase() === formData.nm.trim().toLowerCase();
    });

    setIsDuplicateName(duplicate);
  }, [formData.nm, items, isEditing, item, justSaved, isOpen]);

  // Determine if selected category is Transfer type
  const isTransferType = useMemo(() => {
    const selectedCategory = categories.find((c) => c.id === formData.cat);
    return selectedCategory?.typ === 'T';
  }, [categories, formData.cat]);

  // Check if all schedules are valid
  const allSchedulesValid = useCallback((): boolean => {
    for (let i = 0; i < formData.sch.length; i++) {
      const errors = scheduleValidationErrors[i];
      if (errors && Object.keys(errors).length > 0) {
        return false;
      }
    }
    return true;
  }, [formData.sch.length, scheduleValidationErrors]);

  // Check if form has changes (for edit mode)
  // Uses originalItemRef to compare against the item at time of opening,
  // not the current item prop which may have changed from SSE updates
  const hasFieldChanges = useMemo(() => {
    if (!isFormInitialized) return false;

    const originalItem = originalItemRef.current;
    if (!isEditing || !originalItem) return true;

    const normalizeString = (val: string | null | undefined): string => val || '';
    const normalizeBool = (val: boolean | null | undefined): boolean => val || false;

    const nameChanged = formData.nm.trim() !== originalItem.nm.trim();
    const descChanged =
      normalizeString(formData.des).trim() !== normalizeString(originalItem.des).trim();
    const accountChanged = formData.act !== originalItem.act;
    const categoryChanged = formData.cat !== originalItem.cat;
    const autoPayChanged = formData.auto !== originalItem.auto;
    const trackSpendingChanged = normalizeBool(formData.trk) !== normalizeBool(originalItem.trk);
    const bankNameChanged =
      normalizeString(formData.bnk).trim() !== normalizeString(originalItem.bnk).trim();

    // Normalize date to YYYY-MM-DD string for comparison (ignores time/timezone differences)
    const normalizeDate = (d: unknown): string | undefined => {
      if (!d) return undefined;
      // Handle Firestore Timestamp
      if (typeof d === 'object' && d !== null && 'toMillis' in d && typeof (d as { toMillis: unknown }).toMillis === 'function') {
        const ms = (d as { toMillis: () => number }).toMillis();
        return new Date(ms).toISOString().split('T')[0];
      }
      // Handle Date object
      if (d instanceof Date) {
        return d.toISOString().split('T')[0];
      }
      // Handle ISO string or date string
      if (typeof d === 'string') {
        return d.split('T')[0];
      }
      return undefined;
    };

    // Normalize schedule for comparison - must match ScheduleForm's transformations
    // ScheduleForm transforms: undefined → false/1/[] on mount, causing false dirty detection
    const serializeSchedule = (sch: ScheduleForItemUpdate[]) => {
      if (!sch || !Array.isArray(sch)) return '[]';
      return JSON.stringify(
        sch.map((s) => {
          const normalized: Record<string, unknown> = {};
          // Always include these fields with normalized defaults
          normalized.amt = s.amt ?? 0;
          normalized.rep = s.rep ?? false;
          // For recurring schedules, normalize weekly/evy/dts/dys
          // ScheduleForm sets: weekly=false, evy=1, dts=[], dys=[] as defaults
          normalized.weekly = s.weekly ?? false;
          normalized.evy = s.evy ?? 1;
          // Date fields - normalize to YYYY-MM-DD to ignore time/timezone differences
          const onNorm = normalizeDate(s.on);
          if (onNorm) normalized.on = onNorm;
          const begNorm = normalizeDate(s.beg);
          if (begNorm) normalized.beg = begNorm;
          const endNorm = normalizeDate(s.end);
          if (endNorm) normalized.end = endNorm;
          // Normalize arrays - undefined treated as empty
          normalized.dts = JSON.stringify(s.dts ?? []);
          normalized.dys = JSON.stringify(s.dys ?? []);
          return normalized;
        }),
      );
    };

    const schedulesChanged = serializeSchedule(formData.sch) !== serializeSchedule(originalItem.sch);

    return (
      nameChanged ||
      descChanged ||
      accountChanged ||
      categoryChanged ||
      autoPayChanged ||
      trackSpendingChanged ||
      bankNameChanged ||
      schedulesChanged
    );
  }, [isFormInitialized, isEditing, formData]);

  // Track if form has unsaved changes (for canDismiss)
  const isDirty = useMemo(() => {
    if (!isFormInitialized) return false;

    if (isEditing && originalItemRef.current) {
      // For editing, use the detailed field comparison against original item
      return hasFieldChanges;
    } else {
      // For new items, dirty if user has entered any meaningful data
      return (
        formData.nm.trim().length > 0 ||
        formData.des.trim().length > 0 ||
        formData.act.length > 0 ||
        formData.cat.length > 0
      );
    }
  }, [isFormInitialized, isEditing, hasFieldChanges, formData.nm, formData.des, formData.act, formData.cat]);

  // Calculate form validity
  const isFormValid = useMemo(() => {
    if (!isFormInitialized) return false;

    return (
      !!formData.nm?.trim() &&
      !!formData.act &&
      !!formData.cat &&
      formData.sch.length > 0 &&
      !isDuplicateName &&
      allSchedulesValid() &&
      hasFieldChanges &&
      (!isTransferType || (!!formData.xfr && formData.act !== formData.xfr))
    );
  }, [
    isFormInitialized,
    formData.nm,
    formData.act,
    formData.cat,
    formData.sch.length,
    formData.xfr,
    isDuplicateName,
    allSchedulesValid,
    hasFieldChanges,
    isTransferType,
  ]);

  const handleScheduleChange = useCallback(
    (index: number, schedule: ScheduleForItemUpdate) => {
      setFormData((prev) => ({
        ...prev,
        sch: prev.sch.map((s, i) => (i === index ? schedule : s)),
      }));
    },
    [setFormData],
  );

  const handleScheduleValidationChange = useCallback(
    (index: number, errors: ScheduleValidationErrors) => {
      setScheduleValidationErrors((prev) => ({
        ...prev,
        [index]: errors,
      }));
    },
    [],
  );

  const handleAddSchedule = useCallback((): string => {
    const newSchedule: ScheduleForItemUpdate = {
      amt: 0,
      rep: true,
      weekly: false,
      evy: 1,
    };

    const newIndex = formData.sch.length;
    setFormData((prev) => ({
      ...prev,
      sch: [...prev.sch, newSchedule],
    }));

    return `schedule-${newIndex}`;
  }, [formData.sch.length, setFormData]);

  const handleDeleteSchedule = useCallback(
    (index: number) => {
      setFormData((prev) => ({
        ...prev,
        sch: prev.sch.filter((_, i) => i !== index),
      }));

      setScheduleValidationErrors((prev) => {
        const newErrors: Record<number, ScheduleValidationErrors> = {};
        Object.keys(prev).forEach((key) => {
          const keyNum = Number(key);
          if (keyNum < index) {
            newErrors[keyNum] = prev[keyNum];
          } else if (keyNum > index) {
            newErrors[keyNum - 1] = prev[keyNum];
          }
        });
        return newErrors;
      });
    },
    [setFormData],
  );

  const scheduleHasErrors = useCallback(
    (index: number): boolean => {
      const errors = scheduleValidationErrors[index];
      if (!errors) return false;
      return Object.keys(errors).length > 0;
    },
    [scheduleValidationErrors],
  );

  return {
    formData,
    touched,
    hasAttemptedSave,
    isClosingRef,
    isEditing,
    isFormInitialized,
    isDuplicateName,
    isDirty,
    scheduleValidationErrors,
    isFormValid,
    isTransferType,
    setFormData,
    setField,
    markTouched,
    markAllTouched,
    setHasAttemptedSave,
    markAsClosing,
    resetTouched,
    handleScheduleChange,
    handleScheduleValidationChange,
    handleAddSchedule,
    handleDeleteSchedule,
    scheduleHasErrors,
  };
}
