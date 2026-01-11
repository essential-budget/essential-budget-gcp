// Source: https://github.com/clauderic/dnd-kit/tree/master/stories/3%20-%20Examples/Tree
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Announcements,
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  useSensor,
  useSensors,
  DragStartEvent,
  DragOverlay,
  DragMoveEvent,
  DragEndEvent,
  DragOverEvent,
  MeasuringStrategy,
  UniqueIdentifier,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';

import {
  buildTree,
  flattenTree,
  getProjection,
  removeItem,
  removeChildrenOf,
} from './utilities';
import type { FlattenedItem, SensorContext, TreeItem } from './types';
import { sortableTreeKeyboardCoordinates } from './keyboardCoordinates';
import { SortableTreeItem } from '.';
import { useAppToast } from '@/core/hooks/useAppToast';
import './SortableTree.scss';
import { useTheme } from '@/core/contexts/ThemeContext';
import { BudgetIcon } from '../BudgetIcon';
import { BudgetingIcons } from '@/core/features/icons/generated/BudgetingIcons';
import {
  ensureIconContrast,
  getDefaultIconColor,
} from '@my-eb-app/shared';

const measuring = {
  droppable: {
    strategy: MeasuringStrategy.Always,
  },
};

interface Props {
  maxLevel?: number;
  maxLevelMessage?: string;
  collapsible?: boolean;
  items: TreeItem[]; // Changed from defaultItems to items
  indentationWidth?: number;
  indicator?: boolean;
  removable?: boolean;
  headerLabel?: string; // Custom header text (defaults to none - no header shown)
  selectedId?: UniqueIdentifier | null; // Controlled selection from parent
  onSelect?: (id: UniqueIdentifier) => void;
  onDoubleClick?: (id: UniqueIdentifier) => void;
  onDrop?: (
    activeId: string,
    parentId: string | null,
    overId: string | null,
    items: TreeItem[],
  ) => void | Promise<void>;
  onChange?: (items: TreeItem[]) => void; // Added to handle item state changes
}

export function SortableTree({
  maxLevel = 2,
  maxLevelMessage,
  collapsible,
  items = [], // Changed from defaultItems to items
  indicator = false,
  indentationWidth = 50,
  removable,
  headerLabel,
  selectedId: controlledSelectedId,
  onSelect,
  onDoubleClick,
  onDrop,
  onChange,
}: Props) {
  const { present: presentToast } = useAppToast();
  const [localSelectedId, setLocalSelectedId] = useState<UniqueIdentifier | null>(null);
  // Use controlled selectedId if provided, otherwise fall back to local state
  const selectedId = controlledSelectedId !== undefined ? controlledSelectedId : localSelectedId;
  const [activeId, setActiveId] = useState<UniqueIdentifier | null>(null);
  const [overId, setOverId] = useState<UniqueIdentifier | null>(null);
  const [offsetLeft, setOffsetLeft] = useState(0);
  const [currentPosition, setCurrentPosition] = useState<{
    parentId: UniqueIdentifier | null;
    overId: UniqueIdentifier;
  } | null>(null);
  const [collapsedItems, setCollapsedItems] = useState<Record<string, boolean>>(
    {},
  );
  const [optimisticItems, setOptimisticItems] = useState<TreeItem[] | null>(
    null,
  );
  const [isReady, setIsReady] = useState(false);

  // Double-tap detection for iOS (native dblclick doesn't work reliably on iOS touch)
  const lastTapTime = useRef<number>(0);
  const lastTapId = useRef<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const { isDark, customTheme } = useTheme();

  // Get background color from theme for contrast calculation
  const backgroundColor = useMemo(() => {
    const variant = isDark ? customTheme?.themeData?.dark : customTheme?.themeData?.light;
    return variant?.colors?.background ?? (isDark ? '#1F1F1F' : '#FFFFFF');
  }, [isDark, customTheme?.themeData]);

  // Clear optimistic state when items change from parent
  useEffect(() => {
    setOptimisticItems(null);
    // Set ready state after items are loaded with a small delay for smooth transition
    if (items.length > 0) {
      setTimeout(() => setIsReady(true), 50);
    } else {
      setIsReady(true); // Show immediately if empty
    }
  }, [items]);

  // Use optimistic items if available, otherwise use regular items
  const displayItems = optimisticItems || items;

  const flattenedItems = useMemo(() => {
    // First get the basic flattened tree for projection calculations
    const flattenedTree = flattenTree(displayItems);

    // Get array of collapsed ids
    const collapsedIds = Object.entries(collapsedItems)
      .filter(([_, isCollapsed]) => isCollapsed)
      .map(([id]) => id);

    // Create final tree with collapsed state and remove children
    const treeWithCollapsed = flattenedTree.map((item) => ({
      ...item,
      collapsed: collapsedItems[item.id.toString()] || false,
    }));

    return removeChildrenOf(
      treeWithCollapsed,
      activeId !== null ? [activeId, ...collapsedIds] : collapsedIds,
    );
  }, [activeId, displayItems, collapsedItems]);

  const projected =
    activeId && overId
      ? getProjection(
          flattenedItems,
          activeId,
          overId,
          offsetLeft,
          indentationWidth,
          maxLevel,
        )
      : null;

  const sensorContext: SensorContext = useRef({
    items: flattenedItems,
    offset: offsetLeft,
  });

  const [coordinateGetter] = useState(() =>
    sortableTreeKeyboardCoordinates(
      sensorContext,
      indicator,
      indentationWidth,
      maxLevel,
    ),
  );

  // Disable sensors when onDrop is not provided (read-only mode)
  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: onDrop
        ? {
            distance: 8,
          }
        : {
            distance: 999999, // Effectively disable by requiring impossible drag distance
          },
    }),
    useSensor(TouchSensor, {
      activationConstraint: onDrop
        ? {
            delay: 150,
            tolerance: 5,
          }
        : {
            delay: 999999, // Effectively disable
            tolerance: 0,
          },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: onDrop ? coordinateGetter : () => ({ x: 0, y: 0 }), // Disable keyboard dragging
    }),
  );

  const sortedIds = useMemo(
    () => flattenedItems.map(({ id }) => id),
    [flattenedItems],
  );
  const activeItem = activeId
    ? flattenedItems.find(({ id }) => id === activeId)
    : null;

  useEffect(() => {
    sensorContext.current = {
      items: flattenedItems,
      offset: offsetLeft,
    };
  }, [flattenedItems, offsetLeft]);

  // Touch event handling for iOS double-tap detection
  useEffect(() => {
    if (!onDoubleClick || !containerRef.current) return;

    const handleTouchEnd = (event: TouchEvent) => {
      const target = event.target as HTMLElement;
      // Find the tree item element
      const treeItemElement = target.closest('.tree-item') as HTMLElement;
      if (!treeItemElement) return;

      // Get the sortable item wrapper to find the ID
      const sortableItem = treeItemElement.closest('[data-id]') as HTMLElement;
      if (!sortableItem) return;

      const itemId = sortableItem.getAttribute('data-id');
      if (!itemId) return;

      const now = Date.now();
      const timeSinceLastTap = now - lastTapTime.current;
      const isSameItem = lastTapId.current === itemId;

      // Double-tap detection (350ms threshold)
      if (isSameItem && timeSinceLastTap < 350) {
        event.preventDefault();
        // Select the item first
        setLocalSelectedId(itemId);
        onSelect?.(itemId);
        // Then trigger double-click
        onDoubleClick(itemId);
        // Reset to prevent triple-tap
        lastTapTime.current = 0;
        lastTapId.current = null;
      } else {
        lastTapTime.current = now;
        lastTapId.current = itemId;
      }
    };

    const container = containerRef.current;
    container.addEventListener('touchend', handleTouchEnd, { passive: false });

    return () => {
      container.removeEventListener('touchend', handleTouchEnd);
    };
  }, [onDoubleClick, onSelect]);

  const announcements: Announcements = {
    onDragStart({ active }) {
      return `Picked up ${active.id}.`;
    },
    onDragMove({ active, over }) {
      return getMovementAnnouncement('onDragMove', active.id, over?.id);
    },
    onDragOver({ active, over }) {
      return getMovementAnnouncement('onDragOver', active.id, over?.id);
    },
    onDragEnd({ active, over }) {
      return getMovementAnnouncement('onDragEnd', active.id, over?.id);
    },
    onDragCancel({ active }) {
      return `Moving was cancelled. ${active.id} was dropped in its original position.`;
    },
  };

  // Always wrap with DndContext, but disable sensors when onDrop is not provided
  return (
    <DndContext
      accessibility={{ announcements }}
      sensors={sensors}
      collisionDetection={closestCenter}
      measuring={measuring}
      onDragStart={handleDragStart}
      onDragMove={handleDragMove}
      onDragOver={handleDragOver}
      onDragEnd={handleDragEnd}
      onDragCancel={handleDragCancel}
    >
      <div
        ref={containerRef}
        className={`sortable-tree-wrapper ${isDark ? 'dark-theme' : 'light-theme'}`}
        style={{
          opacity: isReady ? 1 : 0,
          transition: 'opacity 0.5s ease-in',
        }}
      >
        {headerLabel && (
          <div className="sortable-tree-header">
            <div className="sortable-tree-header-text">{headerLabel}</div>
          </div>
        )}
        <SortableContext
          items={sortedIds}
          strategy={verticalListSortingStrategy}
        >
          {flattenedItems.map(
            ({
              id,
              text,
              children,
              collapsed,
              depth,
              icon,
              iconColor,
            }) => {
              // Ensure icon color has sufficient contrast against background
              const adjustedIconColor = iconColor
                ? ensureIconContrast(iconColor, backgroundColor)
                : getDefaultIconColor(backgroundColor);

              return (
                <SortableTreeItem
                  key={id}
                  id={id}
                  value={text}
                  depth={id === activeId && projected ? projected.depth : depth}
                  indentationWidth={indentationWidth}
                  indicator={indicator}
                  collapsed={Boolean(collapsed && children.length)}
                  onCollapse={
                    collapsible && children.length
                      ? () => handleCollapse(id)
                      : undefined
                  }
                  onRemove={removable ? () => handleRemove(id) : undefined}
                  onSelect={() => handleSelect(id)}
                  onDoubleClick={
                    onDoubleClick ? () => onDoubleClick(id) : undefined
                  }
                  selected={id === selectedId}
                  disableDragging={!onDrop}
                  grabHandle={
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        opacity: !onDrop ? 0.5 : 1,
                      }}
                    >
                      <BudgetIcon
                        icon={icon as BudgetingIcons}
                        color={adjustedIconColor}
                      />
                    </span>
                  }
                />
              );
            },
          )}

          {/* The drag overlay with disabled drop animation to prevent opacity flash */}
          {createPortal(
            <DragOverlay dropAnimation={null}>
              {/* Overlay content removed to eliminate ghost icon */}
            </DragOverlay>,
            document.body,
          )}
        </SortableContext>
      </div>
    </DndContext>
  );

  function handleDragStart({ active: { id: activeId } }: DragStartEvent) {
    setActiveId(activeId);
    setOverId(activeId);

    // Select the item when dragging starts
    setLocalSelectedId(activeId);
    onSelect?.(activeId);

    const activeItem = flattenedItems.find(({ id }) => id === activeId);
    if (activeItem) {
      setCurrentPosition({
        parentId: activeItem.parentId,
        overId: activeId,
      });
    }

    // Prevent scrolling during drag
    document.body.style.setProperty('cursor', 'grabbing');
    document.body.style.overflow = 'hidden';
    document.body.style.touchAction = 'none';
  }

  function handleDragMove({ delta }: DragMoveEvent) {
    setOffsetLeft(delta.x);
  }

  function handleDragOver({ over }: DragOverEvent) {
    setOverId(over?.id ?? null);
  }

  function handleDragEnd({ active, over }: DragEndEvent) {
    resetState();

    if (
      !projected ||
      (projected.depth === maxLevel - 1 && activeItem?.children?.length)
    ) {
      presentToast({
        message:
          maxLevelMessage?.trim() || `Cannot move beyond ${maxLevel} levels`,
        duration: 3000,
        color: 'warning',
        buttons: [
          {
            text: 'Ok',
            // text: 'Dismiss',
            role: 'cancel',
          },
        ],
      });
      return;
    }

    // Prevent moving categories with children to a different parent
    if (
      activeItem?.children?.length &&
      projected.parentId !== activeItem.parentId
    ) {
      presentToast({
        message:
          'Cannot move a category with subcategories to a different parent. Please move or delete subcategories first.',
        duration: 3000,
        color: 'warning',
        buttons: [
          {
            text: 'Ok',
            role: 'cancel',
          },
        ],
      });
      return;
    }

    if (over) {
      const { depth, parentId } = projected;
      const clonedItems: FlattenedItem[] = JSON.parse(
        JSON.stringify(flattenTree(displayItems)),
      );
      const overIndex = clonedItems.findIndex(({ id }) => id === over.id);
      const activeIndex = clonedItems.findIndex(({ id }) => id === active.id);
      const activeTreeItem = clonedItems[activeIndex];

      clonedItems[activeIndex] = { ...activeTreeItem, depth, parentId };

      const sortedItems = arrayMove(clonedItems, activeIndex, overIndex);
      const newItems = buildTree(sortedItems);

      // Apply optimistic update immediately
      setOptimisticItems(newItems);

      onChange?.(newItems);

      // Call onDrop and handle errors by reverting optimistic update
      if (onDrop) {
        const dropResult = onDrop(
          active.id.toString(),
          parentId?.toString() ?? null,
          over.id.toString(),
          newItems,
        );

        // If onDrop returns a promise, wait for it and revert on error
        if (
          dropResult &&
          typeof dropResult === 'object' &&
          'catch' in dropResult
        ) {
          (dropResult as Promise<void>).catch((error: Error) => {
            console.error(
              '[SortableTree] Drop failed, reverting optimistic update:',
              error,
            );
            setOptimisticItems(null);
            presentToast({
              message: error.message || 'Failed to update category',
              duration: 3000,
                    color: 'danger',
            });
          });
        }
      }
    }
  }

  function handleDragCancel() {
    resetState();
  }

  function resetState() {
    setOverId(null);
    setActiveId(null);
    setOffsetLeft(0);
    setCurrentPosition(null);

    // Restore body styles
    document.body.style.setProperty('cursor', '');
    document.body.style.overflow = '';
    document.body.style.touchAction = '';
  }

  function handleRemove(id: UniqueIdentifier) {
    const newItems = removeItem(items, id);
    onChange?.(newItems);
  }

  function handleSelect(id: UniqueIdentifier) {
    setLocalSelectedId(id);
    onSelect?.(id);
  }

  function handleCollapse(id: UniqueIdentifier) {
    setCollapsedItems((prev) => ({
      ...prev,
      [id.toString()]: !prev[id.toString()],
    }));
  }

  function getMovementAnnouncement(
    eventName: string,
    activeId: UniqueIdentifier,
    overId?: UniqueIdentifier,
  ) {
    if (overId && projected) {
      if (eventName !== 'onDragEnd') {
        if (
          currentPosition &&
          projected.parentId === currentPosition.parentId &&
          overId === currentPosition.overId
        ) {
          return;
        } else {
          setCurrentPosition({
            parentId: projected.parentId,
            overId,
          });
        }
      }

      const clonedItems: FlattenedItem[] = JSON.parse(
        JSON.stringify(flattenTree(displayItems)),
      );
      const overIndex = clonedItems.findIndex(({ id }) => id === overId);
      const activeIndex = clonedItems.findIndex(({ id }) => id === activeId);
      const sortedItems = arrayMove(clonedItems, activeIndex, overIndex);

      const previousItem = sortedItems[overIndex - 1];

      let announcement;
      const movedVerb = eventName === 'onDragEnd' ? 'dropped' : 'moved';
      const nestedVerb = eventName === 'onDragEnd' ? 'dropped' : 'nested';

      if (!previousItem) {
        const nextItem = sortedItems[overIndex + 1];
        announcement = `${activeId} was ${movedVerb} before ${nextItem.text}.`;
      } else {
        if (projected.depth > previousItem.depth) {
          announcement = `${activeId} was ${nestedVerb} under ${previousItem.text}.`;
        } else {
          let previousSibling: FlattenedItem | undefined = previousItem;
          while (previousSibling && projected.depth < previousSibling.depth) {
            const parentId: UniqueIdentifier | null = previousSibling.parentId;
            previousSibling = sortedItems.find(({ id }) => id === parentId);
          }

          if (previousSibling) {
            announcement = `${activeId} was ${movedVerb} after ${previousSibling.text}.`;
          }
        }
      }

      return announcement;
    }

    return;
  }
}
