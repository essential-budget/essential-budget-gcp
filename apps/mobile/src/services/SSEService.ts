import { auth } from '@/core/config/firebase-config';

export interface SSEMessage {
  type: 'content' | 'token_usage' | 'error' | 'done';
  content?: string;
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
  error?: string;
}

export interface StreamOptions {
  message: string;
  provider: 'openai' | 'gemini';
  reasoningLevel: 'minimal' | 'low' | 'medium' | 'high';
  sessionId?: string;
  onMessage?: (message: SSEMessage) => void;
  onError?: (error: Error) => void;
  onComplete?: () => void;
}

export class SSEService {
  private eventSource: EventSource | null = null;
  private baseUrl: string;
  private accumulatedContent: string = '';

  constructor(baseUrl?: string) {
    // For Vite, use import.meta.env instead of process.env
    // VITE_ prefix is required for Vite to expose the env variable
    this.baseUrl = baseUrl || (import.meta.env.VITE_BACKEND_URL as string) || 'http://localhost:3000';
  }

  async startStream(options: StreamOptions): Promise<void> {
    try {
      // Get the current user's auth token
      const user = auth.currentUser;
      if (!user) {
        throw new Error('User not authenticated');
      }
      
      const token = await user.getIdToken();
      
      // Build the URL with query parameters
      const url = new URL(`${this.baseUrl}/api/chat/stream`);
      url.searchParams.append('token', token);
      url.searchParams.append('provider', options.provider);
      url.searchParams.append('reasoningLevel', options.reasoningLevel);
      url.searchParams.append('message', encodeURIComponent(options.message));
      
      if (options.sessionId) {
        url.searchParams.append('sessionId', options.sessionId);
      }

      // Reset accumulated content
      this.accumulatedContent = '';
      
      // Create EventSource for SSE
      this.eventSource = new EventSource(url.toString());
      
      this.eventSource.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data) as SSEMessage;
          
          // Accumulate content
          if (data.type === 'content' && data.content) {
            this.accumulatedContent += data.content;
          }
          
          // Call the message handler
          if (options.onMessage) {
            options.onMessage(data);
          }
          
          // Handle completion
          if (data.type === 'done') {
            this.close();
            if (options.onComplete) {
              options.onComplete();
            }
          }
        } catch (error) {
          console.error('Error parsing SSE message:', error);
        }
      };
      
      this.eventSource.onerror = (error) => {
        console.error('SSE error:', error);
        this.close();
        
        if (options.onError) {
          options.onError(new Error('Connection to AI service failed'));
        }
      };
      
    } catch (error) {
      console.error('Error starting stream:', error);
      if (options.onError) {
        options.onError(error instanceof Error ? error : new Error('Failed to start stream'));
      }
    }
  }

  async sendMessage(
    message: string,
    provider: 'openai' | 'gemini' = 'gemini',
    reasoningLevel: 'minimal' | 'low' | 'medium' | 'high' = 'low',
    sessionId?: string
  ): Promise<{ response: string; usage?: any; sessionId: string }> {
    try {
      const user = auth.currentUser;
      if (!user) {
        throw new Error('User not authenticated');
      }
      
      const token = await user.getIdToken();
      
      const response = await fetch(`${this.baseUrl}/api/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
        },
        body: JSON.stringify({
          message,
          provider,
          reasoningLevel,
          sessionId,
        }),
      });
      
      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || 'Failed to send message');
      }
      
      return await response.json();
    } catch (error) {
      console.error('Error sending message:', error);
      throw error;
    }
  }

  async getUserSessions(): Promise<any[]> {
    try {
      const user = auth.currentUser;
      if (!user) {
        throw new Error('User not authenticated');
      }
      
      const token = await user.getIdToken();
      
      const response = await fetch(`${this.baseUrl}/api/chat`, {
        method: 'GET',
        headers: {
          'Authorization': `Bearer ${token}`,
        },
      });
      
      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || 'Failed to get sessions');
      }
      
      const data = await response.json();
      return data.sessions || [];
    } catch (error) {
      console.error('Error getting sessions:', error);
      throw error;
    }
  }

  getAccumulatedContent(): string {
    return this.accumulatedContent;
  }

  close(): void {
    if (this.eventSource) {
      this.eventSource.close();
      this.eventSource = null;
    }
  }

  isConnected(): boolean {
    return this.eventSource !== null && this.eventSource.readyState === EventSource.OPEN;
  }
}

// Export a singleton instance
export const sseService = new SSEService();