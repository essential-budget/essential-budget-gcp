import { GoogleGenerativeAI } from '@google/generative-ai';

/**
 * As of September 2025, all AI requests are routed exclusively to Gemini Pro 2.5.
 * OpenAI support has been removed.
 */
export type AIProvider = 'gemini';
export type ReasoningLevel = 'minimal' | 'low' | 'medium' | 'high';

export interface AIMessage {
  role: 'user' | 'assistant' | 'system';
  content: string;
}

export interface AIResponse {
  content: string;
  tokens: {
    prompt: number;
    completion: number;
    total: number;
  };
  provider: 'gemini'; // Always Gemini in current implementation
  model: string;
}

export interface StreamChunk {
  content: string;
  done: boolean;
  tokens?: {
    prompt: number;
    completion: number;
    total: number;
  };
}

class AIProviderService {
  private gemini: GoogleGenerativeAI | null = null;

  constructor() {
    // Primary AI Configuration - Always initialize Gemini
    if (process.env.GEMINI_API_KEY) {
      this.gemini = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
    } else {
      console.warn('GEMINI_API_KEY not configured - AI features will not work');
    }
  }

  getProviderForReasoningLevel(level: ReasoningLevel): {
    provider: 'gemini';
    model: string;
  } {
    // ALWAYS use Gemini, regardless of any legacy settings
    // Model selection based on reasoning level
    if (!this.gemini) {
      throw new Error(
        'Gemini API key not configured. AI features unavailable.',
      );
    }

    switch (level) {
      case 'minimal':
        // Fastest, cheapest model for simple tasks
        return { provider: 'gemini', model: 'gemini-2.0-flash-exp' };
      case 'low':
        // Basic reasoning for straightforward tasks
        return { provider: 'gemini', model: 'gemini-2.0-flash-exp' };
      case 'medium':
        // Balanced reasoning for most tasks
        return { provider: 'gemini', model: 'gemini-2.0-pro-exp' };
      case 'high':
        // Maximum reasoning for complex tasks
        return { provider: 'gemini', model: 'gemini-2.0-pro-exp' };
      default:
        // Default to medium if unknown level
        return { provider: 'gemini', model: 'gemini-2.0-pro-exp' };
    }
  }

  async *streamCompletion(
    messages: AIMessage[],
    level: ReasoningLevel = 'medium',
  ): AsyncGenerator<StreamChunk> {
    const { model } = this.getProviderForReasoningLevel(level);

    // Always use Gemini - provider is hardcoded to 'gemini'
    if (!this.gemini) {
      throw new Error('Gemini is not configured. Please set GEMINI_API_KEY.');
    }

    yield* this.streamGeminiCompletion(messages, model);
  }

  private async *streamGeminiCompletion(
    messages: AIMessage[],
    model: string,
  ): AsyncGenerator<StreamChunk> {
    if (!this.gemini) throw new Error('Gemini is not configured');

    const geminiModel = this.gemini.getGenerativeModel({ model });

    const history = messages.slice(0, -1).map((msg) => ({
      role: msg.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: msg.content }],
    }));

    const chat = geminiModel.startChat({ history });
    const lastMessage = messages[messages.length - 1];

    const result = await chat.sendMessageStream(lastMessage.content);

    for await (const chunk of result.stream) {
      const text = chunk.text();
      yield {
        content: text,
        done: false,
      };
    }

    const response = await result.response;
    const usage = response.usageMetadata;

    yield {
      content: '',
      done: true,
      tokens: {
        prompt: usage?.promptTokenCount || 0,
        completion: usage?.candidatesTokenCount || 0,
        total:
          (usage?.promptTokenCount || 0) + (usage?.candidatesTokenCount || 0),
      },
    };
  }


  async getCompletion(
    messages: AIMessage[],
    level: ReasoningLevel = 'medium',
  ): Promise<AIResponse> {
    const { model } = this.getProviderForReasoningLevel(level);

    // Always use Gemini - provider is hardcoded to 'gemini'
    if (!this.gemini) {
      throw new Error('Gemini is not configured. Please set GEMINI_API_KEY.');
    }

    return this.getGeminiCompletion(messages, model);
  }

  private async getGeminiCompletion(
    messages: AIMessage[],
    model: string,
  ): Promise<AIResponse> {
    if (!this.gemini) throw new Error('Gemini is not configured');

    const geminiModel = this.gemini.getGenerativeModel({ model });

    const history = messages.slice(0, -1).map((msg) => ({
      role: msg.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: msg.content }],
    }));

    const chat = geminiModel.startChat({ history });
    const lastMessage = messages[messages.length - 1];

    const result = await chat.sendMessage(lastMessage.content);
    const response = result.response;
    const usage = response.usageMetadata;

    return {
      content: response.text(),
      tokens: {
        prompt: usage?.promptTokenCount || 0,
        completion: usage?.candidatesTokenCount || 0,
        total:
          (usage?.promptTokenCount || 0) + (usage?.candidatesTokenCount || 0),
      },
      provider: 'gemini',
      model,
    };
  }


  estimateTokens(text: string): number {
    return Math.ceil(text.length / 4);
  }
}

export const aiProvider = new AIProviderService();
