// Source: https://github.com/clauderic/dnd-kit/tree/master/stories/3%20-%20Examples/Tree

import React, { forwardRef, HTMLAttributes, ReactNode } from 'react';
import classNames from 'classnames';

import { Action, Handle, Remove } from '../Item/components';
import './TreeItem.scss';
import clsx from 'clsx';
import { isTouchDevice } from '@/core/utils/DeviceUtils';

export interface Props extends Omit<HTMLAttributes<HTMLLIElement>, 'id'> {
  childCount?: number;
  clone?: boolean;
  collapsed?: boolean;
  depth: number;
  disableInteraction?: boolean;
  disableSelection?: boolean;
  disableDragging?: boolean;
  ghost?: boolean;
  handleProps?: any;
  indicator?: boolean;
  indentationWidth: number;
  value: string;
  onCollapse?(): void;
  onRemove?(): void;
  onSelect?(): void;
  onDoubleClick?(): void;
  selected?: boolean;
  wrapperRef?(node: HTMLLIElement): void;
  grabHandle?: ReactNode;
}

 
export const TreeItem = forwardRef<HTMLDivElement, Props>(
  (
    {
      childCount,
      clone,
      depth,
      disableSelection,
      disableInteraction,
      disableDragging,
      ghost,
      handleProps,
      indentationWidth,
      indicator,
      collapsed,
      onCollapse,
      onRemove,
      onSelect,
      onDoubleClick,
      selected,
      style,
      value,
      wrapperRef,
      grabHandle,
      ...props
    },
    ref,
  ) => {
    return (
      <li
        className={classNames(
          'tree-wrapper',
          clone && 'clone',
          ghost && 'ghost',
          indicator && 'indicator',
          disableSelection && 'disable-selection',
          disableInteraction && 'disable-interaction',
        )}
        ref={wrapperRef}
        style={
          {
            '--spacing': `${indentationWidth * depth}px`,
          } as React.CSSProperties
        }
        {...props}
      >
        <div
          className={clsx('tree-item', selected && 'selected')}
          ref={ref}
          style={style}
          onClick={onSelect}
          onDoubleClick={
            // Only enable double-click on non-touch devices (desktop)
            // On mobile, double-tap triggers iOS zoom - users should use select + edit icon instead
            onDoubleClick && !isTouchDevice() ? onDoubleClick : undefined
          }
        >
          <Handle {...handleProps} grabHandle={grabHandle} disableDragging={disableDragging} />
          {onCollapse && (
            <Action
              onClick={onCollapse}
              className={classNames('collapse', collapsed && 'collapsed')}
            >
              {collapseIcon}
            </Action>
          )}
          <span className="text">{value}</span>
          {!clone && onRemove && <Remove onClick={onRemove} />}
          {clone && childCount && childCount > 1 ? (
            <span className="count">{childCount}</span>
          ) : null}
        </div>
      </li>
    );
  },
);

const collapseIcon = (
  <svg width="10" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 70 41">
    <path
      fill="currentColor"
      d="M30.76 39.2402C31.885 40.3638 33.41 40.995 35 40.995C36.59 40.995 38.115 40.3638 39.24 39.2402L68.24 10.2402C69.2998 9.10284 69.8768 7.59846 69.8494 6.04406C69.822 4.48965 69.1923 3.00657 68.093 1.90726C66.9937 0.807959 65.5106 0.178263 63.9562 0.150837C62.4018 0.123411 60.8974 0.700397 59.76 1.76024L35 26.5102L10.24 1.76024C9.10259 0.700397 7.59822 0.123411 6.04381 0.150837C4.4894 0.178263 3.00632 0.807959 1.90702 1.90726C0.807714 3.00657 0.178019 4.48965 0.150593 6.04406C0.123167 7.59846 0.700153 9.10284 1.75999 10.2402L30.76 39.2402Z"
    />
  </svg>
);
