/**
 * SSE Connection Manager
 *
 * Manages Server-Sent Events connections and broadcasts events from Pub/Sub
 * to connected clients based on user permissions.
 */

import { SSEStreamingApi } from 'hono/streaming';
import type { DataChangeEvent, DataChangeEventWithMetadata } from '../types/events';
import { BudgetRepository } from '../repositories/budget.repository';

/**
 * Connection information
 */
interface SSEConnection {
  userId: string;
  stream: SSEStreamingApi;
  lastActivity: Date;
  connectionId: string;
}

/**
 * SSE Connection Manager singleton
 */
export class SSEConnectionManager {
  private static instance: SSEConnectionManager;

  // Map of userId to set of connections (users can have multiple tabs/devices)
  private connections = new Map<string, Set<SSEConnection>>();

  // Map of connection IDs to connections for quick lookup
  private connectionById = new Map<string, SSEConnection>();

  // Heartbeat interval
  private heartbeatInterval: ReturnType<typeof globalThis.setInterval> | null = null;

  // Connection timeout (5 minutes)
  private readonly CONNECTION_TIMEOUT = 5 * 60 * 1000;

  // Heartbeat frequency (30 seconds)
  private readonly HEARTBEAT_FREQUENCY = 30 * 1000;

  private constructor() {
    // Start heartbeat
    this.startHeartbeat();
  }

  /**
   * Get singleton instance
   */
  public static getInstance(): SSEConnectionManager {
    if (!SSEConnectionManager.instance) {
      SSEConnectionManager.instance = new SSEConnectionManager();
    }
    return SSEConnectionManager.instance;
  }

  /**
   * Add a new SSE connection
   */
  public addConnection(userId: string, stream: SSEStreamingApi): string {
    const connectionId = `${userId}_${Date.now()}_${Math.random().toString(36).substring(7)}`;

    const connection: SSEConnection = {
      userId,
      stream,
      lastActivity: new Date(),
      connectionId,
    };

    // Add to user's connections
    if (!this.connections.has(userId)) {
      this.connections.set(userId, new Set());
    }
    this.connections.get(userId)!.add(connection);

    // Add to connection ID map
    this.connectionById.set(connectionId, connection);

    // Send initial connection event
    this.sendToConnection(connection, {
      type: 'connected',
      timestamp: new Date().toISOString(),
      connectionId,
    });

    console.log(`SSE connection established for user ${userId} (${connectionId})`);
    console.log(`Total connections: ${this.connectionById.size}`);

    return connectionId;
  }

  /**
   * Remove an SSE connection
   */
  public removeConnection(connectionId: string): void {
    const connection = this.connectionById.get(connectionId);
    if (!connection) {
      return;
    }

    // Remove from user's connections
    const userConnections = this.connections.get(connection.userId);
    if (userConnections) {
      userConnections.delete(connection);
      if (userConnections.size === 0) {
        this.connections.delete(connection.userId);
      }
    }

    // Remove from connection ID map
    this.connectionById.delete(connectionId);

    console.log(`SSE connection closed for user ${connection.userId} (${connectionId})`);
    console.log(`Total connections: ${this.connectionById.size}`);
  }

  /**
   * Handle a data change event from Pub/Sub
   */
  public async handleDataChangeEvent(eventWithMetadata: DataChangeEventWithMetadata): Promise<void> {
    const event = eventWithMetadata.event;

    // Determine affected users based on event type
    const affectedUsers = new Set<string>();

    // Check if this is a budget-related event that should go to all users with access
    const budgetRelatedEvents = ['account', 'category', 'item', 'item-event', 'history', 'bulk', 'composite'];
    const isBudgetRelated = budgetRelatedEvents.includes(event.eventType);

    if (isBudgetRelated) {
      // For budget-related events, find all users with access to the budget
      let budgetId: string | undefined;

      // Extract budgetId based on event type
      if (event.eventType === 'account' || event.eventType === 'category' ||
          event.eventType === 'item' || event.eventType === 'item-event' ||
          event.eventType === 'history') {
        budgetId = (event as {budgetId?: string}).budgetId;
      } else if (event.eventType === 'bulk' || event.eventType === 'composite') {
        budgetId = (event as {budgetId?: string}).budgetId;
      }

      if (budgetId) {
        try {
          const budgetRepo = new BudgetRepository();

          // Get the budget to find the owner
          const budget = await budgetRepo.findById(budgetId);
          if (budget && budget.usr) {
            affectedUsers.add(budget.usr);
          }

          // Get all users who have the budget shared with them
          const sharedUserIds = await budgetRepo.getSharedUserIds(budgetId);
          sharedUserIds.forEach(id => affectedUsers.add(id));
        } catch (error) {
          console.error(`Failed to get users for budget ${budgetId}:`, error);
        }
      }
    } else if (event.eventType === 'budget') {
      // For budget events, send to owner and shared users
      const budgetEvent = event as {data?: {usr?: string}; entityId?: string};
      if (budgetEvent.data?.usr) {
        affectedUsers.add(budgetEvent.data.usr);
      }

      // Also try to get shared users
      if (budgetEvent.entityId) {
        try {
          const budgetRepo = new BudgetRepository();
          const sharedUserIds = await budgetRepo.getSharedUserIds(budgetEvent.entityId);
          sharedUserIds.forEach(id => affectedUsers.add(id));
        } catch (error) {
          console.error(`Failed to get shared users for budget ${budgetEvent.entityId}:`, error);
        }
      }
    } else {
      // For user/subscription events, only send to the specific user
      if (event.userId && event.userId !== '') {
        affectedUsers.add(event.userId);
      }
    }

    // Add any explicitly shared users (for backward compatibility)
    if (event.sharedUserIds) {
      event.sharedUserIds.forEach(id => {
        if (id && id !== '') {
          affectedUsers.add(id);
        }
      });
    }

    // Only broadcast if there are affected users
    if (affectedUsers.size === 0) {
      console.warn(`No users to broadcast ${event.eventType} event to`);
      return;
    }

    // Strip userId from the event before sending to clients for privacy
    const sanitizedEvent = this.sanitizeEventForClient(event);

    // Broadcast to all affected users
    for (const userId of affectedUsers) {
      await this.broadcastToUser(userId, sanitizedEvent);
    }

    console.log(`Broadcasted ${event.eventType} event to ${affectedUsers.size} users`);
  }

  /**
   * Sanitize event data before sending to client
   * Removes userId and sharedUserIds to prevent privacy leaks
   */
  private sanitizeEventForClient(event: DataChangeEvent): DataChangeEvent {
    // Create a copy without userId and sharedUserIds
    const { userId: _userId, sharedUserIds: _sharedUserIds, ...sanitized } = event;
    return sanitized as DataChangeEvent;
  }

  /**
   * Broadcast an event to all connections for a user
   */
  private async broadcastToUser(userId: string, event: DataChangeEvent): Promise<void> {
    const userConnections = this.connections.get(userId);
    if (!userConnections || userConnections.size === 0) {
      return;
    }

    const deadConnections = new Set<SSEConnection>();

    for (const connection of userConnections) {
      try {
        await this.sendToConnection(connection, event);
        connection.lastActivity = new Date();
      } catch {
        // Failed to send to connection - mark as dead
        deadConnections.add(connection);
      }
    }

    // Remove dead connections
    for (const connection of deadConnections) {
      this.removeConnection(connection.connectionId);
    }
  }

  /**
   * Send data to a specific connection
   */
  private async sendToConnection(connection: SSEConnection, data: unknown): Promise<void> {
    const message = JSON.stringify(data);
    const eventData = data as { eventType?: string; eventId?: string };

    await connection.stream.writeSSE({
      data: message,
      event: eventData.eventType || 'message',
      id: eventData.eventId || String(Date.now()),
    });
  }

  /**
   * Send heartbeat to all connections
   */
  private async sendHeartbeat(): Promise<void> {
    const deadConnections = new Set<string>();
    const now = Date.now();

    for (const [connectionId, connection] of this.connectionById) {
      // Check for timeout
      if (now - connection.lastActivity.getTime() > this.CONNECTION_TIMEOUT) {
        deadConnections.add(connectionId);
        continue;
      }

      try {
        await connection.stream.writeSSE({
          event: 'heartbeat',
          data: '',
        });
      } catch {
        // Connection is dead
        deadConnections.add(connectionId);
      }
    }

    // Remove dead connections
    for (const connectionId of deadConnections) {
      this.removeConnection(connectionId);
    }

    if (deadConnections.size > 0) {
      console.log(`Removed ${deadConnections.size} dead connections`);
    }
  }

  /**
   * Start the heartbeat interval
   */
  private startHeartbeat(): void {
    if (this.heartbeatInterval) {
      return;
    }

    this.heartbeatInterval = globalThis.setInterval(async () => {
      await this.sendHeartbeat();
    }, this.HEARTBEAT_FREQUENCY);
  }

  /**
   * Stop the heartbeat interval
   */
  private stopHeartbeat(): void {
    if (this.heartbeatInterval) {
      globalThis.clearInterval(this.heartbeatInterval);
      this.heartbeatInterval = null;
    }
  }

  /**
   * Get connection statistics
   */
  public getStats(): {
    totalConnections: number;
    uniqueUsers: number;
    connectionsByUser: Map<string, number>;
  } {
    const connectionsByUser = new Map<string, number>();

    for (const [userId, connections] of this.connections) {
      connectionsByUser.set(userId, connections.size);
    }

    return {
      totalConnections: this.connectionById.size,
      uniqueUsers: this.connections.size,
      connectionsByUser,
    };
  }

  /**
   * Broadcast a test event (development only)
   */
  public async broadcastTestEvent(userId: string): Promise<void> {
    if (process.env.NODE_ENV !== 'development') {
      throw new Error('Test events only available in development');
    }

    const testEvent: DataChangeEvent = {
      eventType: 'budget' as const,
      operation: 'updated' as const,
      userId,
      entityId: 'test-budget-123',
      data: {
        id: 'test-budget-123',
        nm: 'Test Budget (Updated)',
        usr: userId,
        cur: 'USD',
        sort: 0,
      },
      timestamp: new Date().toISOString(),
    };

    await this.broadcastToUser(userId, testEvent);
    console.log(`Broadcasted test event to user ${userId}`);
  }

  /**
   * Graceful shutdown
   */
  public async shutdown(): Promise<void> {
    console.log('Shutting down SSE Connection Manager...');

    // Stop heartbeat
    this.stopHeartbeat();

    // Close all connections
    for (const connection of this.connectionById.values()) {
      try {
        await this.sendToConnection(connection, {
          type: 'shutdown',
          message: 'Server is shutting down',
        });
      } catch {
        // Ignore errors during shutdown
      }
    }

    // Clear all connections
    this.connections.clear();
    this.connectionById.clear();

    console.log('SSE Connection Manager shut down');
  }
}

// Export singleton instance
export const sseManager = SSEConnectionManager.getInstance();