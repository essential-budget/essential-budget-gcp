/**
 * BudgetFormSection copy (flow-terminology slice 2.2).
 *
 * The Schedule Start Date info tooltip is the twin of RestoreModal's already
 * renamed copy: it must say "recurring flows", not "recurring items". The
 * section renders real; FieldLabel is stubbed to surface its info text, and
 * the theme/icon-set pickers (their own service-backed units) are stubbed.
 */

import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('@/core/components/FieldLabel', () => ({
  default: ({ label, info }: { label: string; info?: React.ReactNode }) => (
    <div>
      <span>{label}</span>
      {info && <span>{info}</span>}
    </div>
  ),
}));
vi.mock('@/core/components/DatePicker', () => ({
  default: ({ value }: { value?: string }) => (
    <input data-testid="date-picker" readOnly value={value ?? ''} />
  ),
}));
vi.mock('./ThemeSelectField', () => ({ default: () => null }));
vi.mock('./IconSetSelectField', () => ({ default: () => null }));
vi.mock('@ionic/react', () => ({
  IonItem: ({ children }: any) => <div>{children}</div>,
  IonInput: ({ value }: any) => <input readOnly value={value ?? ''} />,
}));

import { BudgetFormSection } from './BudgetFormSection';

describe('BudgetFormSection copy', () => {
  it('says "recurring flows" (not "recurring items") in the schedule info', () => {
    render(
      <BudgetFormSection
        mode="budget"
        formData={{ name: 'My Budget', cur: 'USD' }}
        touched={{ name: false, cur: false }}
        isDuplicateName={false}
        onFormChange={vi.fn()}
        onFieldBlur={vi.fn()}
      />,
    );

    expect(screen.getByText('Schedule Start Date')).toBeInTheDocument();
    expect(
      screen.getByText(
        'All recurring flows will be rescheduled starting from this date',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/recurring items/)).toBeNull();
  });
});
