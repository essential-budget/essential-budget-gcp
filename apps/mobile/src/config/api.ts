/**
 * API Configuration for the mobile/web application
 * Handles environment-specific API endpoints
 */

import { fetchWithAuth } from '@/services/api/fetchWithAuth';

/**
 * Get the backend API base URL from environment variable
 * VITE_BACKEND_URL must be set in .env for all environments
 * Empty string is allowed for local development (uses Vite proxy)
 */
export function getApiBaseUrl(): string {
  // VITE_BACKEND_URL is required, but empty string is valid for local dev with proxy
  if (import.meta.env.VITE_BACKEND_URL === undefined) {
    throw new Error(
      'VITE_BACKEND_URL environment variable is required. Please set it in your .env file.',
    );
  }
  // Empty string means use Vite proxy (same origin for local dev)
  return import.meta.env.VITE_BACKEND_URL || '';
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
    Accept: 'application/json',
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
    const response = await fetchWithAuth(
      buildApiUrl(API_CONFIG.endpoints.health),
      {
        skipAuth: true,
      },
    );
    return response.ok;
  } catch (error) {
    console.error('API health check failed:', error);
    return false;
  }
}

export default API_CONFIG;
