import { describe, it, expect, beforeEach } from 'vitest';
import { MutationQueue } from '../src/core/MutationQueue.js';

describe('MutationQueue', () => {
  let queue: MutationQueue;

  beforeEach(() => {
    queue = new MutationQueue();
  });

  describe('enqueue - serialization', () => {
    it('serializes mutations for the same entity key', async () => {
      const callOrder: string[] = [];

      const m1 = queue.enqueue('scope:b1:order:1', async () => {
        callOrder.push('api-1-start');
        await new Promise((r) => setTimeout(r, 50));
        callOrder.push('api-1-done');
        return 'result-1';
      });

      const m2 = queue.enqueue('scope:b1:order:1', async () => {
        callOrder.push('api-2-start');
        return 'result-2';
      });

      const [r1, r2] = await Promise.all([m1, m2]);

      expect(r1).toBe('result-1');
      expect(r2).toBe('result-2');
      // api-1 must complete before api-2 starts
      expect(callOrder).toEqual(['api-1-start', 'api-1-done', 'api-2-start']);
    });

    it('runs mutations for different entity keys in parallel', async () => {
      const callOrder: string[] = [];
      let resolveGate: (() => void) | undefined;
      const gate = new Promise<void>((r) => {
        resolveGate = r;
      });

      const m1 = queue.enqueue('scope:b1:order:1', async () => {
        callOrder.push('order-1-start');
        await gate;
        callOrder.push('order-1-done');
        return 'order-1';
      });

      // Let m1 start
      await new Promise((r) => setTimeout(r, 10));

      const m2 = queue.enqueue('scope:b1:order:2', async () => {
        callOrder.push('order-2-done');
        return 'order-2';
      });

      await m2;
      // order-2 finishes while order-1 is still waiting
      expect(callOrder).toContain('order-2-done');
      expect(callOrder).not.toContain('order-1-done');

      resolveGate!();
      await m1;
      expect(callOrder).toContain('order-1-done');
    });
  });

  describe('enqueue - error handling', () => {
    it('error in previous mutation does not block next mutation', async () => {
      const m1 = queue.enqueue('scope:b1:order:1', async () => {
        throw new Error('first mutation failed');
      });

      await expect(m1).rejects.toThrow('first mutation failed');

      const m2 = queue.enqueue('scope:b1:order:1', async () => {
        return 'recovered';
      });

      const result = await m2;
      expect(result).toBe('recovered');
    });

    it('returns the result of each mutation independently', async () => {
      const r1 = await queue.enqueue('key:a', async () => 42);
      const r2 = await queue.enqueue('key:a', async () => 'hello');

      expect(r1).toBe(42);
      expect(r2).toBe('hello');
    });
  });

  describe('enqueue - queue cleanup', () => {
    it('cleans up queue entry after mutation completes', async () => {
      expect(queue.getTotalPendingCount()).toBe(0);

      await queue.enqueue('scope:b1:order:1', async () => 'done');

      // After the microtask/finally runs, the queue entry is removed
      await new Promise((r) => setTimeout(r, 10));
      expect(queue.getTotalPendingCount()).toBe(0);
    });

    it('cleans up queue entry after mutation fails', async () => {
      await queue
        .enqueue('scope:b1:order:1', async () => {
          throw new Error('fail');
        })
        .catch(() => {});

      await new Promise((r) => setTimeout(r, 10));
      expect(queue.getTotalPendingCount()).toBe(0);
    });
  });

  describe('clearScope', () => {
    it('removes all queues matching the given prefix', async () => {
      let resolve1: (() => void) | undefined;
      let resolve2: (() => void) | undefined;
      const gate1 = new Promise<void>((r) => {
        resolve1 = r;
      });
      const gate2 = new Promise<void>((r) => {
        resolve2 = r;
      });

      const m1 = queue.enqueue('budget:b1:order:1', async () => {
        await gate1;
        return 1;
      });
      const m2 = queue.enqueue('budget:b1:order:2', async () => {
        await gate2;
        return 2;
      });

      await new Promise((r) => setTimeout(r, 10));
      expect(queue.getPendingCount('budget:b1:')).toBe(2);

      queue.clearScope('budget:b1:');
      expect(queue.getPendingCount('budget:b1:')).toBe(0);
      expect(queue.getTotalPendingCount()).toBe(0);

      // Resolve to prevent unhandled rejections
      resolve1!();
      resolve2!();
      await Promise.allSettled([m1, m2]);
    });

    it('does not affect queues with a different prefix', async () => {
      let resolve1: (() => void) | undefined;
      let resolve2: (() => void) | undefined;
      const gate1 = new Promise<void>((r) => {
        resolve1 = r;
      });
      const gate2 = new Promise<void>((r) => {
        resolve2 = r;
      });

      const m1 = queue.enqueue('budget:b1:order:1', async () => {
        await gate1;
        return 1;
      });
      const m2 = queue.enqueue('budget:b2:order:1', async () => {
        await gate2;
        return 2;
      });

      await new Promise((r) => setTimeout(r, 10));
      expect(queue.getTotalPendingCount()).toBe(2);

      queue.clearScope('budget:b1:');
      expect(queue.getPendingCount('budget:b1:')).toBe(0);
      expect(queue.getPendingCount('budget:b2:')).toBe(1);
      expect(queue.getTotalPendingCount()).toBe(1);

      resolve1!();
      resolve2!();
      await Promise.allSettled([m1, m2]);
    });
  });

  describe('getPendingCount / getTotalPendingCount', () => {
    it('returns 0 for empty queue', () => {
      expect(queue.getPendingCount('any:')).toBe(0);
      expect(queue.getTotalPendingCount()).toBe(0);
    });

    it('counts active mutations accurately', async () => {
      let resolve1: (() => void) | undefined;
      let resolve2: (() => void) | undefined;
      let resolve3: (() => void) | undefined;
      const gate1 = new Promise<void>((r) => {
        resolve1 = r;
      });
      const gate2 = new Promise<void>((r) => {
        resolve2 = r;
      });
      const gate3 = new Promise<void>((r) => {
        resolve3 = r;
      });

      const m1 = queue.enqueue('budget:b1:order:1', async () => {
        await gate1;
      });
      const m2 = queue.enqueue('budget:b1:order:2', async () => {
        await gate2;
      });
      const m3 = queue.enqueue('budget:b2:order:3', async () => {
        await gate3;
      });

      await new Promise((r) => setTimeout(r, 10));

      expect(queue.getPendingCount('budget:b1:')).toBe(2);
      expect(queue.getPendingCount('budget:b2:')).toBe(1);
      expect(queue.getTotalPendingCount()).toBe(3);

      resolve1!();
      await m1;
      await new Promise((r) => setTimeout(r, 10));

      expect(queue.getPendingCount('budget:b1:')).toBe(1);
      expect(queue.getTotalPendingCount()).toBe(2);

      resolve2!();
      resolve3!();
      await Promise.allSettled([m2, m3]);
    });
  });
});
