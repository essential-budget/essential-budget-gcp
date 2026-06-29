/**
 * Minimal MutationPipeline tests for the sse-client package.
 *
 * The thorough test suite lives at apps/mobile/src/services/api/MutationPipeline.test.ts.
 * This file covers basic integration with internal components to ensure the library
 * exports work correctly from source paths.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { MutationPipeline } from '../src/core/MutationPipeline.js';
import { VersionConflictError } from '../src/core/VersionConflictError.js';
import { ApiErrorHandler } from '../src/core/ApiErrorHandler.js';

describe('MutationPipeline', () => {
  let pipeline: MutationPipeline;

  beforeEach(() => {
    pipeline = new MutationPipeline();
    vi.clearAllMocks();
  });

  describe('constructor', () => {
    it('creates with default ApiErrorHandler', () => {
      const p = new MutationPipeline();
      expect(p.getApiErrorHandler()).toBeInstanceOf(ApiErrorHandler);
    });

    it('accepts a custom ApiErrorHandler', () => {
      const custom = new ApiErrorHandler();
      const p = new MutationPipeline(custom);
      expect(p.getApiErrorHandler()).toBe(custom);
    });
  });

  describe('executeMutation - optimistic flow', () => {
    it('applies optimistic update before API call', async () => {
      const callOrder: string[] = [];

      await pipeline.executeMutation('account', 'budget:b1:account:a1', {
        operation: 'update-name',
        optimisticUpdate: () => {
          callOrder.push('optimistic');
          return { id: 'a1', nm: 'Optimistic' };
        },
        apiCall: async () => {
          callOrder.push('api');
          return { id: 'a1', nm: 'Server' };
        },
        rollback: () => {
          callOrder.push('rollback');
        },
      });

      expect(callOrder).toEqual(['optimistic', 'api']);
    });

    it('confirms optimistic update on success', async () => {
      const tracker = pipeline.getOptimisticUpdateTracker();
      const confirmSpy = vi.spyOn(tracker, 'confirm');

      await pipeline.executeMutation('item', 'budget:b1:item:i1', {
        operation: 'update',
        optimisticUpdate: () => ({}),
        apiCall: async () => ({}),
        rollback: () => {},
      });

      expect(confirmSpy).toHaveBeenCalledWith('item', 'i1');
    });
  });

  describe('executeMutation - error handling', () => {
    it('rolls back when API fails and version matches', async () => {
      const rollback = vi.fn();

      await expect(
        pipeline.executeMutation('account', 'budget:b1:account:a1', {
          operation: 'update',
          optimisticUpdate: () => ({}),
          apiCall: async () => {
            throw new Error('Server error');
          },
          rollback,
        }),
      ).rejects.toThrow();

      expect(rollback).toHaveBeenCalled();
    });

    it('skips rollback when version is stale', async () => {
      const rollback = vi.fn();
      const tracker = pipeline.getOptimisticUpdateTracker();

      await expect(
        pipeline.executeMutation('account', 'budget:b1:account:a1', {
          operation: 'update',
          optimisticUpdate: () => ({}),
          apiCall: async () => {
            // Simulate SSE event bumping the version during API call
            tracker.track('account', 'a1');
            throw new Error('Server error');
          },
          rollback,
        }),
      ).rejects.toThrow();

      expect(rollback).not.toHaveBeenCalled();
    });

    it('passes VersionConflictError through unsanitized', async () => {
      const conflictError = new VersionConflictError('conflict', 5, { ver: 5 });

      await expect(
        pipeline.executeMutation('account', 'budget:b1:account:a1', {
          operation: 'update',
          optimisticUpdate: () => ({}),
          apiCall: async () => {
            throw conflictError;
          },
          rollback: () => {},
        }),
      ).rejects.toBe(conflictError);
    });
  });

  describe('executeMutation - validation', () => {
    it('rejects before API call when validation fails', async () => {
      const apiCall = vi.fn();

      await expect(
        pipeline.executeMutation('account', 'budget:b1:account:a1', {
          operation: 'update',
          validate: () => false,
          optimisticUpdate: () => ({}),
          apiCall,
          rollback: () => {},
        }),
      ).rejects.toThrow('Validation failed');

      expect(apiCall).not.toHaveBeenCalled();
    });

    it('propagates the message when the validate callback throws its own Error', async () => {
      const apiCall = vi.fn();

      await expect(
        pipeline.executeMutation('item', 'budget:b1:item:i1', {
          operation: 'update',
          validate: () => {
            throw new Error('Invalid item: sort: Sort order must be positive');
          },
          optimisticUpdate: () => ({}),
          apiCall,
          rollback: () => {},
        }),
      ).rejects.toThrow('Invalid item: sort: Sort order must be positive');

      expect(apiCall).not.toHaveBeenCalled();
    });

    it('cleans up pending state when validate throws', async () => {
      await pipeline
        .executeMutation('item', 'budget:b1:item:i1', {
          operation: 'update',
          validate: () => {
            throw new Error('boom');
          },
          optimisticUpdate: () => ({}),
          apiCall: async () => ({}),
          rollback: () => {},
        })
        .catch(() => {});

      expect(pipeline.isPending('item', 'i1')).toBe(false);
      expect(pipeline.getPendingCount()).toBe(0);
    });
  });

  describe('isPending / getPendingCount', () => {
    it('tracks pending state during mutation execution', async () => {
      let resolveApi: (() => void) | undefined;
      const gate = new Promise<void>((r) => {
        resolveApi = r;
      });

      const mutationPromise = pipeline.executeMutation(
        'account',
        'budget:b1:account:a1',
        {
          operation: 'update',
          optimisticUpdate: () => ({}),
          apiCall: async () => {
            await gate;
            return {};
          },
          rollback: () => {},
        },
      );

      await new Promise((r) => setTimeout(r, 10));
      expect(pipeline.isPending('account', 'a1')).toBe(true);
      expect(pipeline.getPendingCount()).toBe(1);

      resolveApi!();
      await mutationPromise;

      expect(pipeline.isPending('account', 'a1')).toBe(false);
      expect(pipeline.getPendingCount()).toBe(0);
    });

    it('clears pending state on failure', async () => {
      await pipeline
        .executeMutation('account', 'budget:b1:account:a1', {
          operation: 'update',
          optimisticUpdate: () => ({}),
          apiCall: async () => {
            throw new Error('fail');
          },
          rollback: () => {},
        })
        .catch(() => {});

      expect(pipeline.isPending('account', 'a1')).toBe(false);
      expect(pipeline.getPendingCount()).toBe(0);
    });
  });
});
