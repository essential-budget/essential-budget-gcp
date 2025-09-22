export declare class AppError extends Error {
    code: string;
    statusCode: number;
    details?: unknown | undefined;
    constructor(code: string, message: string, statusCode?: number, details?: unknown | undefined);
}
export declare class ValidationError extends AppError {
    constructor(message: string, details?: unknown);
}
export declare class UnauthorizedError extends AppError {
    constructor(message?: string);
}
export declare class ForbiddenError extends AppError {
    constructor(message?: string);
}
export declare class NotFoundError extends AppError {
    constructor(resource: string);
}
export declare class RateLimitError extends AppError {
    constructor(message?: string);
}
export declare class OCRError extends AppError {
    constructor(message: string, details?: unknown);
}
export declare class ReceiptProcessingError extends AppError {
    constructor(message: string, details?: unknown);
}
export declare function isAppError(error: unknown): error is AppError;
export declare function handleError(error: unknown): AppError;
//# sourceMappingURL=error-handler.d.ts.map