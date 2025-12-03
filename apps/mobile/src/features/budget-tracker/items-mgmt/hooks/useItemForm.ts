import { useState, useEffect, useMemo, useCallback } from 'react';
import type { Item, Category } from '@my-eb-app/shared/types/budget-tracker';
import type { ScheduleBase } from '@my-eb-app/shared/schemas';
import { DateUtils } from '@my-eb-app/shared';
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
  sch: ScheduleBase[];
  res?: number[];
  del?: number[];
  needsClearChanges?: boolean;
  hasSignificantScheduleChange?: boolean;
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
  res: [],
  del: [],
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
  handleScheduleChange: (index: number, schedule: ScheduleBase) => void;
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
          res: item.res ? [...item.res] : [],
          del: item.del ? [...item.del] : [],
        });
      } else {
        setIsEditing(false);
        resetForm(DEFAULT_ITEM_FORM);
      }
      setScheduleValidationErrors({});
      setIsDuplicateName(false);
      setJustSaved(false);
      setTimeout(() => setIsFormInitialized(true), 50);
    } else {
      resetTouched();
      setIsDuplicateName(false);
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
  const hasFieldChanges = useMemo(() => {
    if (!isFormInitialized) return false;
    if (!isEditing || !item) return true;

    const normalizeString = (val: string | null | undefined): string => val || '';
    const normalizeBool = (val: boolean | null | undefined): boolean => val || false;

    const nameChanged = formData.nm.trim() !== item.nm.trim();
    const descChanged =
      normalizeString(formData.des).trim() !== normalizeString(item.des).trim();
    const accountChanged = formData.act !== item.act;
    const categoryChanged = formData.cat !== item.cat;
    const autoPayChanged = formData.auto !== item.auto;
    const trackSpendingChanged = normalizeBool(formData.trk) !== normalizeBool(item.trk);
    const bankNameChanged =
      normalizeString(formData.bnk).trim() !== normalizeString(item.bnk).trim();

    const serializeSchedule = (sch: ScheduleBase[]) => {
      if (!sch || !Array.isArray(sch)) return '[]';
      return JSON.stringify(
        // Use 'any' to handle Firestore Timestamp objects that may have toMillis()
        sch.map((s: any) => {
          const normalized: Record<string, unknown> = {};
          if (s.amt !== undefined) normalized.amt = s.amt;
          if (s.rep !== undefined) normalized.rep = s.rep;
          if (s.weekly !== undefined) normalized.weekly = s.weekly;
          if (s.evy !== undefined) normalized.evy = s.evy;
          if (s.beg) {
            normalized.beg = s.beg.toMillis ? s.beg.toMillis() : s.beg;
          }
          if (s.end) {
            normalized.end = s.end.toMillis ? s.end.toMillis() : s.end;
          }
          if (s.dts !== undefined) normalized.dts = s.dts;
          if (s.dys !== undefined) normalized.dys = s.dys;
          return normalized;
        }),
      );
    };

    const schedulesChanged = serializeSchedule(formData.sch) !== serializeSchedule(item.sch);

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
  }, [isFormInitialized, isEditing, item, formData]);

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

  // Detect significant schedule changes that require user confirmation
  const hasSignificantScheduleChange = useCallback(
    (oldSchedule: ScheduleBase, newSchedule: ScheduleBase): boolean => {
      if (oldSchedule.rep !== newSchedule.rep) return true;
      if (oldSchedule.weekly !== newSchedule.weekly) return true;

      if (oldSchedule.rep) {
        if (oldSchedule.weekly) {
          const oldDays = oldSchedule.dys?.join(',') || '';
          const newDays = newSchedule.dys?.join(',') || '';
          if (oldDays !== newDays) return true;
        } else {
          const oldDates = oldSchedule.dts?.join(',') || '';
          const newDates = newSchedule.dts?.join(',') || '';
          if (oldDates !== newDates) return true;
        }
        if (oldSchedule.evy !== newSchedule.evy) return true;
      } else {
        const areEqual = DateUtils.compare(oldSchedule.on, newSchedule.on) === 0;
        if (!areEqual) return true;
      }

      return false;
    },
    [],
  );

  const handleScheduleChange = useCallback(
    (index: number, schedule: ScheduleBase) => {
      const oldSchedule = formData.sch[index];

      setFormData((prev) => {
        const newFormData = {
          ...prev,
          sch: prev.sch.map((s, i) => (i === index ? schedule : s)),
        };

        if (isEditing && oldSchedule && hasSignificantScheduleChange(oldSchedule, schedule)) {
          newFormData.hasSignificantScheduleChange = true;
        }

        return newFormData;
      });
    },
    [formData.sch, isEditing, hasSignificantScheduleChange, setFormData],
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
    const newSchedule: ScheduleBase = {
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
