// Source: https://github.com/clauderic/dnd-kit/tree/master/stories/3%20-%20Examples/Tree
import type { MutableRefObject } from 'react';
import type { UniqueIdentifier } from '@dnd-kit/core';

export interface TreeItem {
  id: UniqueIdentifier;
  text: string;
  children: TreeItem[];
  collapsed?: boolean;
  icon?: string;
  iconColor?: string;
  iconBackgroundColor?: string;
  /** SVG content for custom icons (when icon starts with "custom:") */
  customIconSvg?: string;
}

export interface FlattenedItem extends TreeItem {
  parentId: UniqueIdentifier | null;
  depth: number;
  index: number;
}

export type SensorContext = MutableRefObject<{
  items: FlattenedItem[];
  offset: number;
}>;
