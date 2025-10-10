/**
 * Centralized AI Client Service
 *
 * This service handles all AI-related API calls from the mobile app.
 * It communicates with the backend AI provider service, ensuring all AI logic
 * (model selection, rate limiting, token counting) happens on the backend.
 *
 * IMPORTANT: As of September 2025, all AI requests are routed to Gemini Pro 2.5.
 * OpenAI code is maintained but not exposed to users.
 *
 * NO AI provider logic should exist in frontend features - they should all use this service.
 */

import { auth } from '@/core/config/firebase-config';

export type ReasoningLevel = 'minimal' | 'low' | 'medium' | 'high';

/**
 * @deprecated Provider selection is deprecated. All requests use Gemini.
 * Maintained for backward compatibility and potential future reactivation.
 */
export type AIProvider = 'openai' | 'gemini';

export interface AISettings {
  /**
   * @deprecated Provider is always 'gemini'. This field is ignored.
   */
  provider?: AIProvider;
  reasoningLevel?: ReasoningLevel;
  stream?: boolean;
  /**
   * Temperature controls AI randomness/creativity (Gemini range: 0.0-2.0)
   *
   * Scale (Gemini default if not set: 1.0):
   * - 0.0: Most deterministic, always picks highest probability
   * - 0.3-0.4: Consistent + handles variations (recommended for JSON)
   * - 0.7: Moderate creativity (good for general tasks)
   * - 1.0: High variability (Gemini default - causes inconsistent results)
   * - 2.0: Maximum randomness
   *
   * Lower = more consistent, Higher = more creative/random
   */
  temperature?: number;
  /**
   * Whether AI features are enabled for this user (premium feature)
   */
  aiEnabled?: boolean;
}

export interface AIRequest {
  prompt: string;
  context?: string;
  settings?: AISettings;
  sessionId?: string;
}

export interface AIResponse {
  content: string;
  sessionId: string;
  tokenUsage?: {
    prompt: number;
    completion: number;
    total: number;
  };
  /**
   * Always returns 'gemini' in current implementation
   */
  provider: 'gemini';
  model: string;
  /**
   * Temperature actually used for generation
   */
  temperature?: number;
}

export interface ReceiptScanRequest {
  imageBase64: string;
  shareAnonymously?: boolean;
  settings?: AISettings;
}

export interface GroceryListRequest {
  timeframe: 'weekly' | 'biweekly' | 'monthly';
  includeSuggestions?: boolean;
  useCommunityPrices?: boolean;
  settings?: AISettings;
}

class AIClientService {
  private baseUrl: string;

  constructor() {
    // VITE_BACKEND_URL is required, but empty string is valid for local dev with proxy
    if (import.meta.env.VITE_BACKEND_URL === undefined) {
      throw new Error('VITE_BACKEND_URL environment variable is required. Please set it in your .env file.');
    }
    // Empty string means use Vite proxy (same origin for local dev)
    this.baseUrl = import.meta.env.VITE_BACKEND_URL || '';
  }

  /**
   * Get authorization header with Firebase token
   */
  private async getAuthHeader(): Promise<HeadersInit> {
    const user = auth.currentUser;
    if (!user) {
      throw new Error('User not authenticated');
    }

    const token = await user.getIdToken();
    return {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    };
  }

  /**
   * Generic AI chat/completion request
   * Used by ai-assistant feature
   */
  async generateCompletion(request: AIRequest): Promise<AIResponse> {
    const headers = await this.getAuthHeader();

    const response = await fetch(`${this.baseUrl}/ai-assistant/chat`, {
      method: 'POST',
      headers,
      body: JSON.stringify(request),
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.message || 'AI request failed');
    }

    return response.json();
  }

  /**
   * Stream AI response using Server-Sent Events
   * Used by ai-assistant feature for real-time responses
   */
  async *streamCompletion(request: AIRequest): AsyncGenerator<string> {
    const headers = await this.getAuthHeader();

    const response = await fetch(`${this.baseUrl}/ai-assistant/chat/stream`, {
      method: 'POST',
      headers,
      body: JSON.stringify(request),
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.message || 'Stream request failed');
    }

    const reader = response.body?.getReader();
    if (!reader) {
      throw new Error('No response body');
    }

    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      for (const line of lines) {
        if (line.startsWith('data: ')) {
          const data = line.slice(6);
          if (data === '[DONE]') {
            return;
          }
          try {
            const chunk = JSON.parse(data);
            yield chunk.content;
          } catch (e) {
            console.error('Failed to parse SSE chunk:', e);
          }
        }
      }
    }
  }

  /**
   * Scan and process a receipt using OCR + AI
   * Used by receipt-scanner feature
   */
  async scanReceipt(request: ReceiptScanRequest): Promise<any> {
    const headers = await this.getAuthHeader();

    const response = await fetch(`${this.baseUrl}/receipts/scan`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        image: request.imageBase64,
        shareAnonymously: request.shareAnonymously,
        // Provider is always Gemini, hardcoded on backend
        aiProvider: 'gemini',
        reasoningLevel: request.settings?.reasoningLevel || 'medium',
      }),
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.message || 'Receipt scan failed');
    }

    return response.json();
  }

  /**
   * Generate a smart grocery list using AI
   * Used by price-intelligence feature
   */
  async generateGroceryList(request: GroceryListRequest): Promise<any> {
    const headers = await this.getAuthHeader();

    const response = await fetch(`${this.baseUrl}/grocery-lists/generate`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        timeframe: request.timeframe,
        includesSuggestions: request.includeSuggestions,
        useCommunityPrices: request.useCommunityPrices,
        aiSettings: {
          // Provider is always Gemini, regardless of settings
          provider: 'gemini',
          reasoningLevel: request.settings?.reasoningLevel || 'low',
        },
      }),
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.message || 'Grocery list generation failed');
    }

    return response.json();
  }

  /**
   * Analyze bank transactions using AI
   * Used by ai-assistant feature for transaction analysis
   */
  async analyzeTransactions(
    transactions: string,
    settings?: AISettings,
  ): Promise<any> {
    const headers = await this.getAuthHeader();

    const response = await fetch(`${this.baseUrl}/ai-assistant/analyze`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        data: transactions,
        type: 'bank_transactions',
        settings,
        // Temperature is controlled by backend based on task type
        // Backend knows optimal temperature for each use case
      }),
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.message || 'Transaction analysis failed');
    }

    return response.json();
  }

  /**
   * Get AI usage statistics for the current user
   */
  async getUsageStats(): Promise<any> {
    const headers = await this.getAuthHeader();

    const response = await fetch(`${this.baseUrl}/ai-assistant/usage`, {
      method: 'GET',
      headers,
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.message || 'Failed to get usage stats');
    }

    return response.json();
  }

  /**
   * Check if user has reached AI rate limits
   */
  async checkRateLimit(): Promise<{
    allowed: boolean;
    remaining: number;
    resetAt: Date;
  }> {
    const headers = await this.getAuthHeader();

    const response = await fetch(`${this.baseUrl}/ai-assistant/rate-limit`, {
      method: 'GET',
      headers,
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.message || 'Failed to check rate limit');
    }

    return response.json();
  }
}

// Export singleton instance
export const aiClient = new AIClientService();

// Export class for testing
export default AIClientService;
