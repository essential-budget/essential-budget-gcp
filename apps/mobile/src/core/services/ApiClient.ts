/**
 * Centralized API Client Service
 * Handles all HTTP requests to the backend with authentication,
 * error handling, retries, and interceptors
 */

import { auth } from '@/core/config/firebase-config';
import { API_CONFIG, buildApiUrl } from '@/config/api';

export interface ApiRequestConfig {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH';
  body?: any;
  headers?: Record<string, string>;
  timeout?: number;
  retries?: number;
  retryDelay?: number;
  skipAuth?: boolean;
}

export interface ApiResponse<T = any> {
  data?: T;
  error?: string;
  status?: number;
}

export class ApiClient {
  private static instance: ApiClient;
  private abortControllers: Map<string, AbortController> = new Map();

  private constructor() {}

  static getInstance(): ApiClient {
    if (!this.instance) {
      this.instance = new ApiClient();
    }
    return this.instance;
  }

  /**
   * Get the current user's ID token for authentication
   */
  private async getAuthToken(): Promise<string | null> {
    try {
      const currentUser = auth.currentUser;
      if (!currentUser) {
        console.warn('ApiClient: No authenticated user');
        return null;
      }

      // Get fresh ID token
      const token = await currentUser.getIdToken();
      return token;
    } catch (error) {
      console.error('ApiClient: Failed to get auth token:', error);
      return null;
    }
  }

  /**
   * Build headers for the request
   */
  private async buildHeaders(config: ApiRequestConfig): Promise<Headers> {
    const headers = new Headers({
      ...API_CONFIG.headers,
      ...config.headers,
    });

    // Add authentication token if not skipped
    if (!config.skipAuth) {
      const token = await this.getAuthToken();
      if (token) {
        headers.set('Authorization', `Bearer ${token}`);
      }
    }

    // Add correlation ID for tracing (optional)
    const correlationId = this.generateCorrelationId();
    headers.set('X-Correlation-ID', correlationId);

    return headers;
  }

  /**
   * Generate a correlation ID for request tracing
   */
  private generateCorrelationId(): string {
    return `${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
  }

  /**
   * Execute HTTP request with retries
   */
  private async executeRequest<T>(
    url: string,
    config: ApiRequestConfig,
    attempt: number = 1
  ): Promise<ApiResponse<T>> {
    const maxRetries = config.retries ?? API_CONFIG.request.retries;
    const retryDelay = config.retryDelay ?? API_CONFIG.request.retryDelay;
    const timeout = config.timeout ?? API_CONFIG.request.timeout;

    // Create abort controller for timeout
    const abortController = new AbortController();
    const requestId = `${url}-${Date.now()}`;
    this.abortControllers.set(requestId, abortController);

    // Set timeout
    const timeoutId = setTimeout(() => {
      abortController.abort();
    }, timeout);

    try {
      const headers = await this.buildHeaders(config);

      const requestOptions: RequestInit = {
        method: config.method || 'GET',
        headers,
        signal: abortController.signal,
      };

      // Add body for non-GET requests
      if (config.body && config.method !== 'GET') {
        requestOptions.body = JSON.stringify(config.body);
      }

      const response = await fetch(url, requestOptions);

      // Clear timeout
      clearTimeout(timeoutId);
      this.abortControllers.delete(requestId);

      // Handle response
      if (!response.ok) {
        // Handle specific error codes
        if (response.status === 401) {
          // Token might be expired, try to refresh
          const currentUser = auth.currentUser;
          if (currentUser) {
            await currentUser.getIdToken(true); // Force refresh

            // Retry once with new token
            if (attempt === 1) {
              return this.executeRequest<T>(url, config, attempt + 1);
            }
          }
        }

        const errorText = await response.text();
        let errorMessage: string;

        try {
          const errorJson = JSON.parse(errorText);
          errorMessage = errorJson.error || errorJson.message || `HTTP ${response.status}`;
        } catch {
          errorMessage = errorText || `HTTP ${response.status}`;
        }

        return {
          error: errorMessage,
          status: response.status,
        };
      }

      // Parse successful response
      const contentType = response.headers.get('content-type');
      let data: T;

      if (contentType?.includes('application/json')) {
        data = await response.json();
      } else {
        data = await response.text() as any;
      }

      return {
        data,
        status: response.status,
      };

    } catch (error: any) {
      clearTimeout(timeoutId);
      this.abortControllers.delete(requestId);

      // Handle network errors and retries
      if (error.name === 'AbortError') {
        return {
          error: 'Request timeout',
          status: 408,
        };
      }

      // Retry on network errors
      if (attempt < maxRetries && this.isRetryableError(error)) {
        await this.delay(retryDelay * attempt); // Exponential backoff
        return this.executeRequest<T>(url, config, attempt + 1);
      }

      return {
        error: error.message || 'Network error',
        status: 0,
      };
    }
  }

  /**
   * Check if error is retryable
   */
  private isRetryableError(error: any): boolean {
    // Network errors, timeouts, and 5xx errors are retryable
    return (
      error.name === 'NetworkError' ||
      error.name === 'TypeError' || // Often indicates network issues
      error.message?.includes('network') ||
      error.message?.includes('fetch')
    );
  }

  /**
   * Delay helper for retries
   */
  private delay(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  /**
   * Cancel a specific request
   */
  cancelRequest(url: string): void {
    const controller = Array.from(this.abortControllers.entries())
      .find(([key]) => key.startsWith(url))?.[1];

    if (controller) {
      controller.abort();
    }
  }

  /**
   * Cancel all pending requests
   */
  cancelAllRequests(): void {
    this.abortControllers.forEach(controller => controller.abort());
    this.abortControllers.clear();
  }

  // Public API methods

  /**
   * GET request
   */
  async get<T = any>(endpoint: string, config: ApiRequestConfig = {}): Promise<ApiResponse<T>> {
    const url = buildApiUrl(endpoint);
    return this.executeRequest<T>(url, { ...config, method: 'GET' });
  }

  /**
   * POST request
   */
  async post<T = any>(endpoint: string, data?: any, config: ApiRequestConfig = {}): Promise<ApiResponse<T>> {
    const url = buildApiUrl(endpoint);
    return this.executeRequest<T>(url, { ...config, method: 'POST', body: data });
  }

  /**
   * PUT request
   */
  async put<T = any>(endpoint: string, data?: any, config: ApiRequestConfig = {}): Promise<ApiResponse<T>> {
    const url = buildApiUrl(endpoint);
    return this.executeRequest<T>(url, { ...config, method: 'PUT', body: data });
  }

  /**
   * DELETE request
   */
  async delete<T = any>(endpoint: string, config: ApiRequestConfig = {}): Promise<ApiResponse<T>> {
    const url = buildApiUrl(endpoint);
    return this.executeRequest<T>(url, { ...config, method: 'DELETE' });
  }

  /**
   * PATCH request
   */
  async patch<T = any>(endpoint: string, data?: any, config: ApiRequestConfig = {}): Promise<ApiResponse<T>> {
    const url = buildApiUrl(endpoint);
    return this.executeRequest<T>(url, { ...config, method: 'PATCH', body: data });
  }

  /**
   * Batch request helper
   */
  async batch<T = any>(operations: Array<{
    endpoint: string;
    method?: ApiRequestConfig['method'];
    data?: any;
  }>): Promise<ApiResponse<T[]>> {
    // Execute all operations in parallel
    const promises = operations.map(op => {
      switch (op.method) {
        case 'POST':
          return this.post(op.endpoint, op.data);
        case 'PUT':
          return this.put(op.endpoint, op.data);
        case 'DELETE':
          return this.delete(op.endpoint);
        case 'PATCH':
          return this.patch(op.endpoint, op.data);
        default:
          return this.get(op.endpoint);
      }
    });

    try {
      const results = await Promise.all(promises);

      // Check if any request failed
      const errors = results.filter(r => r.error);
      if (errors.length > 0) {
        return {
          error: `Batch operation failed: ${errors.map(e => e.error).join(', ')}`,
          status: 207, // Multi-status
        };
      }

      return {
        data: results.map(r => r.data) as T[],
        status: 200,
      };
    } catch (error: any) {
      return {
        error: error.message || 'Batch operation failed',
        status: 500,
      };
    }
  }
}

// Export singleton instance
export const apiClient = ApiClient.getInstance();