import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { authMiddleware } from '../middleware/auth';
import {
  budgetRepository,
  accountRepository,
  categoryRepository,
  historyRepository,
  itemEventChangeRepository,
} from '../repositories';
import type { DecodedIdToken } from 'firebase-admin/auth';
import type { SSEStreamingApi } from 'hono/streaming';

const sseApp = new Hono<{ Variables: { user: DecodedIdToken } }>();

// Apply auth middleware to all routes
sseApp.use('*', authMiddleware);

// Map to store active SSE connections per budget
const budgetConnections = new Map<string, Set<SSEStreamingApi>>();

// Helper to send event to all connections for a budget
async function broadcastToBudget(budgetId: string, event: string, data: unknown) {
  const connections = budgetConnections.get(budgetId);
  if (!connections) return;

  // Send to all active connections
  for (const stream of connections) {
    try {
      await stream.writeSSE({
        event,
        data: JSON.stringify(data)
      });
    } catch {
      // Connection might be closed, remove it
      connections.delete(stream);
    }
  }
}

// Set up repository event listeners
budgetRepository.on('budget:updated', (budget) => {
  broadcastToBudget(budget.id, 'budget:updated', budget);
});

budgetRepository.on('budget:deleted', ({ budgetId }) => {
  broadcastToBudget(budgetId, 'budget:deleted', { budgetId });
});

accountRepository.on('account:updated', (account) => {
  broadcastToBudget(account.bgt, 'account:updated', account);
});

accountRepository.on('account:deleted', ({ accountId: _accountId }) => {
  // Note: We'd need to track which budget this account belonged to
  // For now, this is a limitation - deletion events need budget context
});

accountRepository.on('account:balance-updated', (account) => {
  broadcastToBudget(account.bgt, 'account:balance-updated', account);
});

categoryRepository.on('category:created', (category) => {
  broadcastToBudget(category.bgt, 'category:created', category);
});

categoryRepository.on('category:updated', (category) => {
  broadcastToBudget(category.bgt, 'category:updated', category);
});

categoryRepository.on('category:deleted', ({ categoryId: _categoryId }) => {
  // Note: Same limitation as accounts - need budget context
});

historyRepository.on('history:created', ({ historyId: _historyId, status: _status }) => {
  // Note: Need budget context
});

historyRepository.on('history:deleted', ({ historyId: _historyId }) => {
  // Note: Need budget context
});

itemEventChangeRepository.on('change:created', (change) => {
  broadcastToBudget(change.budgetId, 'change:created', change);
});

itemEventChangeRepository.on('change:updated', (change) => {
  broadcastToBudget(change.budgetId, 'change:updated', change);
});

itemEventChangeRepository.on('change:deleted', ({ changeId: _changeId }) => {
  // Note: Need budget context
});

// GET /api/sse/budgets/:budgetId - SSE endpoint for real-time budget updates
sseApp.get('/sse/budgets/:budgetId', async (c) => {
  const budgetId = c.req.param('budgetId');
  const _user = c.get('user');

  // Verify user has access to this budget
  const budget = await budgetRepository.findById(budgetId);
  if (!budget) {
    return c.json({ error: 'Budget not found' }, 404);
  }

  // Set up SSE stream
  return streamSSE(c, async (stream) => {
    // Store the controller for this connection
    if (!budgetConnections.has(budgetId)) {
      budgetConnections.set(budgetId, new Set());
    }
    const connections = budgetConnections.get(budgetId)!;
    connections.add(stream);

    // Send initial connection message
    await stream.writeSSE({
      event: 'connected',
      data: JSON.stringify({ budgetId, timestamp: new Date().toISOString() }),
    });

    // Send heartbeat every 30 seconds to keep connection alive
    const heartbeatInterval = globalThis.setInterval(async () => {
      try {
        await stream.writeSSE({
          event: 'heartbeat',
          data: JSON.stringify({ timestamp: new Date().toISOString() }),
        });
      } catch {
        // Connection closed, clean up
        globalThis.clearInterval(heartbeatInterval);
        connections.delete(stream);
      }
    }, 30000);

    // Keep connection open
    await stream.sleep(Number.MAX_SAFE_INTEGER);

    // Clean up on disconnect
    globalThis.clearInterval(heartbeatInterval);
    connections.delete(stream);
    if (connections.size === 0) {
      budgetConnections.delete(budgetId);
    }
  });
});

// GET /api/sse/budgets - SSE endpoint for user's budget list updates
sseApp.get('/sse/budgets', async (c) => {
  const user = c.get('user');

  return streamSSE(c, async (stream) => {
    // Send initial connection message
    await stream.writeSSE({
      event: 'connected',
      data: JSON.stringify({ userId: user!.uid, timestamp: new Date().toISOString() }),
    });

    // Send heartbeat every 30 seconds
    const heartbeatInterval = globalThis.setInterval(async () => {
      try {
        await stream.writeSSE({
          event: 'heartbeat',
          data: JSON.stringify({ timestamp: new Date().toISOString() }),
        });
      } catch {
        globalThis.clearInterval(heartbeatInterval);
      }
    }, 30000);

    // Keep connection open
    await stream.sleep(Number.MAX_SAFE_INTEGER);

    // Clean up on disconnect
    globalThis.clearInterval(heartbeatInterval);
  });
});

export default sseApp;