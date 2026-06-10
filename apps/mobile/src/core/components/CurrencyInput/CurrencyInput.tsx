import React, {
  useCallback,
  useEffect,
  useRef,
  useState,
  forwardRef,
} from 'react';
import { IonInput } from '@ionic/react';
import { InputInputEventDetail, IonInputCustomEvent } from '@ionic/core';
import { NumberUtils } from '@/core/utils/NumberUtils';
import { ComponentProps } from 'react';
import FormError from '@/core/components/FormError';

// Extend the IonInput props but override certain properties
type IonInputProps = ComponentProps<typeof IonInput>;

interface CurrencyInputProps
  extends Omit<
    IonInputProps,
    'onIonChange' | 'onIonInput' | 'onIonBlur' | 'value'
  > {
  value: string;
  currency: string;
  onValidityChange?: (inputError: string) => void;
  touched?: boolean;
  onIonInput?: (e: IonInputCustomEvent<InputInputEventDetail>) => void;
  onIonBlur?: (e: IonInputCustomEvent<FocusEvent>) => void;
  onIonChange?: (e: CustomEvent<{ value: string }>) => void;
  labelPosition?: 'fixed' | 'floating' | 'stacked'; // Ionic's standard label positions
  labelSide?: 'left' | 'top'; // Custom prop for label placement
}

const CurrencyInput = forwardRef<HTMLIonInputElement, CurrencyInputProps>(
  (
    {
      value,
      onIonChange,
      onIonInput,
      onIonBlur,
      onValidityChange,
      required = false,
      disabled = false,
      autofocus = false,
      currency,
      touched = false,
      ...restProps
    },
    ref,
  ) => {
    // Track whether component has been initialized
    const isInitialized = useRef(false);

    const [errorMessage, setErrorMessage] = useState('');

    // Format and validate currency value
    const formatCurrencyValue = useCallback(
      (rawValue: string) => {
        if (!rawValue) return { formattedValue: '', error: '' };

        try {
          // Check for validation errors
          const inputError = NumberUtils.validateCurrency(rawValue, currency);

          // Only format if there are no errors
          if (!inputError) {
            const minorUnits = NumberUtils.currencyToMinorUnits(
              rawValue,
              currency,
            );
            const formattedValue = NumberUtils.formatCurrency(
              minorUnits,
              currency,
            );
            return { formattedValue, error: '' };
          }
          return { formattedValue: rawValue, error: inputError };
        } catch {
          return { formattedValue: rawValue, error: 'Error parsing input' };
        }
      },
      [currency],
    );

    // Update parent with new value and validity
    const updateValue = useCallback(
      (formattedValue: string, error: string) => {
        // Create a custom event to match the expected type for onIonChange
        if (onIonChange) {
          const customEvent = new CustomEvent('ionChange', {
            detail: { value: formattedValue },
          });
          onIonChange(customEvent as CustomEvent<{ value: string }>);
        }

        // Notify parent about validity if callback provided
        if (onValidityChange) {
          setErrorMessage(error);
          onValidityChange(error);
        }
      },
      [onIonChange, onValidityChange],
    );

    // Format the value on initial render
    useEffect(() => {
      // Only run this logic once when the component mounts
      if (!isInitialized.current) {
        isInitialized.current = true;

        const { formattedValue, error } = formatCurrencyValue(
          value?.toString() ?? '',
        );

        updateValue(formattedValue, error);
      }
    }, [formatCurrencyValue, updateValue, value]);

    // Handle currency input formatting on blur
    const handleBlur = (e: IonInputCustomEvent<FocusEvent>) => {
      const valueEntered = (e.target.value ?? '').toString();

      if (valueEntered) {
        const { formattedValue, error } = formatCurrencyValue(valueEntered);
        updateValue(formattedValue, error);
      }

      // Allow parent to handle the blur event
      if (onIonBlur) {
        onIonBlur(e);
      }
    };

    useEffect(() => {
      if (value.length === 0 && required && touched) {
        setErrorMessage('Required');
        if (onValidityChange) {
          onValidityChange('Required');
        }
      } else if (errorMessage === 'Required') {
        setErrorMessage('');
      }
    }, [touched, onValidityChange, required, value.length, errorMessage]);

    // Get currency placeholder based on decimal places
    const getDefaultPlaceholder = () => {
      return NumberUtils.formatCurrency(0, currency);
    };

    // Handle currency input validation
    const handleInput = (e: IonInputCustomEvent<InputInputEventDetail>) => {
      const currentValue = (e.detail.value ?? '').toString();

      // Create a custom event to match the expected type for onIonChange
      if (onIonChange) {
        const customEvent = new CustomEvent('ionChange', {
          detail: { value: currentValue },
        });
        onIonChange(customEvent as CustomEvent<{ value: string }>);
      }

      if (touched) {
        // Validate input format as user types
        const inputError = NumberUtils.validateCurrency(currentValue, currency);

        // Notify parent about validity if callback provided
        if (onValidityChange) {
          setErrorMessage(inputError);
          onValidityChange(inputError);
        }
      }

      // Allow parent to handle the input event
      if (onIonInput) {
        onIonInput(e);
      }
    };

    // Validate current value
    const validationError = touched
      ? errorMessage ||
        NumberUtils.validateCurrency(value?.toString() || '', currency)
      : '';

    // Generate validation classes
    return (
      <>
        <IonInput
          ref={ref}
          type="text"
          value={value}
          onIonInput={handleInput}
          onIonBlur={handleBlur}
          placeholder={getDefaultPlaceholder()}
          disabled={disabled}
          required={required}
          autofocus={autofocus}
          autocorrect="off"
          autocapitalize="off"
          {...restProps}
        />
        {validationError && <FormError message={validationError} show={true} />}
      </>
    );
  },
);

CurrencyInput.displayName = 'CurrencyInput';

export default CurrencyInput;
