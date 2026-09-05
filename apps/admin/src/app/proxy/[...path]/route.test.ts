// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NextRequest } from 'next/server';

const { handleProxy } = vi.hoisted(() => ({ handleProxy: vi.fn() }));
vi.mock('@/lib/proxy-handler', () => ({ handleProxy }));

import * as route from './route';

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;

describe('/proxy/[...path] route', () => {
  beforeEach(() => {
    handleProxy.mockReset();
  });

  it('is never cached', () => {
    expect(route.dynamic).toBe('force-dynamic');
  });

  it('exports exactly GET, POST, PUT, PATCH and DELETE', () => {
    expect(Object.keys(route).sort()).toEqual([...METHODS, 'dynamic'].sort());
  });

  it.each(METHODS)(
    '%s awaits the path params and hands the request to handleProxy',
    async (method) => {
      const upstream = new Response('body', { status: 418 });
      handleProxy.mockResolvedValueOnce(upstream);
      const request = new Request('http://127.0.0.1:3100/proxy/api/health', {
        method,
      }) as NextRequest;
      const params = Promise.resolve({ path: ['api', 'health'] });

      const response = await route[method](request, { params });

      expect(response).toBe(upstream);
      expect(handleProxy).toHaveBeenCalledTimes(1);
      expect(handleProxy).toHaveBeenCalledWith(request, ['api', 'health']);
    },
  );
});
