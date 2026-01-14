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
- **Responsive font sizes** - Uses scaled font sizes from `getScaledChartFonts()`

**Pattern:** Use legend hover to highlight corresponding chart elements (see Account Balance chart for example).

---

## 💬 Using D3Tooltip

D3Tooltip automatically positions itself to stay within container bounds.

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
  calculateDimensions,           // Calculate chart dimensions with margins
  createLinearScale,              // Create Y-axis scale
  createBandScale,                // Create X-axis scale for bars
  getResponsiveFontSizes,         // Get font sizes based on screen width
  truncateText,                   // Truncate text to fit width
  wrapText,                       // Wrap text into multiple lines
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

const yScale = createLinearScale(
  [0, maxValue],
  [dims.innerHeight, 0]
);

// Format currency on Y-axis
// For data in minor units from database:
const yAxis = axisLeft(yScale)
  .tickFormat((d) => {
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
const yAxis = axisLeft(yScale)
  .tickFormat((d) => {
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
  bottom: 60,   // Larger for X-axis labels
  left: 80,     // Larger for Y-axis currency labels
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
      d.id === hoveredLegendItem.id ? 1 : 0.3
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

### Period Navigation

For charts with date range navigation:

```typescript
const { startDate, endDate } = getDateRangeForPeriod(
  selectedPeriod,
  DateUtils.toDateAtNoon(new Date()),
  itemEvents,
  categories,
  periodOffset
);

const dateRangeText = formatDateRange(startDate, endDate, selectedPeriod);

// Update parent when navigation state changes
useEffect(() => {
  const canPrev = true; // Always allow going to past
  const canNext = !canNavigateToNextPeriod(
    selectedPeriod,
    periodOffset,
    DateUtils.toDateAtNoon(new Date())
  );
  onNavigationStateChange?.(canPrev, canNext);
}, [selectedPeriod, periodOffset, onNavigationStateChange]);
```

### Filtering Header Events

GridItemEvent[] may contain header rows. Filter them out:

```typescript
const itemEvents = useMemo(
  () => gridItemEvents.filter((e): e is ItemEvent => !e.header),
  [gridItemEvents]
);
```

---

## ⚠️ Common Mistakes

1. **Managing your own ResizeObserver** → Use ChartLayout instead
2. **Using wrong currency formatter** → Check if data is in major or minor units
3. **Showing all tooltip items** → Limit to 3-5 items max
4. **Re-animating on every render** → Use `hasAnimatedRef` for initial animation only
5. **Re-rendering chart on hover** → Use separate effect for opacity updates
6. **Not using scaled font sizes** → Charts won't respond to user font size changes
7. **Duplicating utility functions** → Use `d3ChartUtils.ts`
8. **Not filtering header events** → Check for `!e.header` when using GridItemEvent[]

---

## 📚 Example Charts

**Study these examples:**

- **D3CashFlowChart.tsx** - Bars + line, dual Y-axes, Sankey mode, grouping duplicates, layout customization sliders
- **D3AccountBalanceChart.tsx** - Multi-line chart, interpolation, transaction tooltips
- **D3UpcomingBillsChart.tsx** - Horizontal scroll bars, urgency color coding, toolbar settings integration
- **CategoryBreakdown3LevelChart.tsx** - Custom formatting, local utilities

---

## ⚙️ Chart Settings Modal Pattern

For charts that need user-configurable settings, use the toolbar settings integration pattern.

### How It Works

1. **ChartsPage** holds a state for the settings click handler:
   ```typescript
   const [toolbarSettingsClick, setToolbarSettingsClick] = useState<(() => void) | null>(null);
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
       onToolbarSettingsClick?.(() => null);  // Cleanup hides gear icon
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

### Example: D3UpcomingBillsChart (Unpaid Expenses)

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
  title="Chart Settings - Unpaid Expenses"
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
- [ ] Filters out header events if using GridItemEvent[]
- [ ] Tested currency values are correct (hover and verify amounts)
- [ ] Responsive on mobile and desktop
- [ ] Legend hover highlights chart elements
- [ ] No duplicate utility functions
- [ ] If has settings: implements toolbar settings pattern with `onToolbarSettingsClick`

---

**Remember:** Consistency > creativity. Follow these patterns so all charts look and behave the same.
