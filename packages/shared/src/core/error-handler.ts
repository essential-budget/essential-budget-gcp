import { ERROR_CODES } from '../constants';

export class AppError extends Error {
  constructor(
    public code: string,
    message: string,
    public statusCode: number = 500,
    public details?: unknown
  ) {
    super(message);
    this.name = 'AppError';
    Object.setPrototypeOf(this, AppError.prototype);
  }
}

export class ValidationError extends AppError {
  constructor(message: string, details?: unknown) {
    super(ERROR_CODES.VALIDATION_ERROR, message, 400, details);
    this.name = 'ValidationError';
  }
}

export class UnauthorizedError extends AppError {
  constructor(message: string = 'Unauthorized') {
    super(ERROR_CODES.UNAUTHORIZED, message, 401);
    this.name = 'UnauthorizedError';
  }
}

export class ForbiddenError extends AppError {
  constructor(message: string = 'Forbidden') {
    super(ERROR_CODES.FORBIDDEN, message, 403);
    this.name = 'ForbiddenError';
  }
}

export class NotFoundError extends AppError {
  constructor(resource: string) {
    super(ERROR_CODES.NOT_FOUND, `${resource} not found`, 404);
    this.name = 'NotFoundError';
  }
}

export class RateLimitError extends AppError {
  constructor(message: string = 'Rate limit exceeded') {
    super(ERROR_CODES.RATE_LIMIT_EXCEEDED, message, 429);
    this.name = 'RateLimitError';
  }
}

export class OCRError extends AppError {
  constructor(message: string, details?: unknown) {
    super(ERROR_CODES.OCR_FAILED, message, 500, details);
    this.name = 'OCRError';
  }
}

export class ReceiptProcessingError extends AppError {
  constructor(message: string, details?: unknown) {
    super(ERROR_CODES.RECEIPT_PROCESSING_FAILED, message, 500, details);
    this.name = 'ReceiptProcessingError';
  }
}

export function isAppError(error: unknown): error is AppError {
  return error instanceof AppError;
}

export function handleError(error: unknown): AppError {
  if (isAppError(error)) {
    return error;
  }

  if (error instanceof Error) {
    return new AppError(
      ERROR_CODES.INTERNAL_ERROR,
      error.message,
      500,
      { originalError: error.stack }
    );
  }

  return new AppError(
    ERROR_CODES.INTERNAL_ERROR,
    'An unexpected error occurred',
    500,
    { originalError: error }
  );
}