import React, { useState, useEffect } from 'react';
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

interface TreeLegendItemProps {
  item: TreeLegendItem;
  formatValue: (value: number) => string;
  onHover: (item: TreeLegendItem | null) => void;
  level: number;
  isMobile: boolean;
  fontSize: number;
  hoveredItemId: string | null;
}

const TreeLegendItemComponent: React.FC<TreeLegendItemProps> = ({
  item,
  formatValue,
  onHover,
  level,
  isMobile,
  fontSize,
  hoveredItemId,
}) => {
  const [isExpanded, setIsExpanded] = useState(level === 0 && !isMobile); // Only expand level 0 on desktop
  const hasChildren = item.children && item.children.length > 0;
  const isHovered = hoveredItemId === item.id;

  // Update expansion state when isMobile changes
  useEffect(() => {
    setIsExpanded(level === 0 && !isMobile);
  }, [isMobile, level]);

  // Extract position badge from name like "Food (1)" -> ["Food", "1"]
  const match = item.name ? item.name.match(/^(.+?)\s*\((\d+)\)$/) : null;
  const displayName = match ? match[1].trim() : item.name || '';
  const positionBadge = match ? match[2] : null;

  return (
    <div style={{ marginLeft: level > 0 ? '20px' : '0' }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          padding: '6px 4px',
          borderRadius: '4px',
          transition: 'background-color 0.2s',
          backgroundColor: isHovered
            ? 'var(--ion-color-primary-tint, rgba(128, 128, 128, 0.2))'
            : 'transparent',
        }}
        onMouseEnter={() => {
          onHover(item);
        }}
      >
        {/* Expand/collapse icon or spacer */}
        <div
          style={{
            width: '20px',
            height: '20px',
            marginRight: '4px',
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
                ionIcon={isExpanded ? chevronDownOutline : chevronForwardOutline}
                style={{ fontSize: '20px', position: 'relative', zIndex: 1 }}
              />
            </>
          )}
        </div>

        {/* Color box */}
        <div
          style={{
            width: '14px',
            height: '14px',
            backgroundColor: item.color || '#999',
            borderRadius: '3px',
            marginRight: '8px',
            flexShrink: 0,
          }}
        />

        {/* Name */}
        <div
          style={{
            fontSize: `${fontSize}px`,
            fontWeight: level === 0 ? '600' : '400',
            color: 'var(--ion-text-color)',
            flex: 1,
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
            <PositionBadge position={positionBadge} style={{ flexShrink: 0 }} />
          )}
        </div>

        {/* Value */}
        <div
          style={{
            fontSize: `${fontSize}px`,
            color: 'var(--ion-color-medium)',
            fontWeight: '500',
            flexShrink: 0,
          }}
        >
          {formatValue(item.value)}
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
              level={level + 1}
              isMobile={isMobile}
              fontSize={fontSize}
              hoveredItemId={hoveredItemId}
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
  isMobile: boolean;
  fontSize: number;
  hideExpandArea?: boolean; // Hide the expand/collapse icon area when there are no children
}

const TreeLegend: React.FC<TreeLegendProps> = ({
  items,
  formatValue,
  onItemHover,
  isMobile,
  fontSize,
}) => {
  const [hoveredItemId, setHoveredItemId] = useState<string | null>(null);

  const handleItemHover = (item: TreeLegendItem | null) => {
    setHoveredItemId(item?.id || null);
    onItemHover(item);
  };

  return (
    <div
      style={{
        padding: '12px 14px 12px 12px', // Extra right padding for values
        backgroundColor: 'transparent',
        borderRadius: '8px',
      }}
      onMouseLeave={() => handleItemHover(null)}
    >
      {items.map((item) => (
        <TreeLegendItemComponent
          key={item.id}
          item={item}
          formatValue={formatValue}
          onHover={handleItemHover}
          level={0}
          isMobile={isMobile}
          fontSize={fontSize}
          hoveredItemId={hoveredItemId}
        />
      ))}
    </div>
  );
};

export default TreeLegend;
