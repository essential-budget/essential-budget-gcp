/**
 * MockAIProvider operation dispatch.
 *
 * The mock provider routes canned responses by sniffing the prompt text, so
 * its detection must track the REAL prompt language. Slice 3.3 reworded the
 * budget-analysis prompt header to "CURRENT BUDGET FLOWS"; the mock accepts
 * both the Flow header and the legacy Item header (old prompts in flight).
 */

import { describe, it, expect } from 'bun:test';
import { MockAIProvider } from '../mock.provider';

const provider = new MockAIProvider();

async function completionFor(prompt: string): Promise<string> {
  const res = await provider.getCompletion(
    [{ role: 'user', content: prompt }],
    'high',
  );
  return res.content;
}

describe('MockAIProvider.detectOperation via getCompletion', () => {
  it('routes the Flow-worded analysis prompt to the budget-analyze response', async () => {
    const content = await completionFor(
      'TASK: Analyze recent bank transactions against this budget and suggest improvements.\n=== CURRENT BUDGET FLOWS ===\n(no flows)',
    );
    const parsed = JSON.parse(content) as { summary: string };
    expect(parsed.summary).toBe(
      'Found 1 new charge, 1 amount increase, 1 inactive flow',
    );
  });

  it('still routes the LEGACY Item-worded analysis prompt to budget-analyze', async () => {
    const content = await completionFor(
      'TASK: Analyze recent bank transactions against this budget.\n=== CURRENT BUDGET ITEMS ===\n(no items)',
    );
    const parsed = JSON.parse(content) as { summary: string };
    expect(parsed.summary).toContain('inactive flow');
  });

  it('routes matching prompts to transaction-match, not budget-analyze', async () => {
    const content = await completionFor(
      'TASK: Match bank transactions to scheduled budget flows.\nTRANSACTIONS (Date,Description,Amount,Hash):',
    );
    const parsed = JSON.parse(content) as Array<{ actId: string }>;
    expect(Array.isArray(parsed)).toBe(true);
    expect(parsed[0].actId).toBeDefined();
  });

  it('falls back to the default response for unknown prompts', async () => {
    const content = await completionFor('hello there');
    expect(JSON.parse(content)).toEqual({ success: true });
  });
});
