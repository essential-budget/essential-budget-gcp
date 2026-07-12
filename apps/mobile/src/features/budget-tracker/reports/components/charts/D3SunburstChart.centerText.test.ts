/**
 * updateCenterText: the sunburst's center-label contract for EVENT nodes.
 * A Paid/Resolved flow event shows its name plus a status icon + label;
 * scheduled events hide the status group; non-event nodes restore the
 * primary name styling.
 */

import { describe, it, expect, vi } from 'vitest';
import { updateCenterText } from './D3SunburstChart';
import { FlowEventStatus } from '@my-eb-app/shared/types/budget-tracker';

function fakeSelection() {
  const calls: Record<string, unknown[][]> = {};
  const sel: any = {};
  for (const m of ['text', 'attr', 'style']) {
    calls[m] = [];
    sel[m] = vi.fn((...args: unknown[]) => {
      calls[m].push(args);
      return sel;
    });
  }
  sel.calls = calls;
  return sel;
}

function selections() {
  return {
    eventLabel: fakeSelection(),
    statusGroup: fakeSelection(),
    statusIcon: fakeSelection(),
    statusText: fakeSelection(),
    name: fakeSelection(),
    value: fakeSelection(),
    percentage: fakeSelection(),
  };
}

const scaledFontSizes = {
  sunburstCenterName: 16,
  sunburstCenterValue: 14,
  sunburstCenterPercentage: 12,
} as never;

const eventNode = (sts: string) =>
  ({
    value: 5000,
    data: {
      id: 'node-e9',
      name: 'Jul 5',
      entityType: 'event',
      entity: {
        nm: 'Groceries (2)',
        payOn: new Date('2026-07-05T12:00:00Z'),
        sts,
      },
    },
  }) as never;

describe('updateCenterText (event nodes)', () => {
  it('shows the Paid status icon + label for a paid flow event', () => {
    const sels = selections();
    updateCenterText({
      node: eventNode(FlowEventStatus.Paid),
      rootValue: 10000,
      selections: sels as never,
      scaledFontSizes,
      formatValue: (v: number) => `$${v}`,
    });

    expect(sels.eventLabel.text).toHaveBeenCalledWith('Groceries (2)');
    expect(sels.statusGroup.style).toHaveBeenCalledWith('display', null);
    expect(sels.statusIcon.attr).toHaveBeenCalledWith(
      'href',
      '#sunburst-paid-icon',
    );
    expect(sels.statusText.text).toHaveBeenCalledWith('Paid');
    expect(sels.percentage.text).toHaveBeenCalledWith('50.0%');
  });

  it('shows Resolved for a resolved flow event', () => {
    const sels = selections();
    updateCenterText({
      node: eventNode(FlowEventStatus.Resolved),
      rootValue: 10000,
      selections: sels as never,
      scaledFontSizes,
      formatValue: (v: number) => `$${v}`,
    });

    expect(sels.statusIcon.attr).toHaveBeenCalledWith(
      'href',
      '#sunburst-resolved-icon',
    );
    expect(sels.statusText.text).toHaveBeenCalledWith('Resolved');
  });

  it('hides the status group for a scheduled event and for non-event nodes', () => {
    const sels = selections();
    updateCenterText({
      node: eventNode(FlowEventStatus.Scheduled),
      rootValue: 10000,
      selections: sels as never,
      scaledFontSizes,
      formatValue: (v: number) => `$${v}`,
    });
    expect(sels.statusGroup.style).toHaveBeenCalledWith('display', 'none');

    const sels2 = selections();
    updateCenterText({
      node: {
        value: 100,
        data: { id: 'cat-1', name: 'Food', entityType: 'category' },
      } as never,
      rootValue: 10000,
      selections: sels2 as never,
      scaledFontSizes,
      formatValue: (v: number) => `$${v}`,
    });
    expect(sels2.name.text).toHaveBeenCalledWith('Food');
    expect(sels2.statusGroup.style).toHaveBeenCalledWith('display', 'none');
  });
});
