import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

// IconButton renders a real <button> with aria-label so testing-library
// can find it by role+name. We forward icon and disabled so the test
// can also assert which icon is in which slot.
vi.mock('@/core/components/IconButton', () => ({
  IconButton: ({ ariaLabel, onClick, icon, disabled }: any) => (
    <button
      type="button"
      aria-label={ariaLabel}
      data-icon={icon}
      disabled={disabled}
      onClick={onClick}
    />
  ),
}));

vi.mock('@/core/components/FieldLabel', () => ({
  __esModule: true,
  default: ({ label }: any) => <label>{label}</label>,
}));

vi.mock('@/core/components/FormError', () => ({
  __esModule: true,
  default: ({ message, show }: any) =>
    show ? <span role="alert">{message}</span> : null,
}));

vi.mock('@/core/components/CurrencyInput', () => ({
  __esModule: true,
  default: ({ value, onIonChange, onIonBlur, currency }: any) => (
    <input
      data-testid="currency-input"
      data-currency={currency}
      value={value || ''}
      onChange={(e: any) =>
        onIonChange?.({ detail: { value: e.target.value } })
      }
      onBlur={() => onIonBlur?.()}
    />
  ),
}));

vi.mock('@/core/components/DatePicker/DatePicker', () => ({
  __esModule: true,
  default: ({ value, onChange, onFocus }: any) => (
    <input
      data-testid="date-picker"
      value={value || ''}
      onChange={(e: any) => onChange?.(e.target.value)}
      onFocus={() => onFocus?.()}
    />
  ),
}));

vi.mock('@ionic/react', () => ({
  IonInput: ({ value, onIonInput, placeholder }: any) => (
    <input
      data-testid="description-input"
      placeholder={placeholder}
      value={value || ''}
      onChange={(e: any) =>
        onIonInput?.({ detail: { value: e.target.value } })
      }
    />
  ),
}));

import InlineTransactionForm from './InlineTransactionForm';

function makeProps(overrides: Partial<Parameters<typeof InlineTransactionForm>[0]> = {}) {
  return {
    formData: {
      amount: '50.00',
      date: '2026-05-02T12:00:00.000Z',
      description: 'Coffee',
    },
    onChange: vi.fn(),
    touched: { amount: false, date: false },
    onTouched: vi.fn(),
    currency: 'USD',
    onCancel: vi.fn(),
    onSave: vi.fn(),
    ...overrides,
  };
}

describe('InlineTransactionForm — field rendering', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders the date, amount, and description fields with the provided values', () => {
    render(<InlineTransactionForm {...makeProps()} />);
    expect(
      (screen.getByTestId('date-picker') as HTMLInputElement).value,
    ).toBe('2026-05-02T12:00:00.000Z');
    expect(
      (screen.getByTestId('currency-input') as HTMLInputElement).value,
    ).toBe('50.00');
    expect(
      (screen.getByTestId('description-input') as HTMLInputElement).value,
    ).toBe('Coffee');
  });

  it('passes the currency through to the amount input', () => {
    render(<InlineTransactionForm {...makeProps({ currency: 'EUR' })} />);
    expect(
      screen.getByTestId('currency-input').getAttribute('data-currency'),
    ).toBe('EUR');
  });

  it('shows a Required error on the date when touched and empty', () => {
    render(
      <InlineTransactionForm
        {...makeProps({
          formData: {
            amount: '50.00',
            date: '',
            description: 'Coffee',
          },
          touched: { amount: false, date: true },
        })}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Required');
  });

  it('does not show a Required error when the date is empty but not touched', () => {
    render(
      <InlineTransactionForm
        {...makeProps({
          formData: {
            amount: '50.00',
            date: '',
            description: 'Coffee',
          },
          touched: { amount: false, date: false },
        })}
      />,
    );
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('InlineTransactionForm — corner action buttons', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('invokes onSave when the floppy-disk Save icon is clicked', () => {
    const onSave = vi.fn();
    render(<InlineTransactionForm {...makeProps({ onSave })} />);
    fireEvent.click(
      screen.getByRole('button', { name: 'Save transaction' }),
    );
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it('invokes onCancel when the X icon is clicked', () => {
    const onCancel = vi.fn();
    render(<InlineTransactionForm {...makeProps({ onCancel })} />);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('renders Save first then Cancel (left → right in the corner cluster)', () => {
    render(<InlineTransactionForm {...makeProps()} />);
    const buttons = screen.getAllByRole('button');
    // The form only has two role=button elements (the two icons); the
    // mocked field components render <input> not <button>. Save should
    // be first in DOM order so it's the leftmost in the cluster.
    expect(buttons).toHaveLength(2);
    expect(buttons[0]).toHaveAttribute('aria-label', 'Save transaction');
    expect(buttons[1]).toHaveAttribute('aria-label', 'Cancel');
  });
});

describe('InlineTransactionForm — change propagation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('calls onChange with an updater that sets the description', () => {
    const onChange = vi.fn();
    const props = makeProps({ onChange });
    render(<InlineTransactionForm {...props} />);

    fireEvent.change(screen.getByTestId('description-input'), {
      target: { value: 'New description' },
    });

    expect(onChange).toHaveBeenCalledTimes(1);
    // onChange is a SetStateAction; call it with the current formData
    // to see the resulting state.
    const updater = onChange.mock.calls[0][0];
    const next = typeof updater === 'function' ? updater(props.formData) : updater;
    expect(next.description).toBe('New description');
    expect(next.amount).toBe('50.00'); // other fields preserved
    expect(next.date).toBe('2026-05-02T12:00:00.000Z');
  });

  it('calls onChange with an updater that sets the amount, and onTouched on blur', () => {
    const onChange = vi.fn();
    const onTouched = vi.fn();
    const props = makeProps({ onChange, onTouched });
    render(<InlineTransactionForm {...props} />);

    fireEvent.change(screen.getByTestId('currency-input'), {
      target: { value: '99.99' },
    });
    fireEvent.blur(screen.getByTestId('currency-input'));

    expect(onChange).toHaveBeenCalledTimes(1);
    const changeUpdater = onChange.mock.calls[0][0];
    const nextChange =
      typeof changeUpdater === 'function'
        ? changeUpdater(props.formData)
        : changeUpdater;
    expect(nextChange.amount).toBe('99.99');

    expect(onTouched).toHaveBeenCalledTimes(1);
    const touchUpdater = onTouched.mock.calls[0][0];
    const nextTouch =
      typeof touchUpdater === 'function'
        ? touchUpdater(props.touched)
        : touchUpdater;
    expect(nextTouch.amount).toBe(true);
    expect(nextTouch.date).toBe(false); // other field unchanged
  });

  it('calls onChange with an updater that sets the date, and onTouched on the same event', () => {
    const onChange = vi.fn();
    const onTouched = vi.fn();
    const props = makeProps({ onChange, onTouched });
    render(<InlineTransactionForm {...props} />);

    fireEvent.change(screen.getByTestId('date-picker'), {
      target: { value: '2026-06-01T12:00:00.000Z' },
    });

    expect(onChange).toHaveBeenCalledTimes(1);
    const changeUpdater = onChange.mock.calls[0][0];
    const nextChange =
      typeof changeUpdater === 'function'
        ? changeUpdater(props.formData)
        : changeUpdater;
    expect(nextChange.date).toBe('2026-06-01T12:00:00.000Z');

    expect(onTouched).toHaveBeenCalledTimes(1);
    const touchUpdater = onTouched.mock.calls[0][0];
    const nextTouch =
      typeof touchUpdater === 'function'
        ? touchUpdater(props.touched)
        : touchUpdater;
    expect(nextTouch.date).toBe(true);
  });
});
