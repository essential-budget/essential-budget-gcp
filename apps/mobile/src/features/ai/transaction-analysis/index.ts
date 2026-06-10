/**
 * AI Integration Feature Module
 *
 * This feature provides AI-powered transaction analysis capabilities
 * that can be used across different parts of the application:
 * - Budget creation from bank transactions
 * - Account import to existing budgets
 * - Transaction matching for planner reconciliation
 */

// Main Components
export { ReconciliationDialog } from './components/ReconciliationDialog';
export type { ReconciliationMode } from './components/ReconciliationDialog';

// Services
export { TransactionAnalysisService } from './services/TransactionAnalysisService';
export { PromptGenerationService } from '@my-eb-app/shared';

// Hooks
export { useAITransactionHandlers } from './hooks/useAITransactionHandlers';
export { useFileHandling } from './hooks/useFileHandling';
export { usePlannerMode } from './hooks/usePlannerMode';
export { useReconciliationLauncher } from './hooks/useReconciliationLauncher';
export type { UseReconciliationLauncherReturn } from './hooks/useReconciliationLauncher';

// Components (for advanced usage)
export { AIErrorModal } from './components/AIErrorModal';
export { FileUploadArea } from './components/FileUploadArea';
export { BudgetFormSection } from './components/BudgetFormSection';
export { PromptCopySection } from './components/PromptCopySection';
export { PasteResponseSection } from './components/PasteResponseSection';
export { ErrorBoundary } from './components/ErrorBoundary';
