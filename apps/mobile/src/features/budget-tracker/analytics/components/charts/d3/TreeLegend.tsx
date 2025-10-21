import React, { useState, useEffect } from 'react';
import { IonIcon } from '@ionic/react';
import { chevronDown, chevronForward } from 'ionicons/icons';

export interface TreeLegendItem {
  name: string;
  value: number;
  color: string;
  children?: TreeLegendItem[];
}

interface TreeLegendItemProps {
  item: TreeLegendItem;
  formatValue: (value: number) => string;
  onHover: (item: TreeLegendItem | null) => void;
  level: number;
  isMobile: boolean;
  fontSize: number;
}

const TreeLegendItemComponent: React.FC<TreeLegendItemProps> = ({
  item,
  formatValue,
  onHover,
  level,
  isMobile,
  fontSize,
}) => {
  const [isExpanded, setIsExpanded] = useState(level === 0 && !isMobile); // Only expand level 0 on desktop
  const hasChildren = item.children && item.children.length > 0;

  // Update expansion state when isMobile changes
  useEffect(() => {
    setIsExpanded(level === 0 && !isMobile);
  }, [isMobile, level]);

  return (
    <div style={{ marginLeft: level > 0 ? '20px' : '0' }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          marginBottom: '2px',
          padding: '6px 4px',
          borderRadius: '4px',
          transition: 'background-color 0.2s',
        }}
        onMouseEnter={() => onHover(item)}
        onMouseOver={(e) => {
          e.currentTarget.style.backgroundColor = 'var(--ion-color-light)';
        }}
        onMouseOut={(e) => {
          e.currentTarget.style.backgroundColor = 'transparent';
        }}
      >
        {/* Expand/collapse icon */}
        {hasChildren && (
          <div
            style={{
              width: '20px',
              height: '20px',
              marginRight: '4px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: 'var(--ion-color-medium)',
              cursor: 'pointer',
              position: 'relative',
            }}
            onClick={(e) => {
              e.stopPropagation();
              setIsExpanded(!isExpanded);
            }}
          >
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
            <IonIcon
              icon={isExpanded ? chevronDown : chevronForward}
              style={{ fontSize: '20px', position: 'relative', zIndex: 1 }}
            />
          </div>
        )}

        {/* Color box */}
        <div
          style={{
            width: '14px',
            height: '14px',
            backgroundColor: item.color || '#999',
            borderRadius: '3px',
            marginRight: '8px',
            marginLeft: hasChildren ? '4px' : '20px',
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
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            marginRight: '8px',
          }}
        >
          {item.name}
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
          {item.children!.map((child, index) => (
            <TreeLegendItemComponent
              key={index}
              item={child}
              formatValue={formatValue}
              onHover={onHover}
              level={level + 1}
              isMobile={isMobile}
              fontSize={fontSize}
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
}

const TreeLegend: React.FC<TreeLegendProps> = ({
  items,
  formatValue,
  onItemHover,
  isMobile,
  fontSize,
}) => {
  return (
    <div
      style={{
        padding: '12px',
        backgroundColor: 'var(--ion-color-light-tint)',
        borderRadius: '8px',
      }}
      onMouseLeave={() => onItemHover(null)}
    >
      {items.map((item, index) => (
        <TreeLegendItemComponent
          key={index}
          item={item}
          formatValue={formatValue}
          onHover={onItemHover}
          level={0}
          isMobile={isMobile}
          fontSize={fontSize}
        />
      ))}
    </div>
  );
};

export default TreeLegend;
