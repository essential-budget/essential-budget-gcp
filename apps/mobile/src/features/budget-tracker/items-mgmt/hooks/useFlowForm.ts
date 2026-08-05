import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import type { Flow, Category } from '@my-eb-app/shared/types/budget-tracker';
import type { ScheduleForFlowUpdate } from '@my-eb-app/shared/schemas';
import { useFormState } from '@/core/hooks/useFormState';

/** Form data structure for flow editing */
export interface FlowFormData {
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
  prg?: boolean;
  rng?: boolean;
  sch: ScheduleForFlowUpdate[];
}

/** Touched fields for flow form validation */
export interface FlowTouchedFields {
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

const DEFAULT_FLOW_FORM: FlowFormData = {
  id: '',
  bgt: '',
  nm: '',
  des: '',
  act: '',
  cat: '',
  xfr: undefined,
  auto: false,
  prg: false,
  rng: false,
  sort: 0,
  sch: [
    {
      amt: 0,
      rep: false, // Default to one-time (immediately valid with today's date)
    },
  ],
};

const DEFAULT_TOUCHED: FlowTouchedFields = {
  nm: false,
  cat: false,
  act: false,
  xfr: false,
};

interface UseFlowFormProps {
  flow?: Flow;
  flows: Flow[];
  categories: Category[];
  isOpen: boolean;
}

interface UseFlowFormResult {
  formData: FlowFormData;
  touched: FlowTouchedFields;
  hasAttemptedSave: boolean;
  isClosingRef: React.RefObject<boolean>;
  isEditing: boolean;
  isFormInitialized: boolean;
  isDuplicateName: boolean;
  isDirty: boolean;
  scheduleValidationErrors: Record<number, ScheduleValidationErrors>;
  isFormValid: boolean;
  isTransferType: boolean;
  scheduleKeys: ScheduleKey[];
  setFormData: React.Dispatch<React.SetStateAction<FlowFormData>>;
  setField: <K extends keyof FlowFormData>(
    field: K,
    value: FlowFormData[K],
  ) => void;
  markTouched: (field: keyof FlowTouchedFields) => void;
  markAllTouched: () => void;
  setHasAttemptedSave: (value: boolean) => void;
  markAsClosing: () => void;
  resetTouched: () => void;
  handleScheduleChange: (
    index: number,
    schedule: ScheduleForFlowUpdate,
  ) => void;
  handleScheduleValidationChange: (
    index: number,
    errors: ScheduleValidationErrors,
  ) => void;
  handleAddSchedule: () => string;
  handleDeleteSchedule: (index: number) => void;
  scheduleHasErrors: (index: number) => boolean;
}

export interface ScheduleKey {
  key: string;
  originalIndex: number | null;
}

/** Helper to create a deep copy of a flow for comparison */
function createFlowSnapshot(flow: Flow): Flow {
  return {
    ...flow,
    sch: flow.sch ? flow.sch.map((s) => ({ ...s })) : [],
  };
}

/** Helper to convert flow to form data */
function flowToFormData(flow: Flow): FlowFormData {
  return {
    id: flow.id,
    bgt: flow.bgt,
    nm: flow.nm,
    des: flow.des || '',
    act: flow.act,
    cat: flow.cat,
    xfr: flow.xfr,
    auto: flow.auto,
    sort: flow.sort,
    bnk: flow.bnk || '',
    prg: flow.prg || false,
    rng: flow.rng || false,
    sch: flow.sch ? [...flow.sch] : [],
  };
}

/** Helper to create schedule keys from schedules */
function createScheduleKeys(
  schedules: ScheduleForFlowUpdate[] | undefined,
): ScheduleKey[] {
  if (!schedules || schedules.length === 0) {
    return [
      { key: Math.random().toString(36).substring(2, 9), originalIndex: null },
    ];
  }
  return schedules.map((_, i) => ({
    key: Math.random().toString(36).substring(2, 9),
    originalIndex: i,
  }));
}

/**
 * Hook for managing flow form state and validation.
 * Extracts form logic from FlowEditModal for better separation of concerns.
 */
export function useFlowForm({
  flow,
  flows,
  categories,
  isOpen,
}: UseFlowFormProps): UseFlowFormResult {
  const [isEditing, setIsEditing] = useState(false);
  const [isFormInitialized, setIsFormInitialized] = useState(false);
  const [isDuplicateName, setIsDuplicateName] = useState(false);
  const [scheduleKeys, setScheduleKeys] = useState<ScheduleKey[]>([]);
  const [scheduleValidationErrors, setScheduleValidationErrors] = useState<
    Record<number, ScheduleValidationErrors>
  >({});

  // Store the original flow snapshot when form opens (for dirty comparison)
  const originalFlowRef = useRef<Flow | null>(null);

  // Track previous isOpen to detect open/close transitions
  const prevIsOpenRef = useRef(false);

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
  } = useFormState<FlowFormData, FlowTouchedFields>(
    DEFAULT_FLOW_FORM,
    DEFAULT_TOUCHED,
  );

  // Initialize form when modal opens, cleanup when it closes
  // IMPORTANT: Only depends on isOpen - we read flow inside but don't react to its changes
  useEffect(() => {
    const justOpened = isOpen && !prevIsOpenRef.current;
    const justClosed = !isOpen && prevIsOpenRef.current;

    prevIsOpenRef.current = isOpen;

    if (justOpened) {
      isClosingRef.current = false;
      setIsFormInitialized(false);

      if (flow) {
        setIsEditing(true);
        originalFlowRef.current = createFlowSnapshot(flow);
        resetForm(flowToFormData(flow));
        setScheduleKeys(createScheduleKeys(flow.sch));
      } else {
        setIsEditing(false);
        originalFlowRef.current = null;
        resetForm(DEFAULT_FLOW_FORM);
        setScheduleKeys(createScheduleKeys(undefined));
      }

      setScheduleValidationErrors({});
      setIsDuplicateName(false);

      // Brief delay to allow React to apply all state updates before enabling dirty detection.
      // This prevents false positives from comparing old formData with new originalFlowRef.
      setTimeout(() => {
        setIsFormInitialized(true);
      }, 50);
    }

    if (justClosed) {
      resetTouched();
      setIsDuplicateName(false);
      originalFlowRef.current = null;
    }
  }, [isOpen, flow, resetForm, resetTouched, isClosingRef]);

  // Check for duplicate name
  useEffect(() => {
    if (!isOpen) return;

    if (!formData.nm?.trim()) {
      setIsDuplicateName(false);
      return;
    }

    const originalId = originalFlowRef.current?.id;
    const duplicate = flows.some((i) => {
      if (isEditing && i.id === originalId) return false;
      if (i.id.startsWith('temp-')) return false;
      return i.nm.toLowerCase() === formData.nm.trim().toLowerCase();
    });

    setIsDuplicateName(duplicate);
  }, [formData.nm, flows, isEditing, isOpen]);

  // Determine if selected category is Transfer type
  const isTransferType = useMemo(() => {
    const selectedCategory = categories.find((c) => c.id === formData.cat);
    return selectedCategory?.typ === 'T';
  }, [categories, formData.cat]);

  // Check if all schedules are valid
  const allSchedulesValid = useCallback((): boolean => {
    for (let i = 0; i < formData.sch.length; i++) {
      const errors = scheduleValidationErrors[i];
      if (errors) {
        // Only count fields that have actual error messages
        const hasRealError = Object.values(errors).some((msg) => !!msg);
        if (hasRealError) {
          return false;
        }
      }
    }
    return true;
  }, [formData.sch.length, scheduleValidationErrors]);

  // Check if form has changes (for edit mode)
  // Uses originalFlowRef to compare against the flow at time of opening,
  // not the current flow prop which may have changed from SSE updates
  const hasFieldChanges = useMemo(() => {
    if (!isFormInitialized) {
      return false;
    }

    const originalFlow = originalFlowRef.current;
    if (!isEditing || !originalFlow) {
      return true;
    }

    const normalizeString = (val: string | null | undefined): string =>
      val || '';
    const normalizeBool = (val: boolean | null | undefined): boolean =>
      val || false;

    const nameChanged = formData.nm.trim() !== originalFlow.nm.trim();
    const descChanged =
      normalizeString(formData.des).trim() !==
      normalizeString(originalFlow.des).trim();
    const accountChanged = formData.act !== originalFlow.act;
    const categoryChanged = formData.cat !== originalFlow.cat;
    const autoPayChanged = formData.auto !== originalFlow.auto;
    const progressChanged =
      normalizeBool(formData.prg) !== normalizeBool(originalFlow.prg);
    const rangeChanged =
      normalizeBool(formData.rng) !== normalizeBool(originalFlow.rng);
    const bankNameChanged =
      normalizeString(formData.bnk).trim() !==
      normalizeString(originalFlow.bnk).trim();

    const countChanged =
      formData.sch.length !== (originalFlow.sch?.length || 0);

    // Normalize date to YYYY-MM-DD string for comparison (ignores time/timezone differences)
    const normalizeDate = (d: unknown): string | undefined => {
      if (!d) return undefined;
      // Handle Firestore Timestamp
      if (
        typeof d === 'object' &&
        d !== null &&
        'toMillis' in d &&
        typeof (d as { toMillis: unknown }).toMillis === 'function'
      ) {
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

    // Normalize schedule for comparison - includes ALL schedule fields
    // Normalizes undefined → default values to avoid false dirty detection
    const serializeSchedule = (sch: ScheduleForFlowUpdate[]) => {
      if (!sch || !Array.isArray(sch)) return '[]';
      return JSON.stringify(
        sch.map((s) => {
          const normalized: Record<string, unknown> = {};

          // ID (optional - new schedules don't have one)
          if (s.id) normalized.id = s.id;

          // Core fields
          normalized.amt = s.amt ?? 0;
          normalized.rep = s.rep ?? false;
          normalized.weekly = s.weekly ?? false;
          normalized.evy = s.evy ?? 1;
          normalized.hasEnd = s.hasEnd ?? false;

          // Position tracking
          if (s.startPos !== undefined) normalized.startPos = s.startPos;

          // Date fields - normalize to YYYY-MM-DD to ignore time/timezone differences
          const onNorm = normalizeDate(s.on);
          if (onNorm) normalized.on = onNorm;
          const begNorm = normalizeDate(s.beg);
          if (begNorm) normalized.beg = begNorm;
          const endNorm = normalizeDate(s.end);
          if (endNorm) normalized.end = endNorm;

          // Arrays - normalize undefined to empty, then stringify for stable comparison
          normalized.dts = JSON.stringify(
            [...(s.dts ?? [])].sort((a, b) => a - b),
          );
          normalized.dys = JSON.stringify(
            [...(s.dys ?? [])].sort((a, b) => a - b),
          );
          normalized.res = JSON.stringify(
            [...(s.res ?? [])].sort((a, b) => a - b),
          );
          normalized.del = JSON.stringify(
            [...(s.del ?? [])].sort((a, b) => a - b),
          );

          return normalized;
        }),
      );
    };

    const schedulesChanged =
      serializeSchedule(formData.sch) !== serializeSchedule(originalFlow.sch);

    return (
      countChanged ||
      nameChanged ||
      descChanged ||
      accountChanged ||
      categoryChanged ||
      autoPayChanged ||
      progressChanged ||
      rangeChanged ||
      bankNameChanged ||
      schedulesChanged
    );
  }, [isFormInitialized, isEditing, formData]);

  // Track if form has unsaved changes (for canDismiss)
  const isDirty = useMemo(() => {
    if (!isFormInitialized) return false;

    if (isEditing && originalFlowRef.current) {
      // For editing, use the detailed field comparison against original flow
      return hasFieldChanges;
    } else {
      // For new flows, dirty if user has entered any meaningful data
      return (
        formData.nm.trim().length > 0 ||
        formData.des.trim().length > 0 ||
        formData.act.length > 0 ||
        formData.cat.length > 0
      );
    }
  }, [
    isFormInitialized,
    isEditing,
    hasFieldChanges,
    formData.nm,
    formData.des,
    formData.act,
    formData.cat,
  ]);

  // Calculate form validity
  const isFormValid = useMemo(() => {
    const basicFields =
      !!formData.nm?.trim() && !!formData.act && !!formData.cat;
    const schedulesValid = allSchedulesValid();
    const transferValid =
      !isTransferType || (!!formData.xfr && formData.act !== formData.xfr);

    // Note: We intentionally do NOT require hasSchedules > 0 here.
    // If user deletes all schedules, that's a valid change that should be saveable.
    // The save handler can decide what to do (e.g., delete the flow, or require at least one).
    return (
      isFormInitialized &&
      basicFields &&
      !isDuplicateName &&
      schedulesValid &&
      hasFieldChanges &&
      transferValid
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
    (index: number, schedule: ScheduleForFlowUpdate) => {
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
    const newSchedule: ScheduleForFlowUpdate = {
      amt: 0,
      rep: true,
      weekly: false,
      evy: 1,
    };

    const newKey = Math.random().toString(36).substring(2, 9);
    setScheduleKeys((prev) => [...prev, { key: newKey, originalIndex: null }]);
    setFormData((prev) => ({
      ...prev,
      sch: [...prev.sch, newSchedule],
    }));

    return `schedule-${newKey}`;
  }, [setFormData]);

  const handleDeleteSchedule = useCallback(
    (index: number) => {
      setScheduleKeys((prev) => prev.filter((_, i) => i !== index));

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
    [setFormData, formData.sch.length],
  );

  const scheduleHasErrors = useCallback(
    (index: number): boolean => {
      const errors = scheduleValidationErrors[index];
      if (!errors) return false;
      // Check if any error message is non-empty (consistent with allSchedulesValid)
      return Object.values(errors).some((msg) => !!msg);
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
    scheduleKeys,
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
