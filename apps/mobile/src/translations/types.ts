export type CurrencyErrorType =
  | 'NOT_A_NUMBER'
  | 'MUST_BE_POSITIVE'
  | 'NO_DECIMALS'
  | 'MAX_DECIMALS';

export interface CurrencyErrors {
  NOT_A_NUMBER: string;
  MUST_BE_POSITIVE: string;
  NO_DECIMALS: string;
  MAX_DECIMALS: string;
}

export interface Translations {
  currency: {
    errors: CurrencyErrors;
  };
  // Add other translation categories here
}
