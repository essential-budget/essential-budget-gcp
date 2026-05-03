import React from 'react';
import { IonInput } from '@ionic/react';
import { IconButton } from '@/core/components/IconButton';
import FieldLabel from '@/core/components/FieldLabel';
import FormError from '@/core/components/FormError';
import CurrencyInput from '@/core/components/CurrencyInput';
import DatePicker from '@/core/components/DatePicker/DatePicker';

/**
 * Shape of the in-progress transaction the form is editing. The parent
 * (ItemEventEditModal) owns this state because the keyboard shortcuts
 * (Enter to save, Escape to cancel) are wired at the modal level.
 */
export interface TransactionFormData {
  amount: string;
  date: string;
  description: string;
}

export interface TransactionFormTouched {
  amount: boolean;
  date: boolean;
}

interface InlineTransactionFormProps {
  formData: TransactionFormData;
  onChange: React.Dispatch<React.SetStateAction<TransactionFormData>>;
  touched: TransactionFormTouched;
  onTouched: React.Dispatch<React.SetStateAction<TransactionFormTouched>>;
  currency: string;
  onCancel: () => void;
  onSave: () => void;
}

/**
 * Inline form used both for adding a new transaction and for editing an
 * existing one. The Date and Amount fields share the top row; the X
 * (cancel) and Save icon buttons live absolutely in the form box's
 * top-right corner so the bottom of the form is just the Description
 * field. There is no inline Delete; transactions are deleted from the
 * list row's Trash icon.
 */
const InlineTransactionForm: React.FC<InlineTransactionFormProps> = ({
  formData,
  onChange,
  touched,
  onTouched,
  currency,
  onCancel,
  onSave,
}) => {
  const iconBtnStyle: React.CSSProperties = {
    width: '36px',
    height: '36px',
    minWidth: '36px',
    minHeight: '36px',
  };

  return (
    <div
      style={{
        position: 'relative',
        padding: '8px',
        border: '2px solid var(--ion-color-primary)',
        borderRadius: '8px',
        marginBottom: '8px',
        backgroundColor: 'var(--ion-background-color)',
      }}
    >
      {/* Top-right action cluster: floppy saves, X cancels. Both render
          in primary color to match the surrounding labels. */}
      <div
        style={{
          position: 'absolute',
          top: '4px',
          right: '4px',
          display: 'flex',
          gap: '4px',
          zIndex: 1,
        }}
      >
        <IconButton
          icon="Save"
          ariaLabel="Save transaction"
          onClick={onSave}
          style={iconBtnStyle}
          iconStyle={{ color: 'var(--ion-color-primary)' }}
        />
        <IconButton
          icon="X"
          ariaLabel="Cancel"
          onClick={onCancel}
          style={iconBtnStyle}
          iconStyle={{ color: 'var(--ion-color-primary)' }}
        />
      </div>

      {/* Date + Amount fields. Side-by-side on roomy screens, stacked
          on phones (see .inline-transaction-fields in the SCSS).
          paddingRight reserves space for the absolutely-positioned
          buttons above so the inputs don't sit underneath them. */}
      <div
        className="inline-transaction-fields"
        style={{
          display: 'flex',
          gap: '12px',
          marginBottom: '8px',
          paddingRight: '88px',
        }}
      >
        <div style={{ flex: 1 }}>
          <FieldLabel label="Date" required={true} stacked={true} />
          <DatePicker
            value={formData.date}
            onChange={(value) => {
              onChange((prev) => ({ ...prev, date: value || '' }));
              onTouched((prev) => ({ ...prev, date: true }));
            }}
            onFocus={() =>
              onTouched((prev) => ({ ...prev, date: true }))
            }
            presentation="date"
          />
          <FormError
            message="Required"
            show={touched.date && !formData.date}
          />
        </div>

        <div style={{ flex: 1 }}>
          <FieldLabel label="Amount" required={true} stacked={true} />
          <CurrencyInput
            value={formData.amount}
            onIonChange={(e: CustomEvent<{ value: string }>) => {
              onChange((prev) => ({ ...prev, amount: e.detail.value }));
            }}
            onIonBlur={() =>
              onTouched((prev) => ({ ...prev, amount: true }))
            }
            required={true}
            disabled={false}
            currency={currency}
            touched={touched.amount}
          />
        </div>
      </div>

      {/* Description spans the full width; no right-padding because
          the corner buttons sit above the Date/Amount row only. */}
      <div>
        <FieldLabel
          label="Description (optional)"
          required={false}
          stacked={true}
        />
        <IonInput
          value={formData.description}
          onIonInput={(e) =>
            onChange((prev) => ({
              ...prev,
              description: e.detail.value!,
            }))
          }
          placeholder="e.g., SuperMart grocery purchase"
          maxlength={100}
          className="no-underline"
          style={{
            '--background': 'var(--ion-color-light)',
            '--padding-start': '8px',
            '--padding-end': '8px',
            borderRadius: '4px',
          }}
        />
      </div>
    </div>
  );
};

export default InlineTransactionForm;
