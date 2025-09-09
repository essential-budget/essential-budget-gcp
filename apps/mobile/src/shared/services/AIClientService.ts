/**
 * Centralized AI Client Service
 * 
 * This service handles all AI-related API calls from the mobile app.
 * It communicates with the backend AI provider service, ensuring all AI logic
 * (model selection, rate limiting, token counting) happens on the backend.
 * 
 * NO AI provider logic should exist in frontend features - they should all use this service.
 */

import { auth } from '@/core/config/firebase-config';

export type ReasoningLevel = 'minimal' | 'low' | 'medium' | 'high';
export type AIProvider = 'openai' | 'gemini';

export interface AISettings {
  provider?: AIProvider;
  reasoningLevel?: ReasoningLevel;
  stream?: boolean;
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
  provider: AIProvider;
  model: string;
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
    this.baseUrl = process.env.REACT_APP_API_URL || '/api';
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
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json'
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
      body: JSON.stringify(request)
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
      body: JSON.stringify(request)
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
        aiProvider: request.settings?.provider,
        reasoningLevel: request.settings?.reasoningLevel || 'medium'
      })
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
          provider: request.settings?.provider || 'gemini',
          reasoningLevel: request.settings?.reasoningLevel || 'low'
        }
      })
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
  async analyzeTransactions(transactions: string, settings?: AISettings): Promise<any> {
    const headers = await this.getAuthHeader();
    
    const response = await fetch(`${this.baseUrl}/ai-assistant/analyze`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        data: transactions,
        type: 'bank_transactions',
        settings
      })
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
      headers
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
  async checkRateLimit(): Promise<{ allowed: boolean; remaining: number; resetAt: Date }> {
    const headers = await this.getAuthHeader();
    
    const response = await fetch(`${this.baseUrl}/ai-assistant/rate-limit`, {
      method: 'GET',
      headers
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