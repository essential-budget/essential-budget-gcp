/**
 * renderSankeyChart over a REAL jsdom SVG element: income and expense flow
 * events produce a graph with account/category nodes and links, and an empty
 * period renders nothing (null).
 */

import { describe, it, expect, beforeAll } from 'vitest';

// jsdom does not implement SVG text measurement; stub it so the renderer's
// label-fitting math runs (any constant width works for these assertions).
beforeAll(() => {
  (
    SVGElement.prototype as unknown as {
      getComputedTextLength?: () => number;
    }
  ).getComputedTextLength = () => 50;
});
import { renderSankeyChart } from './D3SankeyRenderer';
import type { ChartDataPoint } from '../cashFlowTypes';
import type {
  Category,
  FlowEvent,
} from '@my-eb-app/shared/types/budget-tracker';

const categories = [
  { id: 'cat-i', nm: 'Salary', typ: 'I' },
  { id: 'cat-e', nm: 'Bills', typ: 'E' },
] as unknown as Category[];

function event(catId: 'cat-i' | 'cat-e', amt: number): FlowEvent {
  const payOn = new Date('2026-07-05T12:00:00Z');
  return {
    header: false,
    id: `e-${catId}-${amt}`,
    index: 0,
    schId: 'sch-1',
    pos: 1,
    nm: catId === 'cat-i' ? 'Paycheck' : 'Electric',
    displayName: catId === 'cat-i' ? 'Paycheck' : 'Electric',
    sort: 0,
    amt,
    effAmt: amt,
    remAmt: amt,
    actAmt: amt,
    txTotal: 0,
    sts: 'S',
    dueOn: payOn,
    payOn,
    adj: 0,
    totals: [],
    schedule: {},
    item: {
      id: `flow-${catId}`,
      nm: catId === 'cat-i' ? 'Paycheck' : 'Electric',
      act: 'acc-1',
      cat: catId,
      category: categories.find((c) => c.id === catId),
      account: { id: 'acc-1', nm: 'Checking' },
    },
  } as unknown as FlowEvent;
}

const dataPoint: ChartDataPoint = {
  label: 'Jul',
  date: new Date('2026-07-01T12:00:00Z'),
  income: 2500,
  expense: 500,
  net: 2000,
  incomeEvents: [event('cat-i', 250000)],
  expenseEvents: [event('cat-e', -50000)],
};

function svg(): SVGSVGElement {
  const el = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  document.body.appendChild(el);
  return el;
}

describe('renderSankeyChart', () => {
  it('builds a graph with nodes and links from real flow events', () => {
    const result = renderSankeyChart({
      svgElement: svg(),
      chartData: [dataPoint],
      categories,
      currency: 'USD',
      width: 800,
      height: 600,
      fontSize: 12,
    });

    expect(result).not.toBeNull();
    expect(result!.graph.nodes.length).toBeGreaterThan(0);
    expect(result!.graph.links.length).toBeGreaterThan(0);
    const names = result!.graph.nodes.map((n) => (n as { name?: string }).name);
    expect(names).toContain('Salary');
    expect(names).toContain('Bills');
  });

  it('returns null when the period has no flow events', () => {
    const empty: ChartDataPoint = {
      ...dataPoint,
      income: 0,
      expense: 0,
      net: 0,
      incomeEvents: [],
      expenseEvents: [],
    };
    expect(
      renderSankeyChart({
        svgElement: svg(),
        chartData: [empty],
        categories,
        currency: 'USD',
        width: 800,
        height: 600,
        fontSize: 12,
      }),
    ).toBeNull();
  });
});
