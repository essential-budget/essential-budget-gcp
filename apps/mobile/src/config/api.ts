/**
 * API Configuration for the mobile/web application
 * Handles environment-specific API endpoints
 */

/**
 * Get the backend API base URL based on the current environment
 */
export function getApiBaseUrl(): string {
  // Check for environment variable first (for local development)
  if (import.meta.env.VITE_BACKEND_URL) {
    return import.meta.env.VITE_BACKEND_URL;
  }

  // Production: Use Cloud Run URL
  if (import.meta.env.PROD) {
    // This will be replaced with actual Cloud Run URL after deployment
    // Format: https://backend-xxxxx-uc.a.run.app
    return import.meta.env.VITE_CLOUD_RUN_URL || 'https://backend-xxxxx-uc.a.run.app';
  }

  // Development: Use local backend
  return 'http://localhost:3000';
}

/**
 * API configuration object
 */
export const API_CONFIG = {
  baseUrl: getApiBaseUrl(),

  // API endpoints
  endpoints: {
    // Authentication
    auth: {
      validate: '/api/auth/validate',
      refresh: '/api/auth/refresh',
    },

    // Subscription & Stripe
    subscription: {
      status: '/api/subscription/status',
      portal: '/api/subscription/portal',
      checkout: '/api/subscription/checkout',
    },

    // AI Integration
    ai: {
      process: '/api/ai/process-transactions',
      analyze: '/api/ai/analyze',
    },

    // Health check
    health: '/health',
  },

  // Request configuration
  request: {
    timeout: 30000, // 30 seconds
    retries: 3,
    retryDelay: 1000, // 1 second
  },

  // Headers configuration
  headers: {
    'Content-Type': 'application/json',
    'Accept': 'application/json',
  },
};

/**
 * Helper function to build full API URL
 */
export function buildApiUrl(endpoint: string): string {
  const baseUrl = API_CONFIG.baseUrl.replace(/\/$/, ''); // Remove trailing slash
  const cleanEndpoint = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
  return `${baseUrl}${cleanEndpoint}`;
}

/**
 * Check if the API is reachable
 */
export async function checkApiHealth(): Promise<boolean> {
  try {
    const response = await fetch(buildApiUrl(API_CONFIG.endpoints.health), {
      method: 'GET',
      headers: API_CONFIG.headers,
    });
    return response.ok;
  } catch (error) {
    console.error('API health check failed:', error);
    return false;
  }
}

export default API_CONFIG;