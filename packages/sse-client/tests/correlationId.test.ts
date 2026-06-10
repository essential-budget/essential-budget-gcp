import { describe, it, expect } from 'vitest';
import { generateCorrelationId } from '../src/http/correlationId.js';
import { generateCorrelationId as exportedFromIndex } from '../src/index.js';

/**
 * generateCorrelationId is the single source of the correlation-ID format
 * used by HttpClient, the React useApiRequest adapter, and the mobile app's
 * fetchWithAuth/useApiRequest. SSE mutation-confirmation matching carries
 * these IDs end to end, so the format is pinned here.
 */
describe('generateCorrelationId', () => {
  it('produces "<epoch-millis>-<base36>" (the historical format)', () => {
    const id = generateCorrelationId();
    expect(id).toMatch(/^\d{13}-[a-z0-9]{1,9}$/);

    const [timestampPart] = id.split('-');
    const timestamp = Number(timestampPart);
    expect(Math.abs(Date.now() - timestamp)).toBeLessThan(5000);
  });

  it('produces unique ids across many rapid calls', () => {
    const ids = new Set(
      Array.from({ length: 200 }, () => generateCorrelationId()),
    );
    expect(ids.size).toBe(200);
  });

  it('is exported from the package index (the import path apps rely on)', () => {
    expect(exportedFromIndex).toBe(generateCorrelationId);
  });
});
