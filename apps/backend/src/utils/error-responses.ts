import { HTTPException } from 'hono/http-exception';

/**
 * Standardized error responses for consistent API error handling.
 * Eliminates inconsistent error patterns across routes.
 */
export const errors = {
  /**
   * 400 Bad Request - Invalid input or malformed request
   */
  badRequest: (message: string, details?: unknown) =>
    new HTTPException(400, { message, cause: details }),

  /**
   * 401 Unauthorized - Authentication required or invalid
   */
  unauthorized: (message = 'Authentication required') =>
    new HTTPException(401, { message }),

  /**
   * 403 Forbidden - User authenticated but not allowed to access resource
   */
  forbidden: (message = 'Access denied') =>
    new HTTPException(403, { message }),

  /**
   * 404 Not Found - Resource does not exist
   */
  notFound: (resource = 'Resource') =>
    new HTTPException(404, { message: `${resource} not found` }),

  /**
   * 409 Conflict - Request conflicts with current state (e.g., duplicate entry)
   */
  conflict: (message: string) =>
    new HTTPException(409, { message }),

  /**
   * 500 Internal Server Error - Unexpected server-side error
   */
  internal: (message = 'Internal server error') =>
    new HTTPException(500, { message }),
};
