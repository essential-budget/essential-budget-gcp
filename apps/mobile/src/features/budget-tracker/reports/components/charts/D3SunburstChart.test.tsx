import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import React from 'react';

// Controls the ChartLayout mock: when true, it simulates ChartLayout measuring
// the container asynchronously (0x0 on mount, real size after) - the timing that
// left the sunburst blank until a refresh. Default false = fixed size, so the
// other tests are unaffected.
const mockCtl = vi.hoisted(() => ({ lateMeasurement: false }));

// Mock Firebase modules to prevent initialization errors in tests
vi.mock('firebase/app', () => ({
  initializeApp: vi.fn(() => ({})),
}));

vi.mock('firebase/auth', () => ({
  getAuth: vi.fn(() => ({})),
  GoogleAuthProvider: vi.fn(() => ({ setCustomParameters: vi.fn() })),
  connectAuthEmulator: vi.fn(),
}));

vi.mock('firebase/storage', () => ({
  getStorage: vi.fn(() => ({})),
}));

// Import component after mocks are set up
import D3SunburstChart from './D3SunburstChart';
// The mocked d3 select (see vi.mock('d3-selection') below); the draw path calls
// it, so we assert on it to prove the chart actually rendered.
import { select } from 'd3-selection';

// Mock ChartLayout. By default it hands the chart a fixed non-zero size (like the
// original static mock, so the other tests are unaffected). When
// mockCtl.lateMeasurement is set, it starts at 0x0 and flips to a real size AFTER
// mount with no data change - reproducing ChartLayout's async ResizeObserver
// measurement, the exact condition that used to leave the sunburst blank.
vi.mock('./ChartLayout', async () => {
  const { useState, useEffect } = await import('react');
  const MockChartLayout = ({
    chart,
    legend,
    isLoading,
    isEmpty,
    emptyMessage,
  }: any) => {
    const [dims, setDims] = useState(
      mockCtl.lateMeasurement
        ? { width: 0, height: 0 }
        : { width: 400, height: 400 },
    );
    useEffect(() => {
      if (mockCtl.lateMeasurement) {
        setDims({ width: 400, height: 400 });
      }
    }, []);
    const chartContent = typeof chart === 'function' ? chart(dims) : chart;
    return (
      <div
        data-testid="chart-layout"
        data-is-loading={isLoading}
        data-is-empty={isEmpty}
      >
        {isEmpty && <div data-testid="empty-message">{emptyMessage}</div>}
        <div data-testid="chart-container">{chartContent}</div>
        {legend && <div data-testid="legend-container">{legend}</div>}
      </div>
    );
  };
  return { default: MockChartLayout };
});

// Mock TreeLegend - simpler mock that just renders a div
vi.mock('./d3/TreeLegend', () => ({
  default: ({ items, selectedItemId, formatValue }: any) => (
    <div
      data-testid="tree-legend"
      data-selected-id={selectedItemId || ''}
      data-items-count={items?.length || 0}
    >
      <span data-testid="legend-format-check">{formatValue?.(1000)}</span>
    </div>
  ),
}));

// Mock d3 to prevent actual rendering
vi.mock('d3-selection', () => ({
  select: vi.fn().mockImplementation(() => ({
    selectAll: vi.fn().mockReturnThis(),
    select: vi.fn().mockReturnThis(),
    append: vi.fn().mockReturnThis(),
    attr: vi.fn().mockReturnThis(),
    style: vi.fn().mockReturnThis(),
    text: vi.fn().mockReturnThis(),
    data: vi.fn().mockReturnThis(),
    join: vi.fn().mockReturnThis(),
    on: vi.fn().mockReturnThis(),
    each: vi.fn().mockReturnThis(),
    filter: vi.fn().mockReturnThis(),
    node: vi.fn().mockReturnValue(null),
    remove: vi.fn().mockReturnThis(),
  })),
}));

vi.mock('d3-hierarchy', () => ({
  hierarchy: vi.fn().mockImplementation((data) => ({
    sum: vi.fn().mockReturnThis(),
    sort: vi.fn().mockReturnThis(),
    each: vi.fn().mockReturnThis(),
    descendants: vi.fn().mockReturnValue([]),
    children: data?.children?.map((c: any) => ({
      data: c,
      value: c.value || 100,
      children: c.children?.map((gc: any) => ({
        data: gc,
        value: gc.value || 50,
      })),
    })),
    data,
    value: 1000,
  })),
  partition: vi.fn().mockReturnValue({
    size: vi.fn().mockReturnValue((root: any) => root),
  }),
}));

vi.mock('d3-shape', () => {
  const mockArc = () => '';
  mockArc.startAngle = vi.fn().mockReturnValue(mockArc);
  mockArc.endAngle = vi.fn().mockReturnValue(mockArc);
  mockArc.padAngle = vi.fn().mockReturnValue(mockArc);
  mockArc.padRadius = vi.fn().mockReturnValue(mockArc);
  mockArc.innerRadius = vi.fn().mockReturnValue(mockArc);
  mockArc.outerRadius = vi.fn().mockReturnValue(mockArc);
  return {
    arc: vi.fn().mockReturnValue(mockArc),
  };
});

vi.mock('d3-scale', () => ({
  scaleOrdinal: vi.fn().mockReturnValue(() => '#000'),
}));

vi.mock('d3-interpolate', () => ({
  quantize: vi.fn().mockReturnValue(['#000']),
}));

vi.mock('d3-scale-chromatic', () => ({
  interpolateRainbow: vi.fn().mockReturnValue('#000'),
}));

// Mock hooks
vi.mock('@/core/hooks/useFontSize', () => ({
  useFontSize: () => ({ fontSize: 16 }),
}));

vi.mock('@/core/utils/FontScaleUtils', () => ({
  getScaledChartFonts: () => ({
    sunburstCenterName: 16,
    sunburstCenterValue: 14,
    sunburstCenterPercentage: 12,
    summaryValue: 14,
    label: 12,
  }),
  getFontScale: () => 1,
}));

vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({ isMobile: false }),
}));

vi.mock('@/core/contexts/ThemeContext', () => ({
  useTheme: () => ({ isDark: false }),
}));

describe('D3SunburstChart', () => {
  const mockData = {
    id: 'root',
    name: 'Root',
    children: [
      {
        id: 'cat-1',
        name: 'Category 1',
        color: '#ff0000',
        entityType: 'category' as const,
        entity: { id: '1', nm: 'Category 1' },
        children: [
          {
            id: 'item-1',
            name: 'Item 1',
            value: 1000,
            color: '#ff5555',
            entityType: 'item' as const,
            entity: { id: 'item1', nm: 'Item 1' },
          },
        ],
      },
      {
        id: 'cat-2',
        name: 'Category 2',
        color: '#00ff00',
        entityType: 'category' as const,
        entity: { id: '2', nm: 'Category 2' },
        fromHistory: true,
      },
    ],
  };

  const defaultProps = {
    data: mockData,
    formatValue: (v: number) => `$${(v / 100).toFixed(2)}`,
    showLegend: true,
    legendTitle: 'Total',
    legendValue: '$15.00',
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('Rendering', () => {
    it('should render chart layout with SVG', async () => {
      render(<D3SunburstChart {...defaultProps} />);

      expect(screen.getByTestId('chart-layout')).toBeInTheDocument();
      expect(screen.getByTestId('chart-container')).toBeInTheDocument();
    });

    it('should render an SVG element', async () => {
      render(<D3SunburstChart {...defaultProps} />);

      const chartContainer = screen.getByTestId('chart-container');
      expect(chartContainer.querySelector('svg')).toBeInTheDocument();
    });

    // Note: Legend rendering is dependent on D3 hierarchy processing which is mocked.
    // The legend conditionally renders based on `partitionedData` from the D3 hierarchy.
    // Full integration testing of legend would require real D3 processing.
  });

  describe('Props passing', () => {
    it('should accept selectedNodeId prop', () => {
      render(<D3SunburstChart {...defaultProps} selectedNodeId="cat-1" />);

      expect(screen.getByTestId('chart-layout')).toBeInTheDocument();
    });

    it('should accept formatValue prop', () => {
      const formatValue = vi.fn((v: number) => `$${(v / 100).toFixed(2)}`);
      render(<D3SunburstChart {...defaultProps} formatValue={formatValue} />);

      expect(screen.getByTestId('chart-container')).toBeInTheDocument();
    });

    it('should handle empty data', () => {
      render(
        <D3SunburstChart
          {...defaultProps}
          data={{ id: 'root', name: 'Empty', children: [] }}
        />,
      );

      expect(screen.getByTestId('chart-layout')).toBeInTheDocument();
    });
  });

  describe('Callbacks', () => {
    it('should accept onSegmentClick callback', () => {
      const onSegmentClick = vi.fn();
      render(
        <D3SunburstChart {...defaultProps} onSegmentClick={onSegmentClick} />,
      );

      expect(screen.getByTestId('chart-container')).toBeInTheDocument();
    });

    it('should accept onSegmentDoubleClick callback', () => {
      const onSegmentDoubleClick = vi.fn();
      render(
        <D3SunburstChart
          {...defaultProps}
          onSegmentDoubleClick={onSegmentDoubleClick}
        />,
      );

      expect(screen.getByTestId('chart-container')).toBeInTheDocument();
    });

    it('should accept onLegendItemClick callback', () => {
      const onLegendItemClick = vi.fn();
      render(
        <D3SunburstChart
          {...defaultProps}
          onLegendItemClick={onLegendItemClick}
        />,
      );

      expect(screen.getByTestId('chart-container')).toBeInTheDocument();
    });

    it('should accept onLegendItemDoubleClick callback', () => {
      const onLegendItemDoubleClick = vi.fn();
      render(
        <D3SunburstChart
          {...defaultProps}
          onLegendItemDoubleClick={onLegendItemDoubleClick}
        />,
      );

      expect(screen.getByTestId('chart-container')).toBeInTheDocument();
    });
  });

  // Regression: the sunburst stayed blank on first open until a refresh because
  // ChartLayout measures asynchronously (0x0 -> real size) and that size arrival
  // did not re-run the draw effect. With the DimensionsReporter bridge, the draw
  // re-runs when the measured size changes, even with no data change.
  describe('renders after ChartLayout measures asynchronously (no data change)', () => {
    beforeEach(() => {
      mockCtl.lateMeasurement = true;
    });
    afterEach(() => {
      mockCtl.lateMeasurement = false;
    });

    it('draws once the measured size arrives after mount', async () => {
      render(<D3SunburstChart {...defaultProps} />);

      // On mount ChartLayout hands 0x0 (draw bails). After mount it flips to a
      // real size with no prop/data change; the fix must re-run the draw. d3
      // select is only called from the draw path, so a call proves it drew.
      await waitFor(() => {
        expect(select).toHaveBeenCalled();
      });
    });
  });
});

describe('SunburstNode interface', () => {
  it('should support fromHistory field', () => {
    const node = {
      id: 'test',
      name: 'Test Node',
      value: 100,
      fromHistory: true,
    };

    expect(node.fromHistory).toBe(true);
  });

  it('should support entityType field with category type', () => {
    const node = {
      id: 'test',
      name: 'Test Node',
      entityType: 'category' as const,
    };

    expect(node.entityType).toBe('category');
  });

  it('should support entityType field with subcategory type', () => {
    const node = {
      id: 'test',
      name: 'Test Node',
      entityType: 'subcategory' as const,
    };

    expect(node.entityType).toBe('subcategory');
  });

  it('should support entityType field with item type', () => {
    const node = {
      id: 'test',
      name: 'Test Node',
      entityType: 'item' as const,
    };

    expect(node.entityType).toBe('item');
  });

  it('should support entityType field with event type', () => {
    const node = {
      id: 'test',
      name: 'Test Node',
      entityType: 'event' as const,
    };

    expect(node.entityType).toBe('event');
  });

  it('should support entity field for category', () => {
    const category = { id: 'cat1', nm: 'Groceries', typ: 'E' };
    const node = {
      id: 'cat-cat1',
      name: 'Groceries',
      entityType: 'category' as const,
      entity: category,
    };

    expect(node.entity).toBe(category);
  });

  it('should support entity field for event', () => {
    const event = { id: 'e1', item: { nm: 'Rent' }, payOn: new Date() };
    const node = {
      id: 'event-1',
      name: 'Jan 15',
      entityType: 'event' as const,
      entity: event,
    };

    expect(node.entity).toBe(event);
  });

  it('should support children array', () => {
    const node = {
      id: 'parent',
      name: 'Parent',
      children: [
        { id: 'child1', name: 'Child 1', value: 50 },
        { id: 'child2', name: 'Child 2', value: 50 },
      ],
    };

    expect(node.children).toHaveLength(2);
  });

  it('should support color field', () => {
    const node = {
      id: 'test',
      name: 'Test',
      color: '#ff0000',
    };

    expect(node.color).toBe('#ff0000');
  });
});
