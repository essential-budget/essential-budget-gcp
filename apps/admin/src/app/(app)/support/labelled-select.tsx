'use client';

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

/**
 * The module's one dropdown (slice plan representation decision 8: a
 * `select`, never a `dropdown-menu`).
 *
 * The queue's two filters, the ticket's status and category editors and the
 * composer's macro picker are the same control with different options, and a
 * second copy of this markup is how one of them ends up without an
 * accessible name, or with a different trigger size, or narrowing Base UI's
 * `unknown` value in its own way. ONE narrowing point, here: every item in
 * `options` is a `T`, which is the fact that makes the cast safe.
 *
 * The `label` is the accessible name of the trigger, so a screen reader and
 * a test both address it by the same words - which come from `strings.ts`,
 * never from here (R11).
 */
export function LabelledSelect<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled = false,
}: {
  label: string;
  value: T;
  options: ReadonlyArray<{ value: T; label: string }>;
  onChange: (value: T) => void;
  /** Locked while a write is in flight, so a change cannot be rebased away. */
  disabled?: boolean;
}) {
  return (
    <Select
      items={[...options]}
      value={value}
      disabled={disabled}
      onValueChange={(next) => onChange(next as T)}
    >
      <SelectTrigger size="sm" aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
