import React, { useState, useEffect, useRef } from 'react';
import { chevronDownOutline, chevronForwardOutline } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import PositionBadge from '@/features/budget-tracker/components/PositionBadge';

export interface TreeLegendItem {
  id: string;
  name: string;
  value: number;
  color: string;
  children?: TreeLegendItem[];
  metadata?: any; // Optional metadata for custom interactions
}

/**
 * Check if selectedId matches any descendant of item (not the item itself)
 */
const hasSelectedDescendant = (
  item: TreeLegendItem,
  selectedId: string | null,
): boolean => {
  if (!selectedId || !item.children) return false;
  return item.children.some(
    (child) =>
      child.id === selectedId || hasSelectedDescendant(child, selectedId),
  );
};

/**
 * How long after a touchstart the row treats mouseenter as touch-derived.
 * Browsers fire the synthetic mouse sequence within ~300ms of the tap; the
 * margin covers slow devices without ever suppressing real mouse traffic,
 * which is not preceded by a touchstart on the same row.
 */
const TOUCH_HOVER_SUPPRESS_MS = 1000;

interface TreeLegendItemProps {
  item: TreeLegendItem;
  formatValue: (value: number) => string;
  onHover: (item: TreeLegendItem | null) => void;
  onClick?: (item: TreeLegendItem) => void;
  onDoubleClick?: (item: TreeLegendItem) => void;
  level: number;
  isMobile: boolean;
  fontSize: number;
  hoveredItemId: string | null;
  selectedItemId: string | null;
  defaultExpandLevel: number;
}

const TreeLegendItemComponent: React.FC<TreeLegendItemProps> = ({
  item,
  formatValue,
  onHover,
  onClick,
  onDoubleClick,
  level,
  isMobile,
  fontSize,
  hoveredItemId,
  selectedItemId,
  defaultExpandLevel,
}) => {
  // Expand if not mobile AND current level is within the default expand level
  const [isExpanded, setIsExpanded] = useState(
    !isMobile && level < defaultExpandLevel,
  );
  // Timestamp of the last touchstart on this row: a tap's synthetic
  // mouseenter must not drive hover, because touch has no pointer to leave
  // with and the highlight would stick to the row until the next tap (D-045).
  const lastTouchAt = useRef(0);
  const hasChildren = item.children && item.children.length > 0;
  const isHovered = hoveredItemId === item.id;
  const isSelected = selectedItemId === item.id;
  const isHighlighted = isHovered || isSelected;

  // Scale sizes based on fontSize (base is 14px)
  const scale = fontSize / 14;
  const iconSize = Math.round(20 * scale);
  const bulletSize = Math.round(14 * scale);
  const indentSize = Math.round(20 * scale);
  const iconMargin = Math.round(8 * scale);

  // Update expansion state when isMobile or defaultExpandLevel changes
  useEffect(() => {
    setIsExpanded(!isMobile && level < defaultExpandLevel);
  }, [isMobile, level, defaultExpandLevel]);

  // Auto-expand when a descendant is selected
  useEffect(() => {
    if (hasChildren && hasSelectedDescendant(item, selectedItemId)) {
      setIsExpanded(true);
    }
  }, [selectedItemId, hasChildren, item]);

  // Extract position badge from name like "Food (1)" -> ["Food", "1"]
  const match = item.name ? item.name.match(/^(.+?)\s*\((\d+)\)$/) : null;
  const displayName = match ? match[1].trim() : item.name || '';
  const positionBadge = match ? match[2] : null;

  return (
    <div style={{ marginLeft: level > 0 ? `${indentSize}px` : '0' }}>
      <div
        data-legend-id={item.id}
        style={{
          display: 'flex',
          alignItems: 'center',
          padding: '6px 4px',
          cursor: 'pointer',
          userSelect: 'none',
        }}
        onTouchStart={() => {
          lastTouchAt.current = Date.now();
        }}
        onMouseEnter={() => {
          if (Date.now() - lastTouchAt.current < TOUCH_HOVER_SUPPRESS_MS) {
            return;
          }
          onHover(item);
        }}
        onMouseLeave={() => {
          onHover(null);
        }}
        onClick={(e) => {
          e.stopPropagation();
          onClick?.(item);
        }}
        onDoubleClick={(e) => {
          e.stopPropagation();
          onDoubleClick?.(item);
        }}
      >
        {/* Expand/collapse icon or spacer */}
        <div
          // Addressable in its own right so a test can WAIT for the chevron
          // instead of clicking the row's firstElementChild before it has
          // rendered, which made the PricesReport expansion tests flaky
          // (D-028).
          data-testid={`legend-toggle-${item.id}`}
          style={{
            width: `${iconSize}px`,
            height: `${iconSize}px`,
            marginRight: `${iconMargin}px`,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: 'var(--ion-color-medium)',
            cursor: hasChildren ? 'pointer' : 'default',
            position: 'relative',
            flexShrink: 0,
          }}
          onClick={(e) => {
            if (hasChildren) {
              e.stopPropagation();
              setIsExpanded(!isExpanded);
            }
          }}
          onMouseEnter={(e) => hasChildren && e.stopPropagation()}
          onMouseLeave={(e) => hasChildren && e.stopPropagation()}
        >
          {hasChildren && (
            <>
              {/* Expanded touch target using ::before pseudo-element equivalent */}
              <div
                style={{
                  position: 'absolute',
                  top: '-12px',
                  left: '-12px',
                  right: '-12px',
                  bottom: '-12px',
                }}
              />
              <Icon
                ionIcon={
                  isExpanded ? chevronDownOutline : chevronForwardOutline
                }
                style={{
                  fontSize: `${iconSize}px`,
                  position: 'relative',
                  zIndex: 1,
                }}
              />
            </>
          )}
        </div>

        {/* Color box */}
        <div
          style={{
            width: `${bulletSize}px`,
            height: `${bulletSize}px`,
            backgroundColor: item.color || '#999',
            borderRadius: '3px',
            marginRight: `${Math.round(8 * scale)}px`,
            flexShrink: 0,
            position: 'relative',
            overflow: 'hidden',
          }}
        >
          {/* Diagonal stripes overlay for resolved (history) items */}
          {item.metadata?.fromHistory && (
            <div
              style={{
                position: 'absolute',
                inset: 0,
                backgroundImage: `repeating-linear-gradient(
                  -45deg,
                  transparent,
                  transparent 2px,
                  rgba(255, 255, 255, 0.3) 2px,
                  rgba(255, 255, 255, 0.3) 4px
                )`,
              }}
            />
          )}
        </div>

        {/* Text wrapper - hover/selection background applies only here */}
        <div
          style={{
            flex: 1,
            minWidth: 0, // Allow flex item to shrink for ellipsis
            display: 'flex',
            alignItems: 'center',
            padding: '4px 8px',
            marginLeft: '-4px',
            borderRadius: '4px',
            transition: 'background-color 0.2s',
            backgroundColor: isHighlighted
              ? 'var(--ion-color-primary)'
              : 'transparent',
          }}
        >
          {/* Name */}
          <div
            style={{
              fontSize: `${fontSize}px`,
              fontWeight: level === 0 ? '600' : '400',
              color: isHighlighted
                ? 'var(--ion-color-primary-contrast, #ffffff)'
                : 'var(--ion-text-color)',
              flex: 1,
              minWidth: 0, // Allow flex item to shrink below content size for ellipsis
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              marginRight: '8px',
            }}
          >
            <span
              style={{
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
            >
              {displayName}
            </span>
            {positionBadge && (
              <PositionBadge
                position={positionBadge}
                style={{ flexShrink: 0 }}
              />
            )}
          </div>

          {/* Value - supports "startingValue → value" format via metadata */}
          <div
            style={{
              fontSize: `${fontSize}px`,
              color: isHighlighted
                ? 'var(--ion-color-primary-contrast, #ffffff)'
                : 'var(--ion-color-medium)',
              fontWeight: '500',
              flexShrink: 0,
            }}
          >
            {item.metadata?.valueLabel !== undefined ? (
              item.metadata.valueLabel
            ) : item.metadata?.startingValue !== undefined ? (
              <>
                {formatValue(item.metadata.startingValue)}
                <span style={{ margin: '0 4px' }}>→</span>
                {formatValue(item.value)}
              </>
            ) : (
              formatValue(item.value)
            )}
          </div>

          {/* Optional trailing delta (e.g. a price-trend percentage). Tone
              colors are semantic; the highlight contrast wins when selected. */}
          {item.metadata?.deltaLabel !== undefined && (
            <div
              style={{
                fontSize: `${fontSize}px`,
                fontWeight: '500',
                flexShrink: 0,
                marginLeft: '8px',
                minWidth: '3.4em',
                textAlign: 'right',
                color: isHighlighted
                  ? 'var(--ion-color-primary-contrast, #ffffff)'
                  : item.metadata.deltaTone === 'up'
                    ? 'var(--ion-color-danger)'
                    : item.metadata.deltaTone === 'down'
                      ? 'var(--ion-color-success)'
                      : 'var(--ion-color-medium)',
              }}
            >
              {item.metadata.deltaLabel}
            </div>
          )}
        </div>
      </div>

      {/* Children */}
      {hasChildren && isExpanded && (
        <div>
          {item.children!.map((child) => (
            <TreeLegendItemComponent
              key={child.id}
              item={child}
              formatValue={formatValue}
              onHover={onHover}
              onClick={onClick}
              onDoubleClick={onDoubleClick}
              level={level + 1}
              isMobile={isMobile}
              fontSize={fontSize}
              hoveredItemId={hoveredItemId}
              selectedItemId={selectedItemId}
              defaultExpandLevel={defaultExpandLevel}
            />
          ))}
        </div>
      )}
    </div>
  );
};

export interface TreeLegendProps {
  items: TreeLegendItem[];
  formatValue: (value: number) => string;
  onItemHover: (item: TreeLegendItem | null) => void;
  onItemClick?: (item: TreeLegendItem) => void;
  onItemDoubleClick?: (item: TreeLegendItem) => void;
  selectedItemId?: string | null;
  isMobile: boolean;
  fontSize: number;
  hideExpandArea?: boolean; // Hide the expand/collapse icon area when there are no children
  defaultExpandLevel?: number; // Max level to expand by default (0 = none, 1 = level 0 only, etc.). Defaults to Infinity (all levels)
}

const TreeLegend: React.FC<TreeLegendProps> = ({
  items,
  formatValue,
  onItemHover,
  onItemClick,
  onItemDoubleClick,
  selectedItemId,
  isMobile,
  fontSize,
  defaultExpandLevel = Infinity,
}) => {
  const [hoveredItemId, setHoveredItemId] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const handleItemHover = (item: TreeLegendItem | null) => {
    setHoveredItemId(item?.id || null);
    onItemHover(item);
  };

  // Auto-scroll to selected item when selection changes
  useEffect(() => {
    if (!selectedItemId || !containerRef.current) return;

    // Small delay to allow parent items to expand first
    const timeoutId = setTimeout(() => {
      const selectedElement = containerRef.current?.querySelector(
        `[data-legend-id="${selectedItemId}"]`,
      );
      if (selectedElement) {
        selectedElement.scrollIntoView({
          behavior: 'smooth',
          block: 'nearest',
        });
      }
    }, 50);

    return () => clearTimeout(timeoutId);
  }, [selectedItemId]);

  const handleBackgroundClick = (e: React.MouseEvent) => {
    // Only clear selection if clicking directly on the background, not on items
    if (e.target === e.currentTarget) {
      onItemClick?.(null as unknown as TreeLegendItem);
    }
  };

  return (
    <div
      ref={containerRef}
      style={{
        padding: isMobile ? '4px 14px 4px 12px' : '12px 14px 12px 12px',
        backgroundColor: 'transparent',
        borderRadius: '8px',
      }}
      onMouseLeave={() => handleItemHover(null)}
      onClick={handleBackgroundClick}
    >
      {items.map((item) => (
        <TreeLegendItemComponent
          key={item.id}
          item={item}
          formatValue={formatValue}
          onHover={handleItemHover}
          onClick={onItemClick}
          onDoubleClick={onItemDoubleClick}
          level={0}
          isMobile={isMobile}
          fontSize={fontSize}
          hoveredItemId={hoveredItemId}
          selectedItemId={selectedItemId ?? null}
          defaultExpandLevel={defaultExpandLevel}
        />
      ))}
    </div>
  );
};

export default TreeLegend;
