import { GoogleGenerativeAI } from '@google/generative-ai';
import OpenAI from 'openai';

export type AIProvider = 'gemini' | 'openai';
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
  provider: AIProvider;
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
  private openai: OpenAI | null = null;

  constructor() {
    if (process.env.GEMINI_API_KEY) {
      this.gemini = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
    }
    if (process.env.OPENAI_API_KEY) {
      this.openai = new OpenAI({
        apiKey: process.env.OPENAI_API_KEY
      });
    }
  }

  getProviderForReasoningLevel(level: ReasoningLevel): { provider: AIProvider; model: string } {
    switch (level) {
      case 'minimal':
        // Fastest, cheapest models for simple tasks
        if (this.gemini) {
          return { provider: 'gemini', model: 'gemini-2.5-flash' };
        }
        if (this.openai) {
          return { provider: 'openai', model: 'gpt-5-nano-2025-08-07' };
        }
        break;
      case 'low':
        // Basic reasoning for straightforward tasks
        if (this.openai) {
          return { provider: 'openai', model: 'gpt-5-mini-2025-08-07' };
        }
        if (this.gemini) {
          return { provider: 'gemini', model: 'gemini-2.5-flash' };
        }
        break;
      case 'medium':
        // Balanced reasoning for most tasks
        if (this.openai) {
          return { provider: 'openai', model: 'gpt-5-mini-2025-08-07' };
        }
        if (this.gemini) {
          return { provider: 'gemini', model: 'gemini-2.5-pro' };
        }
        break;
      case 'high':
        // Maximum reasoning for complex tasks
        if (this.openai) {
          return { provider: 'openai', model: 'gpt-5-2025-08-07' };
        }
        if (this.gemini) {
          return { provider: 'gemini', model: 'gemini-2.5-pro' };
        }
        break;
    }
    
    throw new Error('No AI provider available for the requested reasoning level');
  }

  async *streamCompletion(
    messages: AIMessage[],
    level: ReasoningLevel = 'medium'
  ): AsyncGenerator<StreamChunk> {
    const { provider, model } = this.getProviderForReasoningLevel(level);
    
    if (provider === 'gemini' && this.gemini) {
      yield* this.streamGeminiCompletion(messages, model);
    } else if (provider === 'openai' && this.openai) {
      yield* this.streamOpenAICompletion(messages, model);
    } else {
      throw new Error(`Provider ${provider} is not configured`);
    }
  }

  private async *streamGeminiCompletion(
    messages: AIMessage[],
    model: string
  ): AsyncGenerator<StreamChunk> {
    if (!this.gemini) throw new Error('Gemini is not configured');
    
    const geminiModel = this.gemini.getGenerativeModel({ model });
    
    const history = messages.slice(0, -1).map(msg => ({
      role: msg.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: msg.content }]
    }));
    
    const chat = geminiModel.startChat({ history });
    const lastMessage = messages[messages.length - 1];
    
    const result = await chat.sendMessageStream(lastMessage.content);
    
    let totalContent = '';
    for await (const chunk of result.stream) {
      const text = chunk.text();
      totalContent += text;
      yield {
        content: text,
        done: false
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
        total: (usage?.promptTokenCount || 0) + (usage?.candidatesTokenCount || 0)
      }
    };
  }

  private async *streamOpenAICompletion(
    messages: AIMessage[],
    model: string
  ): AsyncGenerator<StreamChunk> {
    if (!this.openai) throw new Error('OpenAI is not configured');
    
    const stream = await this.openai.chat.completions.create({
      model,
      messages: messages.map(msg => ({
        role: msg.role as 'user' | 'assistant' | 'system',
        content: msg.content
      })),
      stream: true,
      stream_options: {
        include_usage: true
      }
    });
    
    let totalContent = '';
    for await (const chunk of stream) {
      const content = chunk.choices[0]?.delta?.content || '';
      totalContent += content;
      
      if (chunk.usage) {
        yield {
          content: '',
          done: true,
          tokens: {
            prompt: chunk.usage.prompt_tokens,
            completion: chunk.usage.completion_tokens,
            total: chunk.usage.total_tokens
          }
        };
      } else if (content) {
        yield {
          content,
          done: false
        };
      }
    }
  }

  async getCompletion(
    messages: AIMessage[],
    level: ReasoningLevel = 'medium'
  ): Promise<AIResponse> {
    const { provider, model } = this.getProviderForReasoningLevel(level);
    
    if (provider === 'gemini' && this.gemini) {
      return this.getGeminiCompletion(messages, model);
    } else if (provider === 'openai' && this.openai) {
      return this.getOpenAICompletion(messages, model);
    } else {
      throw new Error(`Provider ${provider} is not configured`);
    }
  }

  private async getGeminiCompletion(
    messages: AIMessage[],
    model: string
  ): Promise<AIResponse> {
    if (!this.gemini) throw new Error('Gemini is not configured');
    
    const geminiModel = this.gemini.getGenerativeModel({ model });
    
    const history = messages.slice(0, -1).map(msg => ({
      role: msg.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: msg.content }]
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
        total: (usage?.promptTokenCount || 0) + (usage?.candidatesTokenCount || 0)
      },
      provider: 'gemini',
      model
    };
  }

  private async getOpenAICompletion(
    messages: AIMessage[],
    model: string
  ): Promise<AIResponse> {
    if (!this.openai) throw new Error('OpenAI is not configured');
    
    const completion = await this.openai.chat.completions.create({
      model,
      messages: messages.map(msg => ({
        role: msg.role as 'user' | 'assistant' | 'system',
        content: msg.content
      }))
    });
    
    return {
      content: completion.choices[0].message.content || '',
      tokens: {
        prompt: completion.usage?.prompt_tokens || 0,
        completion: completion.usage?.completion_tokens || 0,
        total: completion.usage?.total_tokens || 0
      },
      provider: 'openai',
      model
    };
  }

  estimateTokens(text: string): number {
    return Math.ceil(text.length / 4);
  }
}

export const aiProvider = new AIProviderService();