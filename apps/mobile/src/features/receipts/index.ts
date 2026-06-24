/**
 * Receipts feature (receipt plan 1) - capture, parse review, and the
 * Receipts tab. Suggestion engine and attach flows land in Phase 3.
 */

export { default as ReceiptsPage } from './pages/ReceiptsPage';
export { default as ReceiptReviewModal } from './components/ReceiptReviewModal';
export { default as ItemizeReceiptDialog } from './components/ItemizeReceiptDialog';
export { default as ReceiptListItem } from './components/ReceiptListItem';
export { attachmentState } from './components/ReceiptListItem';
export { useReceipts } from './hooks/useReceipts';
export { useReceiptCapture } from './hooks/useReceiptCapture';
export {
  ReceiptApiService,
  receiptApiService,
} from './services/ReceiptApiService';
export { computeTaxAllocation, formatRate } from './utils/taxAllocation';
