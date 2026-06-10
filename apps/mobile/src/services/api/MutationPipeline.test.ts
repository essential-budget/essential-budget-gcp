import { describe, it, expect, beforeEach, vi } from 'vitest';
import { MutationPipeline } from '@eb-app/sse-client';
import { VersionConflictError } from '@eb-app/sse-client';

describe('MutationPipeline', () => {
  let service: MutationPipeline;

  beforeEach(() => {
    service = new MutationPipeline();
    vi.clearAllMocks();
  });

  describe('executeMutation - optimistic update flow', () => {
    it('applies optimistic update before API call', async () => {
      const callOrder: string[] = [];

      await service.executeMutation('account', 'budget:b1:account:a1', {
        operation: 'test-op',
        optimisticUpdate: () => {
          callOrder.push('optimistic');
          return { id: 'a1', nm: 'Updated' };
        },
        apiCall: async () => {
          callOrder.push('api');
          return { id: 'a1', nm: 'Updated' };
        },
        rollback: () => {
          callOrder.push('rollback');
        },
      });

      expect(callOrder).toEqual(['optimistic', 'api']);
    });

    it('returns the API call result on success', async () => {
      const apiResult = { id: 'a1', nm: 'Server Value' };

      const result = await service.executeMutation(
        'account',
        'budget:b1:account:a1',
        {
          operation: 'test-op',
          optimisticUpdate: () => ({ id: 'a1', nm: 'Optimistic' }),
          apiCall: async () => apiResult,
          rollback: () => {},
        },
      );

      expect(result).toBe(apiResult);
    });

    it('confirms optimistic update on success', async () => {
      const tracker = service.getOptimisticUpdateTracker();
      const confirmSpy = vi.spyOn(tracker, 'confirm');

      await service.executeMutation('account', 'budget:b1:account:a1', {
        operation: 'test-op',
        optimisticUpdate: () => ({ id: 'a1' }),
        apiCall: async () => ({ id: 'a1' }),
        rollback: () => {},
      });

      expect(confirmSpy).toHaveBeenCalledWith('account', 'a1');
    });
  });

  describe('executeMutation - validation', () => {
    it('rejects mutation when validator returns false', async () => {
      const apiCall = vi.fn();

      await expect(
        service.executeMutation('account', 'budget:b1:account:a1', {
          operation: 'test-op',
          validate: () => false,
          optimisticUpdate: () => ({ id: 'a1', nm: '' }),
          apiCall,
          rollback: () => {},
        }),
      ).rejects.toThrow('Validation failed');

      expect(apiCall).not.toHaveBeenCalled();
    });

    it('passes optimistic value to validator', async () => {
      const validate = vi.fn().mockReturnValue(true);
      const optimisticValue = { id: 'a1', nm: 'Test' };

      await service.executeMutation('account', 'budget:b1:account:a1', {
        operation: 'test-op',
        validate,
        optimisticUpdate: () => optimisticValue,
        apiCall: async () => optimisticValue,
        rollback: () => {},
      });

      expect(validate).toHaveBeenCalledWith(optimisticValue);
    });

    it('proceeds without validation when no validator provided', async () => {
      const result = await service.executeMutation(
        'account',
        'budget:b1:account:a1',
        {
          operation: 'test-op',
          optimisticUpdate: () => ({ id: 'a1' }),
          apiCall: async () => ({ id: 'a1' }),
          rollback: () => {},
        },
      );

      expect(result).toEqual({ id: 'a1' });
    });
  });

  describe('executeMutation - error handling and rollback', () => {
    it('calls rollback when API fails and version matches', async () => {
      const rollback = vi.fn();

      await expect(
        service.executeMutation('account', 'budget:b1:account:a1', {
          operation: 'test-op',
          optimisticUpdate: () => ({ id: 'a1' }),
          apiCall: async () => {
            throw new Error('Server error');
          },
          rollback,
        }),
      ).rejects.toThrow();

      expect(rollback).toHaveBeenCalled();
    });

    it('does NOT rollback when version changed (SSE updated state)', async () => {
      const rollback = vi.fn();
      const tracker = service.getOptimisticUpdateTracker();

      await expect(
        service.executeMutation('account', 'budget:b1:account:a1', {
          operation: 'test-op',
          optimisticUpdate: () => ({ id: 'a1' }),
          apiCall: async () => {
            // Simulate SSE event changing the version during API call
            tracker.track('account', 'a1');
            throw new Error('Server error');
          },
          rollback,
        }),
      ).rejects.toThrow();

      expect(rollback).not.toHaveBeenCalled();
    });

    it('re-throws VersionConflictError without sanitization', async () => {
      const conflictError = new VersionConflictError('Version conflict', 5, {
        id: 'a1',
        nm: 'Server Data',
        ver: 5,
      });

      await expect(
        service.executeMutation('account', 'budget:b1:account:a1', {
          operation: 'test-op',
          optimisticUpdate: () => ({ id: 'a1' }),
          apiCall: async () => {
            throw conflictError;
          },
          rollback: () => {},
        }),
      ).rejects.toBe(conflictError);
    });

    it('sanitizes non-VersionConflictError errors', async () => {
      const internalError = new Error('Internal DB error at /db/query.ts:123');

      const thrown = await service
        .executeMutation('account', 'budget:b1:account:a1', {
          operation: 'test-op',
          optimisticUpdate: () => ({ id: 'a1' }),
          apiCall: async () => {
            throw internalError;
          },
          rollback: () => {},
        })
        .catch((e: any) => e);

      // Should NOT contain internal path details
      expect(thrown).not.toBe(internalError);
      expect(thrown.message).not.toContain('/db/query.ts');
    });
  });

  describe('executeMutation - queue serialization', () => {
    it('serializes mutations for the same entity key', async () => {
      const callOrder: string[] = [];

      const mutation1 = service.executeMutation(
        'account',
        'budget:b1:account:a1',
        {
          operation: 'update-1',
          optimisticUpdate: () => ({}),
          apiCall: async () => {
            await new Promise((r) => setTimeout(r, 50));
            callOrder.push('api-1-done');
            return {};
          },
          rollback: () => {},
        },
      );

      const mutation2 = service.executeMutation(
        'account',
        'budget:b1:account:a1',
        {
          operation: 'update-2',
          optimisticUpdate: () => ({}),
          apiCall: async () => {
            callOrder.push('api-2-done');
            return {};
          },
          rollback: () => {},
        },
      );

      await Promise.all([mutation1, mutation2]);

      // api-1 should complete before api-2 starts
      expect(callOrder).toEqual(['api-1-done', 'api-2-done']);
    });

    it('runs mutations for different entity keys in parallel', async () => {
      const callOrder: string[] = [];
      let resolve1: (() => void) | undefined;
      const gate1 = new Promise<void>((r) => {
        resolve1 = r;
      });

      const mutation1 = service.executeMutation(
        'account',
        'budget:b1:account:a1',
        {
          operation: 'update-a1',
          optimisticUpdate: () => ({}),
          apiCall: async () => {
            callOrder.push('api-a1-start');
            await gate1;
            callOrder.push('api-a1-done');
            return {};
          },
          rollback: () => {},
        },
      );

      // Give mutation1 time to start
      await new Promise((r) => setTimeout(r, 10));

      const mutation2 = service.executeMutation(
        'account',
        'budget:b1:account:a2',
        {
          operation: 'update-a2',
          optimisticUpdate: () => ({}),
          apiCall: async () => {
            callOrder.push('api-a2-done');
            return {};
          },
          rollback: () => {},
        },
      );

      await mutation2;
      // a2 should finish while a1 is still waiting
      expect(callOrder).toContain('api-a2-done');
      expect(callOrder).not.toContain('api-a1-done');

      resolve1!();
      await mutation1;
      expect(callOrder).toContain('api-a1-done');
    });
  });

  describe('isPending', () => {
    it('returns true while mutation is in progress', async () => {
      let resolveApi: (() => void) | undefined;
      const apiGate = new Promise<void>((r) => {
        resolveApi = r;
      });

      const mutationPromise = service.executeMutation(
        'account',
        'budget:b1:account:a1',
        {
          operation: 'test-op',
          optimisticUpdate: () => ({}),
          apiCall: async () => {
            await apiGate;
            return {};
          },
          rollback: () => {},
        },
      );

      // Should be pending during API call
      await new Promise((r) => setTimeout(r, 10));
      expect(service.isPending('account', 'a1')).toBe(true);

      resolveApi!();
      await mutationPromise;

      // Should not be pending after completion
      expect(service.isPending('account', 'a1')).toBe(false);
    });

    it('clears pending state even when mutation fails', async () => {
      await service
        .executeMutation('account', 'budget:b1:account:a1', {
          operation: 'test-op',
          optimisticUpdate: () => ({}),
          apiCall: async () => {
            throw new Error('fail');
          },
          rollback: () => {},
        })
        .catch(() => {});

      expect(service.isPending('account', 'a1')).toBe(false);
    });

    it('clears pending state when validation fails', async () => {
      await service
        .executeMutation('account', 'budget:b1:account:a1', {
          operation: 'test-op',
          validate: () => false,
          optimisticUpdate: () => ({}),
          apiCall: async () => ({}),
          rollback: () => {},
        })
        .catch(() => {});

      expect(service.isPending('account', 'a1')).toBe(false);
    });
  });

  describe('getPendingCount', () => {
    it('tracks multiple pending mutations', async () => {
      let resolveApi1: (() => void) | undefined;
      let resolveApi2: (() => void) | undefined;
      const gate1 = new Promise<void>((r) => {
        resolveApi1 = r;
      });
      const gate2 = new Promise<void>((r) => {
        resolveApi2 = r;
      });

      const m1 = service.executeMutation('account', 'budget:b1:account:a1', {
        operation: 'op-1',
        optimisticUpdate: () => ({}),
        apiCall: async () => {
          await gate1;
          return {};
        },
        rollback: () => {},
      });

      const m2 = service.executeMutation('item', 'budget:b1:item:i1', {
        operation: 'op-2',
        optimisticUpdate: () => ({}),
        apiCall: async () => {
          await gate2;
          return {};
        },
        rollback: () => {},
      });

      await new Promise((r) => setTimeout(r, 10));
      expect(service.getPendingCount()).toBe(2);

      resolveApi1!();
      await m1;
      expect(service.getPendingCount()).toBe(1);

      resolveApi2!();
      await m2;
      expect(service.getPendingCount()).toBe(0);
    });
  });

  describe('getMutationQueue - scope clearing', () => {
    it('clearScope removes queued mutations for that scope', async () => {
      const queue = service.getMutationQueue();
      let resolveApi: (() => void) | undefined;
      const apiGate = new Promise<void>((r) => {
        resolveApi = r;
      });

      const mutationPromise = service.executeMutation(
        'account',
        'budget:b1:account:a1',
        {
          operation: 'op-1',
          optimisticUpdate: () => ({}),
          apiCall: async () => {
            await apiGate;
            return {};
          },
          rollback: () => {},
        },
      );

      await new Promise((r) => setTimeout(r, 10));
      expect(queue.getTotalPendingCount()).toBe(1);

      queue.clearScope('budget:b1:');
      expect(queue.getTotalPendingCount()).toBe(0);

      // Resolve to prevent unhandled rejection
      resolveApi!();
      await mutationPromise;
    });
  });
});
