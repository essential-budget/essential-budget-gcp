# Budget Tracker Reports - Chart Development Guide

This guide provides instructions for building charts in the Budget Tracker Reports feature.

---

## 🎨 Chart Architecture

All charts follow a consistent architecture using shared components and utilities.

### Core Components

1. **ChartLayout** - Handles responsive layout, resizing, loading states
2. **TreeLegend** - Collapsible tree-based legend with hover interactions
3. **D3Tooltip** - Smart tooltip with automatic positioning
4. **d3ChartUtils** - Shared D3 utilities (scales, formatting, dimensions)

---

## 📏 Using ChartLayout

**ChartLayout handles all responsive resizing automatically.** Use it for every chart.

```typescript
import ChartLayout from './ChartLayout';

const MyChart: React.FC<MyChartProps> = ({ data, currency }) => {
  const { isMobile } = useApp();
  const { fontSize } = useFontSize();
  const scaledFontSizes = useMemo(() => getScaledChartFonts(), [fontSize]);

  return (
    <ChartLayout
      title="My Chart Title"           // Optional - page may have title
      subtitle={dateRangeText}          // Optional - date range text
      modeSelector={modeSelectorUI}     // Optional - mode toggle buttons
      chart={(dimensions) => (
        // Your SVG chart here - dimensions provided automatically
        <svg width={dimensions.width} height={dimensions.height}>
          {/* Chart content */}
        </svg>
      )}
      legend={
        <TreeLegend
          items={legendItems}
          formatValue={(val) => formatCurrency(val, currency)}
          onItemHover={setHoveredLegendItem}
          isMobile={isMobile}
          fontSize={scaledFontSizes.label}
        />
      }
      isLoading={isLoading}
      isEmpty={!hasData}
      emptyMessage="No data available for this period"
    />
  );
};
```

**Key Features:**

- **Automatic resizing** - ResizeObserver tracks container size changes
- **Responsive layout** - Mobile: vertical stack, Desktop: chart + sidebar
- **Loading/empty states** - Built-in spinner UI for loading, custom message for empty
- **Consistent spacing** - Standardized margins, padding, and gaps
- **Fade-in animation** - Charts fade in after dimensions are measured to prevent layout flash
- **Overflow protection** - Chart container has `overflow: hidden` to prevent content from causing page scroll

**Important:** Don't manage your own ResizeObserver or container dimensions. ChartLayout provides `dimensions` to your chart render function.

> **API Change (January 2026):** The `chart` prop signature changed from `(containerRef, dimensions) => ReactNode` to `(dimensions) => ReactNode`. The `containerRef` is no longer passed to charts - ChartLayout manages it internally.

---

## 🎯 Using TreeLegend

TreeLegend displays hierarchical data with expand/collapse and hover interactions.

```typescript
import TreeLegend, { TreeLegendItem } from './d3/TreeLegend';

// Build legend items
const legendItems = useMemo<TreeLegendItem[]>(() => {
  const items: TreeLegendItem[] = [];

  // Top-level item with children
  items.push({
    id: 'income',
    name: 'Total Income',
    value: totalIncome,
    color: '#10b981', // green
    children: [
      {
        id: 'salary',
        name: 'Salary',
        value: salaryAmount,
        color: '#10b981',
      },
      {
        id: 'freelance',
        name: 'Freelance',
        value: freelanceAmount,
        color: '#34d399',
      },
    ],
  });

  return items;
}, [data, currency]);

// Render legend
<TreeLegend
  items={legendItems}
  formatValue={(val) => formatCurrency(val, currency)}
  onItemHover={setHoveredLegendItem}
  isMobile={isMobile}
  fontSize={scaledFontSizes.label}
/>
```

**Features:**

- **Hierarchical structure** - Top-level items can have children
- **Auto-expand on desktop** - Level 0 expands by default on desktop, collapses on mobile
- **Hover highlighting** - Calls `onItemHover` when user hovers over items
- **Position badge support** - Automatically detects and extracts `"Name (1)"` format
- **Color coding** - Each item displays a colored square
- **Resolved/history stripe pattern** - Items with `metadata.fromHistory: true` show diagonal stripes over the color square
- **Responsive font sizes** - Uses scaled font sizes from `getScaledChartFonts()`

**Resolved Events Pattern:** For resolved/history items, use the normal category color and set `metadata.fromHistory: true`. TreeLegend automatically adds diagonal stripes (-45deg direction to match SVG chart patterns):

```typescript
// Legend item for resolved event - use normal color, let TreeLegend add stripes
{
  id: `event-${event.id}`,
  name: formatEventDate(event.payOn),
  value: event.amt,
  color: categoryColor,  // Normal color, NOT chartColors.disabled
  metadata: {
    fromHistory: event.fromHistory,  // TreeLegend adds stripes when true
  },
}
```

**Pattern:** Use legend hover to highlight corresponding chart elements (see Account Balance chart for example).

---

## 💬 Using D3Tooltip

D3Tooltip positions itself beside the pointer and stays inside the chart
container. The whole placement policy is `placeTooltip` in
`d3/tooltipPlacement.ts`, a pure function with its own tests: right of the
pointer, else left, else above it (centred), else below, else clamped. The
above/below steps are the narrow-container case; without them a phone pinned
the tooltip to the left edge on top of the bar it described. The rendered div
carries `data-side` with the placement it took.

```typescript
import D3Tooltip, { TooltipPosition } from './d3/D3Tooltip';

const [tooltipData, setTooltipData] = useState<{
  visible: boolean;
  position: TooltipPosition;
  data: ChartDataPoint | null;
}>({ visible: false, position: { x: 0, y: 0 }, data: null });

// In your D3 chart rendering:
bar
  .on('mouseenter', function (event: any, d: any) {
    const container = containerRef.current?.getBoundingClientRect();
    if (!container) return;

    const svgPoint = svgElement.createSVGPoint();
    svgPoint.x = event.clientX;
    svgPoint.y = event.clientY;
    const point = svgPoint.matrixTransform(svgElement.getScreenCTM()?.inverse());

    setTooltipData({
      visible: true,
      position: { x: point.x, y: point.y },
      data: d,
    });
  })
  .on('mouseleave', () => {
    setTooltipData({ visible: false, position: { x: 0, y: 0 }, data: null });
  });

// Render tooltip outside SVG
<D3Tooltip
  visible={tooltipData.visible}
  position={tooltipData.position}
  containerWidth={dimensions.width}
  containerHeight={dimensions.height}
>
  {tooltipData.data && (
    <div>
      <div style={{ fontWeight: 'bold' }}>
        {tooltipData.data.label}
      </div>
      <div>
        Amount: {NumberUtils.getFormatter(currency).format(tooltipData.data.amount)}
      </div>
    </div>
  )}
</D3Tooltip>
```

**Smart Positioning:**

- **Tries right side first** - Positions to right of cursor
- **Falls back to left** - If right side overflows container
- **Vertical priority** - Checks space above/below, chooses best fit
- **Bounds checking** - Ensures tooltip never goes off-screen
- **Opacity animation** - Hides until measured to prevent flash of incorrectly positioned tooltip

---

## 🔍 Using useChartZoom (Sankey Chart)

The `useChartZoom` hook provides zoom functionality for charts. Currently used by the Sankey (Cash Flow Diagram) chart.

### Zoom Gestures

| Platform      | Gesture                                    | Action      |
| ------------- | ------------------------------------------ | ----------- |
| Desktop       | **Ctrl + scroll** (or Cmd + scroll on Mac) | Zoom in/out |
| Mobile/Tablet | **Pinch with 2 fingers**                   | Zoom in/out |

**Preserved interactions** (not affected by zoom):

- Normal scrolling (without Ctrl)
- Single click (select node)
- Double-click (open edit modal)
- Single-touch gestures

### Basic Usage

```typescript
import { useChartZoom } from '../../hooks/useChartZoom';

const MyChart = () => {
  const {
    zoomLevel,        // Current zoom (1.0 = 100%)
    resetZoom,        // Reset to 100%
    zoomIn,           // Increase by step
    zoomOut,          // Decrease by step
    canZoomIn,        // At max?
    canZoomOut,       // At min?
    isDefaultZoom,    // At 100%?
    containerRef,     // Attach to zoomable element
  } = useChartZoom({
    minScale: 0.5,    // 50% minimum
    maxScale: 3.0,    // 300% maximum
    zoomStep: 0.25,   // 25% per button click
  });

  // Attach zoom behavior to container
  useEffect(() => {
    if (isZoomEnabled) {
      containerRef(scrollContainerNode);
    } else {
      containerRef(null);
    }
  }, [isZoomEnabled, scrollContainerNode, containerRef]);

  // Apply zoom via CSS transform (scales everything including click targets)
  return (
    <div ref={scrollContainerRef}>
      <svg
        style={{
          transform: zoomLevel !== 1 ? `scale(${zoomLevel})` : undefined,
          transformOrigin: 'top left',
        }}
      >
        {/* Chart content */}
      </svg>
      {/* Spacer for scroll container to know zoomed size */}
      {zoomLevel > 1 && (
        <div style={{ width: svgWidth * zoomLevel, height: svgHeight * zoomLevel }} />
      )}
    </div>
  );
};
```

### Implementation Notes

1. **CSS Transform Scaling**: Zoom uses `transform: scale()` rather than re-rendering at different sizes. This ensures:
   - Click targets scale proportionally (easier to click at high zoom)
   - Text remains crisp (no re-rendering artifacts)
   - Consistent visual appearance

2. **Scroll Container**: A spacer div is needed to make the scroll container aware of the zoomed size, enabling pan/scroll when zoomed in.

3. **Mode-Specific**: In D3CashFlowChart, zoom only attaches in Sankey mode (not bar chart mode).

4. **Settings Integration**: Zoom controls (+/−/Reset buttons) are in the Cash Flow Diagram settings modal under "General".

### Reusability

The hook handles gesture detection (Ctrl+wheel, pinch). Each chart implements its own zoom application:

| Chart Type    | Zoom Application                            |
| ------------- | ------------------------------------------- |
| Sankey        | CSS transform on SVG                        |
| Future charts | May use domain scaling, layout params, etc. |

---

## 💰 Currency Conversion (CRITICAL)

**Different charts store currency values in different formats. You MUST use the correct formatting function.**

### Rule: Major Units vs Minor Units

1. **Minor Units (cents)** - Raw database values from `itemEvent.amt` and `account.bal`
   - Use `NumberUtils.formatCurrency(minorUnits, currency)` - converts to major units internally
   - **Example:** Account Balance chart (account.bal is in cents)

2. **Major Units (dollars)** - Already converted by `NumberUtils.currencyToMajorUnits()`
   - Use `NumberUtils.getFormatter(currency).format(majorUnits)` - no conversion needed
   - **Example:** Cash Flow chart (converted in `periodUtils.ts` line 81-94)

### How to Determine Which to Use

**Check where your chart data comes from:**

```typescript
// If data comes from periodUtils functions (getEventsForPeriod, aggregatePeriodData, getUpcomingBills):
// → Data is in MAJOR units → Use NumberUtils.getFormatter(currency).format()

// Example from periodUtils.ts line 81-94:
const amountInMajorUnits = NumberUtils.currencyToMajorUnits(
  Math.abs(event.amt),
  currency,
);
dayData.income += amountInMajorUnits; // ← Major units!

// If data comes directly from itemEvent.amt or account.bal:
// → Data is in MINOR units → Use NumberUtils.formatCurrency()

// Example from Account Balance chart:
const balance = account.bal; // ← Minor units (cents)!
```

### Currency Formatting Functions

```typescript
import { NumberUtils } from '@my-eb-app/shared';

// For minor units (cents) - converts to major units and formats:
NumberUtils.formatCurrency(minorUnits, currency)

// For major units (dollars) - formats directly:
NumberUtils.getFormatter(currency).format(majorUnits)

// Y-axis with compact notation for large values:
yAxis.tickFormat((d) => {
  const value = d as number;
  if (Math.abs(value) >= 1000) {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency,
      notation: 'compact',
      maximumFractionDigits: 1,
    }).format(value); // value already in major units for periodUtils data
  }
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(value);
});

// Bar labels above bars - compact for large values, full decimals for smaller:
// This ensures "$30.14" displays correctly (not "$30.1") while keeping "$1.5K" for large values
.text((d) => {
  if (d.amount <= 0) return '';
  if (Math.abs(d.amount) >= 1000) {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency,
      notation: 'compact',
      maximumFractionDigits: 1,
    }).format(d.amount);
  }
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(d.amount);
});

// Tooltips - MAJOR units (already converted by periodUtils):
{NumberUtils.getFormatter(currency).format(tooltipData.data.income)}

// Tooltips - MINOR units (raw from database):
{NumberUtils.formatCurrency(tooltipData.data.balance, currency)}

// Legend - MINOR units:
formatValue={(value) => NumberUtils.formatCurrency(value, currency)}
```

### Testing Currency Display

**Before committing, verify currency values are correct:**

1. Check a known transaction amount (e.g., $10.00 expense)
2. Hover over the chart element
3. Tooltip should show **exactly** $10.00
4. If it shows $0.10 → You used `formatCurrency()` on major units (wrong!)
5. If it shows $1,000.00 → You used `getFormatter().format()` on minor units (wrong!)

**This bug cost us a full debugging session. Don't repeat it.**

---

## 🎨 D3 Chart Utilities

Import shared utilities instead of rewriting them.

```typescript
import {
  calculateDimensions, // Calculate chart dimensions with margins
  createLinearScale, // Create Y-axis scale
  createBandScale, // Create X-axis scale for bars
  getResponsiveFontSizes, // Get font sizes based on screen width
  truncateText, // Truncate text to fit width
  wrapText, // Wrap text into multiple lines
  // Bar height normalization utilities
  sqrtScale, // Apply sqrt to positive values
  sqrtScaleSigned, // Apply sqrt preserving sign (for net values)
  calculateOutlierCap, // Calculate 4× median cap for outliers
  calculateCappedSqrtWeights, // Calculate segment weights within a bar
} from './d3/d3ChartUtils';

import { NumberUtils } from '@my-eb-app/shared';

// Calculate dimensions
const dims = calculateDimensions(dimensions.width, dimensions.height, {
  top: 20,
  right: 20,
  bottom: 50,
  left: 60,
});

// Create scales
const xScale = scaleTime()
  .domain([startDate, endDate])
  .range([0, dims.innerWidth]);

const yScale = createLinearScale([0, maxValue], [dims.innerHeight, 0]);

// Format currency on Y-axis
// For data in minor units from database:
const yAxis = axisLeft(yScale).tickFormat((d) => {
  const minorUnits = d as number;
  const decimals = NumberUtils.getDecimalPlaces(currency);
  const majorUnits = minorUnits / Math.pow(10, decimals);

  if (Math.abs(majorUnits) >= 1000) {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency,
      notation: 'compact',
      maximumFractionDigits: 1,
    }).format(majorUnits);
  }
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(majorUnits);
});

// For data already in major units (from periodUtils):
const yAxis = axisLeft(yScale).tickFormat((d) => {
  const value = d as number;
  if (Math.abs(value) >= 1000) {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency,
      notation: 'compact',
      maximumFractionDigits: 1,
    }).format(value);
  }
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(value);
});
```

**Never duplicate these functions.** If you need a new utility, add it to `d3ChartUtils.ts`.

---

## 📊 Bar Height Normalization

Charts with financial bar data (Cash Flow, Unresolved expenses) support bar height normalization to prevent large outliers from dominating the visualization.

### When to Use

Enable normalization when:

- Charts display financial amounts with potential outliers (e.g., $3000 rent among $50 expenses)
- Small values need to remain visible and tappable on mobile
- The relative magnitude matters more than exact visual proportions

### Implementation

```typescript
import {
  sqrtScale,
  sqrtScaleSigned,
  calculateOutlierCap,
} from './d3/d3ChartUtils';

// 1. Calculate the cap from all amounts in the chart
const allAmounts = chartData.flatMap((d) => [
  ...d.incomeAmounts,
  ...d.expenseAmounts,
]);
const scaledCap = normalizeBarHeights
  ? calculateOutlierCap(allAmounts)
  : Infinity;

// 2. Apply sqrt scaling + capping to bar heights
const scaledHeight = Math.min(sqrtScale(amount), scaledCap);

// 3. For trend line net values, use SEPARATE cap based on period nets
// This is critical for yearly periods where individual transactions are small
// but period totals are much larger
const netCap = normalizeBarHeights
  ? calculateOutlierCap(periodData.map((p) => Math.abs(p.net)))
  : Infinity;

const scaledNet = sqrtScaleSigned(netValue);
const cappedNet =
  scaledNet >= 0
    ? Math.min(scaledNet, netCap) // Note: uses netCap, not scaledCap
    : Math.max(scaledNet, -netCap);

// 4. Mark bars that were capped (for visual indicator)
const isCapped = sqrtScale(amount) > scaledCap;
```

### Visual Indicators

Capped bars display **jagged/torn edges** at the top using SVG clip-path:

```typescript
// Helper function to create jagged clip-path
const createJaggedClipPath = (
  width: number,
  height: number,
  teethHeight: number,
  teethCount: number,
): string => {
  const teethWidth = width / teethCount;
  let path = `M 0 ${height}`; // Start at bottom-left
  path += ` L 0 ${teethHeight}`; // Up to teeth base
  for (let i = 0; i < teethCount; i++) {
    const x1 = i * teethWidth + teethWidth / 2;
    const x2 = (i + 1) * teethWidth;
    path += ` L ${x1} 0 L ${x2} ${teethHeight}`; // Peak, then valley
  }
  path += ` L ${width} ${height}`; // Down to bottom-right
  path += ' Z';
  return path;
};

// Apply to bars
bars
  .attr('rx', (d) => (d.isCapped ? 0 : 4)) // Remove rounded corners for capped bars
  .attr('ry', (d) => (d.isCapped ? 0 : 4))
  .attr('clip-path', (d) => (d.isCapped ? `url(#${clipId})` : null));
```

**Implementation notes:**

- Clip-paths must be created inside the chart group (`gDefs = g.append('defs')`) so coordinates are relative to the group
- Rounded corners (`rx`, `ry`) must be removed for capped bars to avoid gaps with jagged edge
- For stacked bars (Cash Flow), segments are sorted ascending by amount so the largest segment ends up at the top (in the jagged area)

### Y-Axis Behavior

When normalization is enabled, the Y-axis is hidden because dollar labels become meaningless (bar heights are sqrt-scaled). Bar labels above each bar show the actual amounts.

```typescript
if (normalizeBarHeights) {
  setYAxisWidth(16); // Minimal width, no labels
} else {
  renderYAxis(); // Show dollar labels
}
```

### Settings Persistence

```typescript
// Load setting from storage
const saved = await StorageUtils.getCashFlowBarSettings();
setNormalizeBarHeights(saved?.normalizeBarHeights ?? true); // Default ON

// Save setting when changed
await StorageUtils.saveCashFlowBarSettings({ normalizeBarHeights });
```

### Aggregated Period Display (Yearly/Quarterly)

For yearly and quarterly periods, showing individual event segments is impractical: there are too many transactions. These periods show **one solid block per bar**. A bar segment is a discriminated union (`StackSegment` in `cashFlowTypes.ts`, the one definition):

- `kind: 'event'` (`EventStackSegment`): one event's slice, built by `buildEventStack` for both bars. Carries `eventId`, `event`, `fromHistory`, `isDeleted`.
- `kind: 'aggregate'` (`AggregateStackSegment`): the whole period's block, built by `buildAggregateStack(barType, periodIndex, total, scaledTotal, eventCount)`. Carries the bar's `amount` (the unchanged period total), `barType` and `eventCount`, and **no event**.

```typescript
const displayIncomeStack: StackSegment[] = isAggregatedPeriod
  ? buildAggregateStack(
      'income',
      periodIndex,
      dataPoint.income,
      dataPoint.scaledIncomeTotal,
      dataPoint.incomeEvents.length,
    )
  : dataPoint.incomeStack; // Individual events
```

Every interaction branches on `kind`, never on the period (R014, D-125: an aggregate used to carry its first event, so hover named that one event as "100.0%" of the bar and a tap selected it):

- **Hover / tap:** `CashFlowSegmentInfoBar` shows "{Income or Expenses}, {period label}", the total and "N events" for an aggregate; an event segment keeps its name, status, date, amount and share.
- **Single click:** an aggregate clears the selection (`onSelectionChange(null)`); an event segment selects that event.
- **Double click:** an aggregate opens `AggregatedPeriodInfoModal`, which explains why individual events aren't shown and suggests switching to weekly, pay period, or monthly views; an event segment opens its editor (or `HistoryViewModal` for a resolved one).
- `segmentEventId(segment)` is `null` for an aggregate, so the block never gets a `data-event-id` and never drives the event highlight.

See **[Chart Bar Height Normalization](/docs/core-platform/features/charts/chart-normalization.md)** for full documentation.

---

## 📊 Standard Chart Pattern

Every chart follows this pattern:

```typescript
import React, { useMemo, useState, useEffect, useRef } from 'react';
import { select } from 'd3-selection';
import { scaleTime, scaleBand } from 'd3-scale';
import { axisBottom, axisLeft } from 'd3-axis';
import 'd3-transition'; // Required for animations
import { useApp } from '@/core/features/app/contexts/AppContext';
import { useFontSize } from '@/core/hooks/useFontSize';
import { getScaledChartFonts } from '@/core/utils/FontScaleUtils';
import D3Tooltip, { TooltipPosition } from './d3/D3Tooltip';
import TreeLegend, { TreeLegendItem } from './d3/TreeLegend';
import { calculateDimensions, formatCurrency } from './d3/d3ChartUtils';
import ChartLayout from './ChartLayout';

interface MyChartProps {
  data: MyDataType[];
  currency: string;
  // ... other props
}

const MyChart: React.FC<MyChartProps> = ({ data, currency }) => {
  // 1. Hooks
  const { isMobile } = useApp();
  const { fontSize } = useFontSize();
  const scaledFontSizes = useMemo(() => getScaledChartFonts(), [fontSize]);
  const svgRef = useRef<SVGSVGElement>(null);

  // 2. State
  const [tooltipData, setTooltipData] = useState<{
    visible: boolean;
    position: TooltipPosition;
    data: any | null;
  }>({ visible: false, position: { x: 0, y: 0 }, data: null });
  const [hoveredLegendItem, setHoveredLegendItem] = useState<TreeLegendItem | null>(null);

  // 3. Process data
  const chartData = useMemo(() => {
    // Transform raw data into chart-ready format
    return processedData;
  }, [data, currency]);

  // 4. Build legend
  const legendItems = useMemo<TreeLegendItem[]>(() => {
    return buildLegendItems(chartData);
  }, [chartData]);

  // 5. Render chart with D3
  useEffect(() => {
    if (!svgRef.current || !chartData.length) return;

    const svg = select(svgRef.current);
    svg.selectAll('*').remove(); // Clear previous render

    // D3 rendering logic here
  }, [chartData, fontSize, hoveredLegendItem]);

  // 6. Return ChartLayout
  return (
    <ChartLayout
      chart={(dimensions) => (
        <>
          <svg ref={svgRef} width={dimensions.width} height={dimensions.height}>
            {/* SVG content rendered by D3 */}
          </svg>
          <D3Tooltip
            visible={tooltipData.visible}
            position={tooltipData.position}
            containerWidth={dimensions.width}
            containerHeight={dimensions.height}
          >
            {/* Tooltip content */}
          </D3Tooltip>
        </>
      )}
      legend={
        <TreeLegend
          items={legendItems}
          formatValue={(val) => formatCurrency(val, currency)}
          onItemHover={setHoveredLegendItem}
          isMobile={isMobile}
          fontSize={scaledFontSizes.label}
        />
      }
      isLoading={false}
      isEmpty={!chartData.length}
    />
  );
};

export default MyChart;
```

---

## 🎭 Responsive Font Sizes

**Always use scaled font sizes from `getScaledChartFonts()`.**

```typescript
import { useFontSize } from '@/core/hooks/useFontSize';
import { getScaledChartFonts } from '@/core/utils/FontScaleUtils';

const { fontSize } = useFontSize(); // Triggers re-render when user changes font size
const scaledFontSizes = useMemo(() => getScaledChartFonts(), [fontSize]);

// Use in D3:
.style('font-size', `${scaledFontSizes.axis}px`)

// Use in React:
<div style={{ fontSize: `${scaledFontSizes.tooltip}px` }}>
  Tooltip content
</div>
```

**Available sizes:** `axis`, `label`, `tooltip`, `title`

**Why:** Users can adjust font size in settings. Charts must respond to changes.

---

## 🎯 Tooltip Best Practices

### Grouping Duplicate Items

When showing multiple events, **group duplicates and show counts**.

```typescript
// Group transactions by name and count occurrences
const nameCounts = new Map<string, number>();
transactions.forEach((transaction) => {
  const name = transaction.name || 'Unknown';
  nameCounts.set(name, (nameCounts.get(name) || 0) + 1);
});

// Sort by count (descending) then by name
const sortedNames = Array.from(nameCounts.entries()).sort(
  (a, b) => b[1] - a[1] || a[0].localeCompare(b[0])
);

// Limit to top N items
const MAX_ITEMS = 3;
const displayItems = sortedNames.slice(0, MAX_ITEMS);
const remainingCount = sortedNames.length - MAX_ITEMS;

// Render with counts
{displayItems.map(([name, count], idx) => (
  <div key={idx}>
    • {name} ({count})
  </div>
))}
{remainingCount > 0 && (
  <div>...and {remainingCount} more</div>
)}
```

**Why:** Prevents tooltips from becoming too tall and getting cut off.

### Tooltip Height Management

**Never show all items.** Always limit to a reasonable number (3-5 items).

**Bad:**

```typescript
{transactions.map(t => <div>{t.name}</div>)} // Could be 50+ items!
```

**Good:**

```typescript
const MAX_ITEMS = 3;
const displayItems = transactions.slice(0, MAX_ITEMS);
{displayItems.map(t => <div>{t.name}</div>)}
{transactions.length > MAX_ITEMS && (
  <div>...and {transactions.length - MAX_ITEMS} more</div>
)}
```

**Why:** D3Tooltip can position intelligently, but can't scroll. Keep tooltips short.

---

## 📐 Chart Dimensions & Margins

Use `calculateDimensions()` for consistent margin handling.

```typescript
const margins = {
  top: 20,
  right: 20,
  bottom: 60, // Larger for X-axis labels
  left: 80, // Larger for Y-axis currency labels
};

const dims = calculateDimensions(dimensions.width, dimensions.height, margins);

// Now use dims.innerWidth and dims.innerHeight for scales
const xScale = scaleTime()
  .domain([startDate, endDate])
  .range([0, dims.innerWidth]);

// Position the chart group with margins
const g = svg
  .append('g')
  .attr('transform', `translate(${dims.marginLeft},${dims.marginTop})`);
```

**Pattern:** Chart content renders within `innerWidth` × `innerHeight`, offset by margins.

---

## 🎨 Animation Best Practices

### Initial Animation (Once Only)

```typescript
const hasAnimatedRef = useRef(false);

useEffect(() => {
  if (!svgRef.current || !chartData.length) return;

  // ... D3 setup ...

  if (!hasAnimatedRef.current) {
    // Initial animation (bars grow from bottom)
    bars
      .attr('y', dims.innerHeight)
      .attr('height', 0)
      .transition()
      .duration(400)
      .delay((d, i) => i * 30)
      .attr('y', (d) => yScale(d.value))
      .attr('height', (d) => dims.innerHeight - yScale(d.value));

    hasAnimatedRef.current = true;
  } else {
    // Immediate updates on subsequent renders
    bars
      .attr('y', (d) => yScale(d.value))
      .attr('height', (d) => dims.innerHeight - yScale(d.value));
  }
}, [chartData]);
```

**Why:** Initial animation is delightful. Re-animating on every render is annoying.

### Hover Opacity Updates

**Don't re-render entire chart on hover.** Use a separate effect.

```typescript
// Main chart rendering
useEffect(() => {
  // Render chart once
}, [chartData, fontSize]);

// Separate effect for hover opacity
useEffect(() => {
  if (!svgRef.current) return;

  const svg = select(svgRef.current);
  const bars = svg.selectAll('.bar');

  if (hoveredLegendItem) {
    bars.style('opacity', (d: any) =>
      d.id === hoveredLegendItem.id ? 1 : 0.3,
    );
  } else {
    bars.style('opacity', 1);
  }
}, [hoveredBar, hoveredLegendItem]);
```

**Why:** Avoids expensive re-renders. Only updates opacity, not entire chart.

---

## 🔍 Common Patterns

### Loading Existing Data

When chart depends on fetched data:

```typescript
const { data: fetchedData, isLoading } = useChartDataWithHistory(
  budgetTrackerService,
  selectedPeriod,
  periodOffset
);

return (
  <ChartLayout
    isLoading={isLoading}
    isEmpty={!fetchedData || fetchedData.length === 0}
    // ... rest of props
  />
);
```

### History Data Integration (CRITICAL)

Charts display both scheduled events and resolved history items. The `useChartDataWithHistory` hook handles fetching and merging history into calculated events.

**Using the Hook:**

```typescript
import { useChartDataWithHistory } from '../hooks/useChartDataWithHistory';

const { events, historyItems, isLoadingHistory, error } =
  useChartDataWithHistory(
    itemEvents, // Calculated events from FlowEventCalculator
    period, // Selected period (daily, weekly, etc.)
    offset, // Period offset
    categories, // Current categories for validation
    budgetTrackerService,
    accounts, // Current accounts for validation
  );
```

**Key Behaviors:**

- History loads in background (no spinner shown)
- Returns merged `events` array with `fromHistory: true` flag on history-derived events
- Creates placeholder categories/accounts for deleted entities using denormalized history data

**⚠️ CRITICAL: Timezone Normalization**

Backend returns dates at **noon UTC**. Frontend uses **noon local time**.

When comparing history event dates to period boundaries, you MUST normalize:

```typescript
// ❌ WRONG - Direct comparison fails due to timezone mismatch
if (event.dueOn.getTime() >= period.startDate.getTime()) { ... }

// ✅ CORRECT - Normalize to local noon before comparing
const normalizedDate = DateUtils.toDateAtNoon(event.dueOn);
if (normalizedDate.getTime() >= period.startDate.getTime()) { ... }
```

**Example of the bug this causes:**

- History item date: `2026-01-12T12:00:00.000Z` (noon UTC)
- Period boundary: `2026-01-12T19:00:00.000Z` (noon local in PST = 7 PM UTC)
- Without normalization: `12:00 < 19:00` → event incorrectly excluded from period

**Denormalized Fields on History Items:**

History records store denormalized data so charts work even after categories/accounts are deleted:

| Field    | Purpose                                                                    |
| -------- | -------------------------------------------------------------------------- |
| `catId`  | Original category ID                                                       |
| `catNm`  | Category name at resolution time                                           |
| `catTyp` | Category type ('I', 'E', 'T') - **determines income vs expense in charts** |
| `actId`  | Original account ID                                                        |
| `actNm`  | Account name at resolution time                                            |
| `icn`    | Category icon name                                                         |

**Identifying History-Derived Events:**

```typescript
// Check if an event came from history
if (event.fromHistory) {
  // This event was resolved - use history styling
  // Opens HistoryViewModal instead of FlowEventEditModal when clicked
}
```

See `/docs/core-platform/features/visual-budgeting/sankey-chart-interactions.md` for detailed implementation guidance.

### Period Navigation

For charts with date range navigation:

```typescript
const { startDate, endDate } = getDateRangeForPeriod(
  selectedPeriod,
  DateUtils.toDateAtNoon(new Date()),
  itemEvents,
  categories,
  periodOffset,
);

const dateRangeText = formatDateRange(startDate, endDate, selectedPeriod);

// Update parent when navigation state changes
useEffect(() => {
  const canPrev = true; // Always allow going to past
  const canNext = !canNavigateToNextPeriod(
    selectedPeriod,
    periodOffset,
    DateUtils.toDateAtNoon(new Date()),
  );
  onNavigationStateChange?.(canPrev, canNext);
}, [selectedPeriod, periodOffset, onNavigationStateChange]);
```

### Filtering Header Events

GridFlowEvent[] may contain header rows. Filter them out:

```typescript
const itemEvents = useMemo(
  () => gridFlowEvents.filter((e): e is FlowEvent => !e.header),
  [gridFlowEvents],
);
```

---

## ✏️ Flow-Event / Flow Editing (REQUIRED unit)

**Chart flow-event/flow editing MUST go through `useFlowEventEditing` + `FlowEventEditModals`. Never render `FlowEventEditModal` or an edit-mode `FlowEditModal` directly in a chart.**

A chart lets the user open the "Edit Flow Event" dialog from a bar, a segment, a sankey node, a sunburst slice, or a legend row. That dialog has a "Go to parent flow" link that opens the parent `FlowEditModal`, wired through an `onEditFlow` bridge. That wiring used to be hand-copied into every chart, and two copies dropped the bridge, so "Go to parent flow" was a silent no-op on the Account Balances and Unresolved Transactions charts. The shared unit makes the bug structurally impossible: the bridge lives inside `FlowEventEditModals`, so rendering the component is the only way to get the dialogs and they are always wired correctly.

**The unit:**

- `reports/hooks/useFlowEventEditing.ts` - `useFlowEventEditing({ budgetTrackerService, fullFlows })` returns a `FlowEventEditingController` with `editFlowEvent(event, opts?)`, `editFlow(flow)`, `editingFlowEvent`, `editingFlowEventIntent`, `editingFlow`, `closeFlowEvent`, `closeFlow` (all callbacks `useCallback`-stable).
  - `editFlowEvent(event, { intent: 'addTransaction' })` opens the event editor with its transaction form expanded and prefilled (the resolve prompt's Add Transaction button). The intent is set by every call (a one-argument call clears it), cleared by `closeFlowEvent`, and passed by `FlowEventEditModals` as the modal's `initialAction`, which the modal applies once per open. Opening creates nothing; only the dialog's Save records the transaction, and it never resolves the event. Details: `item-event-edit-unit.md`, "Opening with an intent".
  - `editFlowEvent(event)` selects the event in the service, then opens the **raw** event. It does NOT hydrate `event.item` and does NOT apply a `schId` guard (the event modal diffs save overrides against the pristine `event.item`, so it must not be swapped for a `fullFlows` reference).
  - `editFlow(flow)` (renamed from `editItem` in slice 2.1) hydrates from `fullFlows` by id (falling back to the raw item), then opens the flow editor. This is the **only** hydration path and the actual "Go to parent flow" fix. It no-ops on a falsy flow, so the bridge can never open an empty add-mode editor.
- `reports/components/FlowEventEditModals.tsx` - renders `FlowEditModal` + `FlowEventEditModal` and bakes in the `onEditFlow` bridge: `onEditFlow={(flow) => { controller.closeFlowEvent(); controller.editFlow(flow); }}`. Its optional `onSaved` is forwarded to **both** inner modals (the sunburst uses it to bump its `refreshKey` and redraw after a save on either path).
- `reports/hooks/useFullFlows.ts` - `useFullFlows(budgetTrackerService)` subscribes to `budgetTrackerService.flows$` and returns the latest schedule-bearing flows list. It is the single owner of that subscription: a chart calls it and passes the result into `useFlowEventEditing` as `fullFlows` (the sunburst also reads it for its own flow lookups). Do NOT hand-roll the `flows$ -> setFullFlows` effect in a chart - call this hook. (ChartsPage is the one exception: it already derives `flows` from its core `combineLatest`, so it feeds that in directly.)

**Usage:**

```typescript
const fullFlows = useFullFlows(budgetTrackerService);
const editing = useFlowEventEditing({ budgetTrackerService, fullFlows });

// open from a double-click handler:
editing.editFlowEvent(event); // event modal (keep any inline schId guard before this call)
editing.editFlow(node.entity); // parent-flow editor ("Go to parent flow" path)

// render once, near the other chart modals:
<FlowEventEditModals
  controller={editing}
  accounts={accounts}
  categories={categories}
  onSaved={() => setRefreshKey((k) => k + 1)} // only charts that redraw on save (sunburst)
/>
```

**Locked rules:**

- The `schId` guard stays **inline** in the charts that already had it (the two cash-flow charts and Account Balances), applied before they call `editFlowEvent`. It is deliberately NOT in the unit, so no opener gains a new silent no-op. Openers that were already guard-free (ChartsPage, the sunburst) stay that way.
- Only `editFlow` hydrates from `fullFlows`; `editFlowEvent` opens the raw event, identical to every chart's prior behavior.
- `HistoryViewModal` routing, `AccountEditModal` / `CategoryEditModal`, and `AggregatedPeriodInfoModal` stay per-chart and untouched; only the non-history event/item open is rerouted through the unit.

Full architecture and per-chart adoption notes: `/docs/core-platform/features/charts/item-event-edit-unit.md`.

---

## ⚠️ Common Mistakes

1. **Managing your own ResizeObserver** → Use ChartLayout instead
2. **Using wrong currency formatter** → Check if data is in major or minor units
3. **Showing all tooltip items** → Limit to 3-5 items max
4. **Re-animating on every render** → Use `hasAnimatedRef` for initial animation only
5. **Re-rendering chart on hover** → Use separate effect for opacity updates
6. **Not using scaled font sizes** → Charts won't respond to user font size changes
7. **Duplicating utility functions** → Use `d3ChartUtils.ts`
8. **Not filtering header events** → Check for `!e.header` when using GridFlowEvent[]
9. **Comparing history dates without normalization** → Backend uses noon UTC, frontend uses noon local. Use `DateUtils.toDateAtNoon()` before comparing to period boundaries. See `/docs/core-platform/development/patterns/date-patterns.md` for details.
10. **Pay period calculation** → `FlowEventCalculator` is the single source of truth. Extract income dates from `itemEvents` using `extractIncomeDatesFromEvents()`:
    - Resolved income events (with `sts: 'R'`) are included in `itemEvents` and still anchor pay periods
    - Deleted income events (status 'D') do NOT anchor periods - `FlowEventCalculator` excludes deleted positions
    - Do NOT recalculate dates from Item schedules - this duplicates `FlowEventCalculator` logic

```typescript
// ❌ WRONG - Recalculates from Item schedules, can produce different results
const incomeDates = getPayPeriodIncomeDates(items, categories); // DEPRECATED

// ✅ CORRECT - Extract income dates from itemEvents (single source of truth)
const payPeriodIncomeDates = useMemo(() => {
  if (selectedPeriod !== 'payperiod') return [];
  return extractIncomeDatesFromEvents(itemEvents, categories);
}, [selectedPeriod, itemEvents, categories]);

const { startDate, endDate } = getDateRangeForPeriod(
  selectedPeriod,
  today,
  itemEvents,
  categories,
  periodOffset,
  selectedPeriod === 'payperiod' ? payPeriodIncomeDates : undefined,
);
```

**Key insight (January 2026):** `FlowEventCalculator` now includes resolved events with `sts: 'R'`. Charts use all events directly. PlannerGrid/Calendar filter out resolved events before display.

11. **Incomplete equivalence check in useChartDataWithHistory** → The hook's `areEventsEquivalent()` function compares events to determine if a new array reference is needed. If any property that can be modified (via FlowEventEditModal or change records) is missing from the comparison, changes won't appear in charts until page refresh. The comparison must include:
    - Event-level: `nm`, `des`, `sort`, `payOn`, `pdOn`, `sts`, `amt`
    - Item-level: `id`, `nm`, `act`, `cat`, `account.nm`, `category.nm`
    - Change object: `nm`, `des`, `amt`, `sts`, `sort`, `cat`, `act`, `payOn`, `pdOn`, `txs`
    - See `resolved-items-integration.md` for the complete comparison code.

12. **Using `pd` (paid date) instead of `payOn` (effective date) for history items** → When filtering or sorting history items by date, always use `payOn` (effective/displayed date), not `pd` (paid date). The `payOn` date determines where the item appeared on the planner; `pd` is when the user actually marked it resolved. Using `pd` causes items to appear in wrong periods and causes undo flicker bugs. See `/docs/issues/history-date-mismatch.md` for details.

```typescript
// ❌ WRONG - Uses paid date, causes sort instability
const payOn = historyItem.pd
  ? DateUtils.toDateAtNoon(historyItem.pd)
  : DateUtils.toDateAtNoon(historyItem.due);

// ✅ CORRECT - Uses effective/displayed date
const payOn = historyItem.payOn
  ? DateUtils.toDateAtNoon(historyItem.payOn)
  : DateUtils.toDateAtNoon(historyItem.due);
```

13. **Resolved events appearing in wrong period after drag+resolve** → When an event is dragged to a different period and then resolved, the change record is archived (`in_history = true`). After refresh, `FlowEventCalculator` sets `payOn = dueOn` (original date), but the history has the correct `payOn`. Solution: `mergeResolvedItemsIntoEvents()` accepts an optional `allHistoryLookup` map (ALL cached history, not period-filtered) to correct `payOn` on resolved events. See `resolved-items-integration.md` for details.

```typescript
// In useChartDataWithHistory.ts:
// Create lookup from ALL cached history (not period-filtered)
const allHistoryLookup =
  allCachedHistory.length > 0
    ? new Map(allCachedHistory.map((h) => [`${h.flowId}_${h.pos}`, h]))
    : undefined;

// Pass to merge function
processedEvents = mergeResolvedItemsIntoEvents(
  nonHeaderEvents,
  filteredHistoryItems,
  accounts,
  categories,
  allHistoryLookup, // ← Enables cross-period payOn correction
);
```

14. **Rendering `FlowEventEditModal` or an edit-mode `FlowEditModal` directly in a chart** → Use the `useFlowEventEditing` + `FlowEventEditModals` unit instead. Hand-wiring the modals is how the `onEditFlow` bridge got dropped and "Go to parent flow" silently broke on two charts. See the "Flow-Event / Flow Editing (REQUIRED unit)" section above.

---

## 📚 Example Charts

**Study these examples:**

- **D3CashFlowChart.tsx** - Bars + line, dual Y-axes, Sankey mode, grouping duplicates, layout customization sliders, aggregated period display (yearly/quarterly show totals; segment union and helpers in `cashFlowTypes.ts` / `cashFlowSegments.ts`, hover strip in `CashFlowSegmentInfoBar.tsx`)
- **D3AccountBalanceChart.tsx** - Multi-line chart, interpolation, transaction tooltips
- **D3UpcomingBillsChart.tsx** - Horizontal scroll bars, urgency color coding, toolbar settings integration
- **CategoryBreakdown3LevelChart.tsx** - Sunburst chart with selection, editing, history-derived events (striped pattern), toolbar integration
- **AggregatedPeriodInfoModal.tsx** - Info modal for yearly/quarterly views explaining aggregated totals

---

## ⚙️ Chart Settings Modal Pattern

For charts that need user-configurable settings, use the toolbar settings integration pattern.

### How It Works

1. **ChartsPage** holds a state for the settings click handler:

   ```typescript
   const [toolbarSettingsClick, setToolbarSettingsClick] = useState<
     (() => void) | null
   >(null);
   ```

2. **ChartToolbar** receives this handler and shows a gear icon when defined:

   ```typescript
   <ChartToolbar
     onSettingsClick={toolbarSettingsClick ?? undefined}
     // ...
   />
   ```

3. **Individual charts** register their settings handler via a prop:

   ```typescript
   interface MyChartProps {
     // ... other props
     onToolbarSettingsClick?: (handler: (() => void) | null) => void;
   }
   ```

4. **Chart registers its handler** on mount, clears on unmount:

   ```typescript
   const [isSettingsOpen, setIsSettingsOpen] = useState(false);

   useEffect(() => {
     // Double-wrap to avoid React's functional update pattern
     // which would call the inner function immediately
     onToolbarSettingsClick?.(() => () => setIsSettingsOpen(true));

     return () => {
       onToolbarSettingsClick?.(() => null); // Cleanup hides gear icon
     };
   }, [onToolbarSettingsClick]);
   ```

5. **Chart renders its own settings modal**:
   ```typescript
   <StandardModalLayout
     isOpen={isSettingsOpen}
     onClose={() => setIsSettingsOpen(false)}
     title="Chart Settings - My Chart"
     hideSave
   >
     <IonList>
       <IonListHeader>Display Options</IonListHeader>
       <IonItem button detail={false} onClick={() => setSomeSetting(!someSetting)}>
         <IonLabel>Some Setting</IonLabel>
         <EBToggle slot="end" checked={someSetting} />
       </IonItem>
     </IonList>
   </StandardModalLayout>
   ```

### Example: D3UpcomingBillsChart (Unresolved expenses)

```typescript
// Props
interface UpcomingBillsChartProps {
  // ... data props
  onToolbarSettingsClick?: (handler: (() => void) | null) => void;
}

// State
const [isSettingsOpen, setIsSettingsOpen] = useState(false);
const [showTransactionTracked, setShowTransactionTracked] = useState(false);

// Register handler with toolbar
useEffect(() => {
  onToolbarSettingsClick?.(() => () => setIsSettingsOpen(true));
  return () => onToolbarSettingsClick?.(() => null);
}, [onToolbarSettingsClick]);

// Render modal
<StandardModalLayout
  isOpen={isSettingsOpen}
  onClose={() => setIsSettingsOpen(false)}
  title="Chart Settings - Unresolved expenses"
  hideSave
>
  <IonList>
    <IonListHeader>Display Options</IonListHeader>
    <IonItem button detail={false} onClick={() => setShowTransactionTracked(prev => !prev)}>
      <IonLabel>Show Transaction Tracked Events</IonLabel>
      <EBToggle slot="end" checked={showTransactionTracked} />
    </IonItem>
  </IonList>
</StandardModalLayout>
```

**Key Points:**

- Settings gear only appears when chart has registered a handler
- Each chart manages its own settings state
- Use `hideSave` for settings modals (changes apply immediately)
- Cleanup in useEffect ensures gear disappears when switching charts

### Visible Accounts Pattern

Multiple charts support hiding specific accounts. Use this pattern for consistency:

```typescript
// State
const [hiddenAccountIds, setHiddenAccountIds] = useState<string[]>([]);

// Toggle function
const toggleAccountVisibility = (accountId: string) => {
  setHiddenAccountIds((prev) =>
    prev.includes(accountId)
      ? prev.filter((id) => id !== accountId)
      : [...prev, accountId],
  );
};

// Load from storage
useEffect(() => {
  const loadSettings = async () => {
    const saved = await StorageUtils.getChartSettings();  // e.g., getSunburstSettings()
    if (saved?.hiddenAccountIds) {
      setHiddenAccountIds(saved.hiddenAccountIds);
    }
    setIsSettingsLoaded(true);
  };
  loadSettings();
}, []);

// Save to storage
useEffect(() => {
  if (!isSettingsLoaded) return;
  StorageUtils.saveChartSettings({ hiddenAccountIds, ...otherSettings });
}, [hiddenAccountIds, isSettingsLoaded]);

// Filter events by visible accounts
const filteredEvents = events.filter((event) => {
  const accountId = event.item?.account?.id || event.item?.act || 'unknown';
  return !hiddenAccountIds.includes(accountId);
});

// Settings modal UI
<IonListHeader>Visible Accounts</IonListHeader>
{accounts.map((account) => (
  <IonItem key={account.id} button onClick={() => toggleAccountVisibility(account.id)}>
    <IonLabel>{account.nm}</IonLabel>
    <EBToggle slot="end" checked={!hiddenAccountIds.includes(account.id)} />
  </IonItem>
))}
```

**Charts using this pattern:**

- Account Balance Chart (`D3AccountBalanceChart.tsx`)
- Cash Flow Sankey Chart (`D3CashFlowSankeyChart.tsx`)
- Category Breakdown Chart (`CategoryBreakdown3LevelChart.tsx`)

### Display Levels Pattern

Charts with hierarchical data can allow users to show/hide specific levels. Use this pattern for consistency:

```typescript
// State
const [displayLevels, setDisplayLevels] = useState({
  accounts: true,
  categories: true,
  subcategories: true,
  items: true,
});

// Load from storage
useEffect(() => {
  const loadSettings = async () => {
    const saved = await StorageUtils.getChartSettings();
    if (saved?.displayLevels) {
      setDisplayLevels((prev) => ({ ...prev, ...saved.displayLevels }));
    }
  };
  loadSettings();
}, []);

// Save to storage
useEffect(() => {
  if (!isSettingsLoaded) return;
  StorageUtils.saveChartSettings({ displayLevels, ...otherSettings });
}, [displayLevels, isSettingsLoaded]);

// Toggle a level
setDisplayLevels((prev) => ({ ...prev, accounts: !prev.accounts }));

// Flatten hierarchy when level is hidden
const flattenChildren = (nodes: any[]): any[] => {
  return nodes.flatMap((node) => node.children || [node]);
};

if (!displayLevels.accounts) {
  rootChildren = flattenChildren(rootChildren);
}

// Settings modal UI - organized into sections (Accounts, Expenses)
<IonListHeader>Accounts</IonListHeader>
<IonItem button onClick={() => setDisplayLevels(prev => ({ ...prev, accounts: !prev.accounts }))}>
  <IonLabel>Show accounts</IonLabel>
  <EBToggle slot="end" checked={displayLevels.accounts} />
</IonItem>
{displayLevels.accounts && (
  // Individual account visibility toggles (nested)
)}

<IonListHeader>Expenses</IonListHeader>
<IonItem button onClick={() => setDisplayLevels(prev => ({ ...prev, categories: !prev.categories }))}>
  <IonLabel>Show categories</IonLabel>
  <EBToggle slot="end" checked={displayLevels.categories} />
</IonItem>
// ... subcategories, items, individual events toggles
```

**Charts using this pattern:**

- Cash Flow Sankey Chart (`D3CashFlowSankeyChart.tsx`) - income/expense levels
- Category Breakdown Chart (`CategoryBreakdown3LevelChart.tsx`) - accounts, categories, subcategories, items

---

## ✅ Checklist for New Charts

Before submitting a new chart:

- [ ] Uses ChartLayout for responsive resizing
- [ ] Uses TreeLegend for hierarchical data
- [ ] Uses D3Tooltip with smart positioning
- [ ] Uses `NumberUtils.formatCurrency()` for minor units or `NumberUtils.getFormatter().format()` for major units correctly
- [ ] Uses scaled font sizes from `getScaledChartFonts()`
- [ ] Limits tooltip items to 3-5 max
- [ ] Groups duplicate items and shows counts
- [ ] Animates only on initial render (use `hasAnimatedRef`)
- [ ] Handles loading and empty states
- [ ] Filters out header events if using GridFlowEvent[]
- [ ] Tested currency values are correct (hover and verify amounts)
- [ ] Responsive on mobile and desktop
- [ ] Legend hover highlights chart elements
- [ ] No duplicate utility functions
- [ ] If has settings: implements toolbar settings pattern with `onToolbarSettingsClick`
- [ ] If has account filtering: implements Visible Accounts pattern with `hiddenAccountIds`
- [ ] If has hierarchical data: considers Display Levels pattern with `displayLevels` state
- [ ] If using history data: normalizes dates with `DateUtils.toDateAtNoon()` before comparing to period boundaries
- [ ] If calculating pay periods: uses `extractIncomeDatesFromEvents(itemEvents, categories)` to get income dates, NOT `getPayPeriodIncomeDates()` (deprecated)
- [ ] If adding zoom: uses `useChartZoom` hook with CSS transform scaling
- [ ] If displaying financial bars with outliers: considers bar height normalization (see section above)
- [ ] History support decision documented (see below)

### History Support Decision

When creating a new chart, decide if it should support history:

| Use `useChartDataWithHistory`          | Don't use history                             |
| -------------------------------------- | --------------------------------------------- |
| Chart shows past transactions          | Chart is forward-looking only                 |
| Users should see actual vs projected   | Data isn't stored historically                |
| Example: Cash Flow, Category Breakdown | Example: Account Balance, Unresolved expenses |

**If NO history support:**

1. Do NOT add chart ID to `CHARTS_WITH_HISTORY_SUPPORT` in ChartsPage
2. Use `itemEvents` directly (no merging)
3. Set `canNavigatePrevious = periodOffset > 0` (disables at current period)
4. Period will auto-reset when switching from a history chart while viewing past

**If YES history support:**

1. Add chart ID to `CHARTS_WITH_HISTORY_SUPPORT` in ChartsPage
2. Use `useChartDataWithHistory` hook to get `mergedEvents` and `historyItems`
3. Use `useHistoryDateRange(budgetTrackerService, historyItems)` to get navigation bounds
4. Pass `earliestHistoryDate` to `canNavigateToPreviousPeriod()` for accurate navigation

```typescript
// Example pattern for history-enabled charts:
const { events: mergedEvents, historyItems } = useChartDataWithHistory(...);
const { earliestHistoryDate } = useHistoryDateRange(budgetTrackerService, historyItems);

const canNavigatePrevious = useMemo(() => {
  return canNavigateToPreviousPeriod(
    itemEvents,
    selectedPeriod,
    periodOffset,
    categories,
    { dataType: 'all' },
    mergedEvents,
    payPeriodIncomeDates,
    earliestHistoryDate,  // ← Determines how far back user can navigate
  );
}, [itemEvents, selectedPeriod, periodOffset, categories, mergedEvents, earliestHistoryDate]);
```

**Navigation constraints:**

- 5-year hard limit from January 1st of current year
- Can only navigate as far back as there is actual data (scheduled or history)

---

## 📚 Architecture Documentation

For comprehensive architecture diagrams and system overview, see:

- **[Charts Architecture](/docs/core-platform/features/charts/CHARTS_ARCHITECTURE.md)** - System diagrams, component hierarchy, data flow
- **[Bar Height Normalization](/docs/core-platform/features/charts/chart-normalization.md)** - Sqrt scaling, outlier capping, visual indicators
- **[Resolved Items Integration](/docs/core-platform/features/charts/resolved-items-integration.md)** - History merging architecture
- **[Sunburst Chart Interactions](/docs/core-platform/features/visual-budgeting/sunburst-chart-interactions.md)** - Selection, editing, history integration
- **[Sankey Chart Interactions](/docs/core-platform/features/visual-budgeting/sankey-chart-interactions.md)** - Sankey-specific interaction patterns
- **[D3 Charts Implementation](/docs/core-platform/features/analytics/D3_CHARTS_IMPLEMENTATION.md)** - Detailed D3.js patterns

---

**Remember:** Consistency > creativity. Follow these patterns so all charts look and behave the same.
