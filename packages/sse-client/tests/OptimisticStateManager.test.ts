import { describe, it, expect, beforeEach, vi } from 'vitest';
import { OptimisticStateManager } from '../src/core/OptimisticStateManager.js';
import type { OptimisticConfirmHandler } from '../src/types.js';

function createMockHandler(): OptimisticConfirmHandler {
  return {
    confirmCreate: vi.fn(),
    confirmUpdate: vi.fn(),
    confirmDelete: vi.fn(),
  };
}

describe('OptimisticStateManager', () => {
  let manager: OptimisticStateManager;

  beforeEach(() => {
    manager = new OptimisticStateManager();
  });

  describe('track + confirm - create operation', () => {
    it('delegates to handler.confirmCreate with tempId and realData', () => {
      const handler = createMockHandler();
      const rollback = vi.fn();

      manager.track('corr-1', {
        entityType: 'account',
        operation: 'create',
        tempId: 'temp-abc',
        rollback,
      });

      const realData = { id: 'real-123', nm: 'New Account' };
      const result = manager.confirm('corr-1', realData, handler);

      expect(result).toBe(true);
      expect(handler.confirmCreate).toHaveBeenCalledWith(
        'account',
        'temp-abc',
        realData,
      );
      expect(handler.confirmUpdate).not.toHaveBeenCalled();
      expect(handler.confirmDelete).not.toHaveBeenCalled();
    });

    it('does not call confirmCreate if tempId is missing', () => {
      const handler = createMockHandler();

      manager.track('corr-1', {
        entityType: 'account',
        operation: 'create',
        // no tempId
        rollback: vi.fn(),
      });

      const result = manager.confirm('corr-1', {}, handler);

      expect(result).toBe(true);
      expect(handler.confirmCreate).not.toHaveBeenCalled();
    });
  });

  describe('track + confirm - update operation', () => {
    it('delegates to handler.confirmUpdate with entityId and realData', () => {
      const handler = createMockHandler();

      manager.track('corr-2', {
        entityType: 'item',
        operation: 'update',
        entityId: 'item-42',
        previousState: { nm: 'Old Name' },
        rollback: vi.fn(),
      });

      const realData = { id: 'item-42', nm: 'New Name' };
      const result = manager.confirm('corr-2', realData, handler);

      expect(result).toBe(true);
      expect(handler.confirmUpdate).toHaveBeenCalledWith(
        'item',
        'item-42',
        realData,
      );
      expect(handler.confirmCreate).not.toHaveBeenCalled();
      expect(handler.confirmDelete).not.toHaveBeenCalled();
    });

    it('does not call confirmUpdate if entityId is missing', () => {
      const handler = createMockHandler();

      manager.track('corr-2', {
        entityType: 'item',
        operation: 'update',
        // no entityId
        rollback: vi.fn(),
      });

      const result = manager.confirm('corr-2', {}, handler);

      expect(result).toBe(true);
      expect(handler.confirmUpdate).not.toHaveBeenCalled();
    });
  });

  describe('track + confirm - delete operation', () => {
    it('delegates to handler.confirmDelete with entityId', () => {
      const handler = createMockHandler();

      manager.track('corr-3', {
        entityType: 'account',
        operation: 'delete',
        entityId: 'acc-99',
        rollback: vi.fn(),
      });

      const result = manager.confirm('corr-3', null, handler);

      expect(result).toBe(true);
      expect(handler.confirmDelete).toHaveBeenCalledWith('account', 'acc-99');
      expect(handler.confirmCreate).not.toHaveBeenCalled();
      expect(handler.confirmUpdate).not.toHaveBeenCalled();
    });

    it('does not call confirmDelete if entityId is missing', () => {
      const handler = createMockHandler();

      manager.track('corr-3', {
        entityType: 'account',
        operation: 'delete',
        // no entityId
        rollback: vi.fn(),
      });

      const result = manager.confirm('corr-3', null, handler);

      expect(result).toBe(true);
      expect(handler.confirmDelete).not.toHaveBeenCalled();
    });
  });

  describe('confirm - unknown correlationId', () => {
    it('returns false for untracked correlationId', () => {
      const handler = createMockHandler();
      const result = manager.confirm('nonexistent', {}, handler);

      expect(result).toBe(false);
      expect(handler.confirmCreate).not.toHaveBeenCalled();
      expect(handler.confirmUpdate).not.toHaveBeenCalled();
      expect(handler.confirmDelete).not.toHaveBeenCalled();
    });
  });

  describe('confirm - removes entry after confirmation', () => {
    it('second confirm for same correlationId returns false', () => {
      const handler = createMockHandler();

      manager.track('corr-1', {
        entityType: 'item',
        operation: 'update',
        entityId: 'i1',
        rollback: vi.fn(),
      });

      expect(manager.confirm('corr-1', {}, handler)).toBe(true);
      expect(manager.confirm('corr-1', {}, handler)).toBe(false);
    });
  });

  describe('rollback', () => {
    it('calls the entry rollback function', () => {
      const rollback = vi.fn();

      manager.track('corr-1', {
        entityType: 'account',
        operation: 'create',
        tempId: 'temp-1',
        rollback,
      });

      manager.rollback('corr-1');

      expect(rollback).toHaveBeenCalledOnce();
      expect(manager.has('corr-1')).toBe(false);
    });

    it('is a no-op for unknown correlationId', () => {
      // Should not throw
      manager.rollback('nonexistent');
      expect(manager.size).toBe(0);
    });

    it('removes the entry after rollback', () => {
      const rollback = vi.fn();
      manager.track('corr-1', {
        entityType: 'item',
        operation: 'update',
        entityId: 'i1',
        rollback,
      });

      manager.rollback('corr-1');

      expect(manager.has('corr-1')).toBe(false);
      expect(manager.size).toBe(0);

      // Second rollback should be a no-op
      manager.rollback('corr-1');
      expect(rollback).toHaveBeenCalledOnce();
    });
  });

  describe('rollbackAll', () => {
    it('calls rollback on every pending entry', () => {
      const rollback1 = vi.fn();
      const rollback2 = vi.fn();
      const rollback3 = vi.fn();

      manager.track('corr-1', {
        entityType: 'account',
        operation: 'create',
        tempId: 'temp-1',
        rollback: rollback1,
      });
      manager.track('corr-2', {
        entityType: 'item',
        operation: 'update',
        entityId: 'i1',
        rollback: rollback2,
      });
      manager.track('corr-3', {
        entityType: 'account',
        operation: 'delete',
        entityId: 'a1',
        rollback: rollback3,
      });

      expect(manager.size).toBe(3);

      manager.rollbackAll();

      expect(rollback1).toHaveBeenCalledOnce();
      expect(rollback2).toHaveBeenCalledOnce();
      expect(rollback3).toHaveBeenCalledOnce();
      expect(manager.size).toBe(0);
    });

    it('is a no-op when empty', () => {
      // Should not throw
      manager.rollbackAll();
      expect(manager.size).toBe(0);
    });
  });

  describe('has / get / size consistency', () => {
    it('has returns true for tracked entries', () => {
      manager.track('corr-1', {
        entityType: 'account',
        operation: 'create',
        tempId: 'temp-1',
        rollback: vi.fn(),
      });

      expect(manager.has('corr-1')).toBe(true);
      expect(manager.has('corr-2')).toBe(false);
    });

    it('get returns the entry with timestamp', () => {
      const rollback = vi.fn();
      manager.track('corr-1', {
        entityType: 'item',
        operation: 'update',
        entityId: 'i1',
        previousState: { nm: 'Old' },
        rollback,
      });

      const entry = manager.get('corr-1');
      expect(entry).toBeDefined();
      expect(entry!.entityType).toBe('item');
      expect(entry!.operation).toBe('update');
      expect(entry!.entityId).toBe('i1');
      expect(entry!.previousState).toEqual({ nm: 'Old' });
      expect(entry!.rollback).toBe(rollback);
      expect(entry!.timestamp).toBeGreaterThan(0);
    });

    it('get returns undefined for missing entry', () => {
      expect(manager.get('nonexistent')).toBeUndefined();
    });

    it('size reflects actual count', () => {
      expect(manager.size).toBe(0);

      manager.track('corr-1', {
        entityType: 'a',
        operation: 'create',
        rollback: vi.fn(),
      });
      expect(manager.size).toBe(1);

      manager.track('corr-2', {
        entityType: 'b',
        operation: 'update',
        rollback: vi.fn(),
      });
      expect(manager.size).toBe(2);

      manager.rollback('corr-1');
      expect(manager.size).toBe(1);
    });
  });

  describe('clear', () => {
    it('removes all entries without calling rollback', () => {
      const rollback1 = vi.fn();
      const rollback2 = vi.fn();

      manager.track('corr-1', {
        entityType: 'account',
        operation: 'create',
        rollback: rollback1,
      });
      manager.track('corr-2', {
        entityType: 'item',
        operation: 'update',
        rollback: rollback2,
      });

      manager.clear();

      expect(manager.size).toBe(0);
      expect(manager.has('corr-1')).toBe(false);
      expect(manager.has('corr-2')).toBe(false);
      // clear does NOT call rollback, unlike rollbackAll
      expect(rollback1).not.toHaveBeenCalled();
      expect(rollback2).not.toHaveBeenCalled();
    });
  });
});
