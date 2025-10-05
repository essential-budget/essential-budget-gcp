/**
 * Google Cloud Pub/Sub Service
 *
 * This service manages the Pub/Sub client and provides methods for
 * publishing events to topics and handling subscriptions.
 */

import { PubSub, Topic, Subscription } from '@google-cloud/pubsub';
import type { DataChangeEvent, DataChangeEventWithMetadata } from '../types/events';
import type { Budget, Item } from '@my-eb-app/shared/types/budget-tracker';
import { v4 as uuidv4 } from 'uuid';

/**
 * Pub/Sub configuration from environment variables
 */
const PUBSUB_CONFIG = {
  projectId: process.env.GOOGLE_CLOUD_PROJECT || process.env.GCP_PROJECT_ID,
  topic: process.env.PUBSUB_TOPIC || 'data-changes',
  subscription: process.env.PUBSUB_SUBSCRIPTION || 'data-changes-sub',
  emulatorHost: process.env.PUBSUB_EMULATOR_HOST, // For local testing
};

/**
 * Singleton Pub/Sub service
 */
export class PubSubService {
  private static instance: PubSubService;
  private pubsub: PubSub;
  private topic: Topic | null = null;
  private subscription: Subscription | null = null;
  private initialized = false;

  private constructor() {
    // Initialize Pub/Sub client
    const options: { projectId?: string } = {};

    if (PUBSUB_CONFIG.projectId) {
      options.projectId = PUBSUB_CONFIG.projectId;
    }

    // For local development with emulator
    if (PUBSUB_CONFIG.emulatorHost) {
      console.log(`Using Pub/Sub emulator at ${PUBSUB_CONFIG.emulatorHost}`);
      process.env.PUBSUB_EMULATOR_HOST = PUBSUB_CONFIG.emulatorHost;
    }

    this.pubsub = new PubSub(options);
  }

  /**
   * Get singleton instance
   */
  public static getInstance(): PubSubService {
    if (!PubSubService.instance) {
      PubSubService.instance = new PubSubService();
    }
    return PubSubService.instance;
  }

  /**
   * Initialize Pub/Sub resources (topic and subscription)
   */
  public async initialize(): Promise<void> {
    if (this.initialized) {
      return;
    }

    try {
      // Get or create topic
      this.topic = this.pubsub.topic(PUBSUB_CONFIG.topic);

      // Check if topic exists, create if not
      const [topicExists] = await this.topic.exists();
      if (!topicExists) {
        console.log(`Creating topic: ${PUBSUB_CONFIG.topic}`);
        await this.topic.create();
      }

      // Get subscription (for internal handlers)
      if (PUBSUB_CONFIG.subscription) {
        this.subscription = this.topic.subscription(PUBSUB_CONFIG.subscription);

        // Check if subscription exists
        const [subExists] = await this.subscription.exists();
        if (!subExists) {
          console.log(`Creating subscription: ${PUBSUB_CONFIG.subscription}`);

          // Configure push endpoint based on environment
          const pushEndpoint = PUBSUB_CONFIG.emulatorHost
            ? `http://localhost:${process.env.PORT || 3000}/internal/pubsub/data-changes`
            : ''; // In production, this is configured via gcloud CLI

          console.log(`Subscription push endpoint: ${pushEndpoint || 'none (configured via gcloud)'}`);

          await this.subscription.create({
            pushConfig: {
              pushEndpoint,
            },
            ackDeadlineSeconds: 30,
            retryPolicy: {
              minimumBackoff: { seconds: 10 },
              maximumBackoff: { seconds: 300 },
            },
          });
        }
      }

      this.initialized = true;
      console.log('Pub/Sub service initialized successfully');
    } catch (error) {
      console.error('Failed to initialize Pub/Sub service:', error);
      // In production, we might want to retry or alert
      throw error;
    }
  }

  /**
   * Publish a data change event to Pub/Sub
   */
  public async publishEvent(event: DataChangeEvent): Promise<string> {
    if (!this.topic) {
      await this.initialize();
    }

    if (!this.topic) {
      throw new Error('Pub/Sub topic not initialized');
    }

    // Add metadata to event
    const eventWithMetadata: DataChangeEventWithMetadata = {
      event,
      metadata: {
        eventId: uuidv4(),
        source: 'api',
        version: '1.0.0',
      },
    };

    // Convert to JSON and publish
    const data = Buffer.from(JSON.stringify(eventWithMetadata));

    try {
      const messageId = await this.topic.publishMessage({ data });
      console.log(`Published event ${eventWithMetadata.metadata.eventId} with message ID: ${messageId}`);
      return messageId;
    } catch (error) {
      console.error('Failed to publish event:', error);
      throw error;
    }
  }

  /**
   * Publish multiple events as a batch
   */
  public async publishBatch(events: DataChangeEvent[]): Promise<string[]> {
    if (!this.topic) {
      await this.initialize();
    }

    if (!this.topic) {
      throw new Error('Pub/Sub topic not initialized');
    }

    const messages = events.map(event => {
      const eventWithMetadata: DataChangeEventWithMetadata = {
        event,
        metadata: {
          eventId: uuidv4(),
          source: 'api',
          version: '1.0.0',
        },
      };
      return {
        data: Buffer.from(JSON.stringify(eventWithMetadata)),
      };
    });

    try {
      // Publish messages in batch (publishMany is the correct method)
      const messageIds: string[] = [];

      // Publish each message (Pub/Sub client doesn't have publishBatch, but publish is efficient)
      for (const message of messages) {
        const [messageId] = await this.topic.publish(message.data);
        messageIds.push(messageId);
      }

      console.log(`Published batch of ${events.length} events`);
      return messageIds;
    } catch (error) {
      console.error('Failed to publish batch:', error);
      throw error;
    }
  }

  /**
   * Parse a Pub/Sub message
   */
  public parseMessage(message: { message?: { data: string }; data?: string | Buffer }): DataChangeEventWithMetadata | null {
    try {
      // Handle different message formats
      let data: string;

      if (message.message?.data) {
        // Push format (from HTTP endpoint)
        data = Buffer.from(message.message.data, 'base64').toString();
      } else if (message.data) {
        // Pull format or direct buffer
        data = typeof message.data === 'string'
          ? message.data
          : Buffer.from(message.data).toString();
      } else {
        console.error('Invalid message format:', message);
        return null;
      }

      return JSON.parse(data) as DataChangeEventWithMetadata;
    } catch (error) {
      console.error('Failed to parse Pub/Sub message:', error);
      return null;
    }
  }

  /**
   * Create a test publisher for development
   */
  public async createTestPublisher(): Promise<void> {
    if (process.env.NODE_ENV !== 'development') {
      throw new Error('Test publisher only available in development');
    }

    // Example test events
    const testEvents: DataChangeEvent[] = [
      {
        eventType: 'budget',
        operation: 'created',
        userId: 'test-user-123',
        entityId: 'budget-123',
        data: {
          id: 'budget-123',
          nm: 'Test Budget',
          usr: 'test-user-123',
          cur: 'USD',
          sort: 0,
        } as unknown as Budget,
        timestamp: new Date().toISOString(),
      },
      {
        eventType: 'item',
        operation: 'updated',
        userId: 'test-user-123',
        entityId: 'item-456',
        budgetId: 'budget-123',
        data: {
          id: 'item-456',
          nm: 'Test Item',
          v: 100,
          bgt: 'budget-123',
          cat: 'category-123',
          act: 'account-123',
        } as unknown as Item,
        timestamp: new Date().toISOString(),
      },
    ];

    for (const event of testEvents) {
      await this.publishEvent(event);
      console.log('Published test event:', event.eventType);
    }
  }

  /**
   * Graceful shutdown
   */
  public async shutdown(): Promise<void> {
    if (this.topic) {
      await this.topic.flush();
    }
    console.log('Pub/Sub service shut down');
  }
}

// Export singleton instance
export const pubsubService = PubSubService.getInstance();