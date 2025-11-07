/**
 * Redis Service (Corrected)
 *
 * Manages Redis Pub/Sub connections for broadcasting events
 * across Cloud Run instances. Fixes memory leaks from original implementation.
 */
import Redis from 'ioredis';
import type { DataChangeEvent } from '../types/events';

const REDIS_CONFIG = {
  host: process.env.REDIS_HOST || 'localhost',
  port: parseInt(process.env.REDIS_PORT || '6379', 10),
  password: process.env.REDIS_AUTH_TOKEN, // From Secret Manager in production
  tls:
    process.env.NODE_ENV === 'production'
      ? {} // Enable TLS in production (Cloud Memorystore requires this when AUTH is enabled)
      : undefined, // Disable TLS in local development
  lazyConnect: process.env.NODE_ENV === 'development',
};

export class RedisService {
  private static instance: RedisService;
  private publisher: Redis;
  private subscriber: Redis;
  private initialized = false;
  private subscribers = new Map<string, Set<(event: DataChangeEvent) => void>>();

  private constructor() {
    this.publisher = new Redis(REDIS_CONFIG);
    this.subscriber = new Redis(REDIS_CONFIG);

    this.publisher.on('error', (err) => console.error('Redis publisher error:', err));
    this.subscriber.on('error', (err) => console.error('Redis subscriber error:', err));
    this.publisher.on('reconnecting', () => console.log('Redis publisher reconnecting...'));
    this.subscriber.on('reconnecting', () => console.log('Redis subscriber reconnecting...'));

    // CORRECT: Attach a single 'message' listener in the constructor.
    this.subscriber.on('message', (channel, message) => {
      try {
        const event = JSON.parse(message) as DataChangeEvent;
        const handlers = this.subscribers.get(channel);
        if (handlers) {
          handlers.forEach((h) => h(event));
        }
      } catch (error) {
        console.error(`Failed to parse message from channel ${channel}:`, error);
      }
    });
  }

  public static getInstance(): RedisService {
    if (!RedisService.instance) {
      RedisService.instance = new RedisService();
    }
    return RedisService.instance;
  }

  public async initialize(): Promise<void> {
    if (this.initialized) return;
    try {
      await this.publisher.ping();
      await this.subscriber.ping();
      console.log('Redis service initialized successfully');
      this.initialized = true;
    } catch (error) {
      console.error('Failed to initialize Redis service:', error);
      throw error;
    }
  }

  public async publish(channel: string, event: DataChangeEvent): Promise<void> {
    if (!this.initialized) await this.initialize();
    try {
      const message = JSON.stringify(event);
      await this.publisher.publish(channel, message);
    } catch (error) {
      console.error(`Failed to publish to channel ${channel}:`, error);
      throw error;
    }
  }

  public async subscribe(channel: string, handler: (event: DataChangeEvent) => void): Promise<void> {
    if (!this.initialized) await this.initialize();

    // CORRECT: Only subscribe the client if it's the first handler for this channel.
    if (!this.subscribers.has(channel)) {
      this.subscribers.set(channel, new Set());
      await this.subscriber.subscribe(channel);
      console.log(`Subscribed to Redis channel: ${channel}`);
    }
    this.subscribers.get(channel)!.add(handler);
  }

  public async unsubscribe(channel: string, handler: (event: DataChangeEvent) => void): Promise<void> {
    const handlers = this.subscribers.get(channel);
    if (!handlers) return;

    handlers.delete(handler);

    // CORRECT: If no more local handlers, unsubscribe the client from the Redis channel.
    if (handlers.size === 0) {
      this.subscribers.delete(channel);
      await this.subscriber.unsubscribe(channel);
      console.log(`Unsubscribed from Redis channel: ${channel}`);
    }
  }

  public static getBudgetChannel(budgetId: string): string {
    return `budget:${budgetId}`;
  }

  public static getUserChannel(userId: string): string {
    return `user:${userId}`;
  }

  public async shutdown(): Promise<void> {
    console.log('Shutting down Redis service...');
    this.subscriber.removeAllListeners();
    await this.publisher.quit();
    await this.subscriber.quit();
    console.log('Redis service shut down');
  }
}

export const redisService = RedisService.getInstance();
