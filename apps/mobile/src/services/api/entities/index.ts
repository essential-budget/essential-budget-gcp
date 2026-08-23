/**
 * Entity API Services - Barrel Export
 *
 * These services handle entity-specific API operations:
 * - Budget, Account, Category, Flow CRUD
 * - Flow event changes
 * - History management
 * - The in-app error log's "Report Error" call
 */

export { BudgetApiService } from './BudgetApiService';
export { AccountApiService } from './AccountApiService';
export { CategoryApiService } from './CategoryApiService';
export { FlowApiService } from './FlowApiService';
export { ChangeApiService } from './ChangeApiService';
export { HistoryApiService } from './HistoryApiService';
export { ThemeApiService } from './ThemeApiService';
export { IconSetApiService } from './IconSetApiService';
export { FontApiService, fontApiService } from './FontApiService';
export { ProfileApiService } from './ProfileApiService';
export { ErrorReportApiService, errorReportApi } from './ErrorReportApiService';
