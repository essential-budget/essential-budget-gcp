/**
 * AI Assistant Service - Frontend Implementation
 * 
 * This service handles AI chat and assistance features for the mobile app.
 * It uses the centralized AIClientService to communicate with the backend.
 * 
 * NO AI PROVIDER LOGIC should exist here - all AI processing happens on the backend.
 */

import { aiClient, AISettings } from '@/shared/services/AIClientService';
import { BehaviorSubject, Observable } from 'rxjs';

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp: Date;
  tokenUsage?: {
    prompt: number;
    completion: number;
  };
}

export interface ChatSession {
  id: string;
  messages: ChatMessage[];
  createdAt: Date;
  lastActivity: Date;
  totalTokens: number;
  status: 'active' | 'completed' | 'expired';
}

export interface TransactionAnalysis {
  categories: Map<string, number>;
  recurringTransactions: Array<{
    name: string;
    amount: number;
    frequency: 'weekly' | 'monthly' | 'yearly';
    confidence: number;
  }>;
  insights: string[];
  suggestedBudget: any;
}

class AIAssistantService {
  private currentSession$ = new BehaviorSubject<ChatSession | null>(null);
  private messages$ = new BehaviorSubject<ChatMessage[]>([]);
  private isStreaming$ = new BehaviorSubject<boolean>(false);

  /**
   * Get current chat session
   */
  getCurrentSession(): Observable<ChatSession | null> {
    return this.currentSession$.asObservable();
  }

  /**
   * Get chat messages
   */
  getMessages(): Observable<ChatMessage[]> {
    return this.messages$.asObservable();
  }

  /**
   * Send a message to the AI assistant
   */
  async sendMessage(
    content: string,
    settings?: AISettings
  ): Promise<ChatMessage> {
    try {
      // Add user message to chat
      const userMessage: ChatMessage = {
        id: this.generateId(),
        role: 'user',
        content,
        timestamp: new Date()
      };
      
      this.addMessage(userMessage);

      // Get AI response from backend
      const response = await aiClient.generateCompletion({
        prompt: content,
        sessionId: this.currentSession$.value?.id,
        settings
      });

      // Add AI response to chat
      const assistantMessage: ChatMessage = {
        id: this.generateId(),
        role: 'assistant',
        content: response.content,
        timestamp: new Date(),
        tokenUsage: response.tokenUsage
      };

      this.addMessage(assistantMessage);
      this.updateSessionTokens(response.tokenUsage?.total || 0);

      return assistantMessage;
    } catch (error) {
      console.error('Failed to send message:', error);
      throw error;
    }
  }

  /**
   * Stream a response from the AI assistant
   */
  async *streamMessage(
    content: string,
    settings?: AISettings
  ): AsyncGenerator<string> {
    try {
      this.isStreaming$.next(true);

      // Add user message
      const userMessage: ChatMessage = {
        id: this.generateId(),
        role: 'user',
        content,
        timestamp: new Date()
      };
      
      this.addMessage(userMessage);

      // Create placeholder for assistant message
      const assistantMessage: ChatMessage = {
        id: this.generateId(),
        role: 'assistant',
        content: '',
        timestamp: new Date()
      };
      
      this.addMessage(assistantMessage);

      // Stream response from backend
      let fullContent = '';
      
      for await (const chunk of aiClient.streamCompletion({
        prompt: content,
        sessionId: this.currentSession$.value?.id,
        settings: { ...settings, stream: true }
      })) {
        fullContent += chunk;
        assistantMessage.content = fullContent;
        this.updateMessage(assistantMessage);
        yield chunk;
      }

    } finally {
      this.isStreaming$.next(false);
    }
  }

  /**
   * Analyze bank transactions using AI
   */
  async analyzeTransactions(
    transactionData: string,
    settings?: AISettings
  ): Promise<TransactionAnalysis> {
    try {
      const analysis = await aiClient.analyzeTransactions(
        transactionData,
        settings
      );

      return {
        categories: new Map(Object.entries(analysis.categories)),
        recurringTransactions: analysis.recurringTransactions,
        insights: analysis.insights,
        suggestedBudget: analysis.suggestedBudget
      };
    } catch (error) {
      console.error('Failed to analyze transactions:', error);
      throw error;
    }
  }

  /**
   * Generate a budget creation prompt for copy-paste (offline mode)
   * This is the ONLY AI-related logic that runs on the frontend
   * because it's just text generation, not actual AI processing
   */
  generateCopyPrompt(userData: any): string {
    const prompt = `Create a personal budget in JSON format with these requirements:

User Information:
- Monthly Income: $${userData.income || '[Enter your income]'}
- Location: ${userData.location || '[Your location]'}
- Family Size: ${userData.familySize || '[Number of people]'}

Please generate a realistic budget with the following categories:
- Housing (rent/mortgage)
- Utilities (electric, gas, water, internet)
- Transportation (car payment, insurance, gas)
- Groceries
- Healthcare
- Entertainment
- Savings
- Other expenses

Format the response as valid JSON that matches this structure:
{
  "budget": {
    "name": "Monthly Budget",
    "totalIncome": 0,
    "categories": [
      {
        "name": "Category Name",
        "budgeted": 0,
        "icon": "IconName",
        "color": "#hexcolor"
      }
    ]
  }
}`;

    return prompt;
  }

  /**
   * Start a new chat session
   */
  startNewSession(): void {
    const session: ChatSession = {
      id: this.generateId(),
      messages: [],
      createdAt: new Date(),
      lastActivity: new Date(),
      totalTokens: 0,
      status: 'active'
    };

    this.currentSession$.next(session);
    this.messages$.next([]);
  }

  /**
   * Clear current session
   */
  clearSession(): void {
    this.currentSession$.next(null);
    this.messages$.next([]);
  }

  /**
   * Check AI usage and rate limits
   */
  async checkUsage(): Promise<{
    used: number;
    limit: number;
    remaining: number;
    resetAt: Date;
  }> {
    try {
      const stats = await aiClient.getUsageStats();
      return stats;
    } catch (error) {
      console.error('Failed to get usage stats:', error);
      throw error;
    }
  }

  private addMessage(message: ChatMessage): void {
    const messages = [...this.messages$.value, message];
    this.messages$.next(messages);
  }

  private updateMessage(message: ChatMessage): void {
    const messages = this.messages$.value.map(m =>
      m.id === message.id ? message : m
    );
    this.messages$.next(messages);
  }

  private updateSessionTokens(tokens: number): void {
    const session = this.currentSession$.value;
    if (session) {
      session.totalTokens += tokens;
      session.lastActivity = new Date();
      this.currentSession$.next(session);
    }
  }

  private generateId(): string {
    return `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
  }
}

// Export singleton instance
export const aiAssistant = new AIAssistantService();

// Export class for testing
export default AIAssistantService;