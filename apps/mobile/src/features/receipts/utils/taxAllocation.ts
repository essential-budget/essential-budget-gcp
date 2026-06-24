/**
 * Re-export of the shared D12 tax allocation math. The implementation
 * lives in packages/shared so the backend tax report (7.10) and this UI
 * compute identical numbers.
 */
export {
  computeTaxAllocation,
  formatRate,
  isVatInclusiveCountry,
  type TaxAllocation,
} from '@my-eb-app/shared';
