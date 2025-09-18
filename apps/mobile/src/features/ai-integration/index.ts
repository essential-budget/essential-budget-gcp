/**
 * AI Integration Feature Module
 *
 * This feature provides AI-powered transaction analysis capabilities
 * that can be used across different parts of the application:
 * - Budget creation from bank transactions
 * - Account import to existing budgets
 * - Transaction matching for planner reconciliation
 */

// Main Component
export { AITransactionAnalysis } from './components/AITransactionAnalysis';
export type { AIAnalysisMode, AIType } from './components/AITransactionAnalysis';

// Services
export { TransactionAnalysisService } from './services/TransactionAnalysisService';
export { PromptGenerationService } from './services/PromptGenerationService';
export type { ColorTheme } from './services/TransactionAnalysisService';

// Hooks
export { useAITransactionHandlers } from './hooks/useAITransactionHandlers';
export { useFileHandling } from './hooks/useFileHandling';
export { useBudgetMode } from './hooks/useBudgetMode';
export { usePlannerMode } from './hooks/usePlannerMode';

// Components (for advanced usage)
export { AILoadingModal } from './components/AILoadingModal';
export { AIErrorModal } from './components/AIErrorModal';
export { FileUploadArea } from './components/FileUploadArea';
export { BudgetFormSection } from './components/BudgetFormSection';
export { IntroCard } from './components/IntroCard';
export { PromptCopySection } from './components/PromptCopySection';
export { PasteResponseSection } from './components/PasteResponseSection';