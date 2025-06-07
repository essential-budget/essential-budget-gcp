// Source: https://github.com/clauderic/dnd-kit/tree/master/stories/3%20-%20Examples/Tree
import { forwardRef } from 'react';

import { Action, ActionProps } from '../Action';

// eslint-disable-next-line react/display-name
export const Handle = forwardRef<HTMLButtonElement, ActionProps>(
  (props, ref) => {
    const { grabHandle, ...restProps } = props;

    return (
      <Action
        ref={ref}
        cursor="grab"
        data-cypress="draggable-handle"
        {...restProps}
      >
        {grabHandle ?? (
          <svg viewBox="0 0 20 20" width="12">
            <path d="M7 2a2 2 0 1 0 .001 4.001A2 2 0 0 0 7 2zm0 6a2 2 0 1 0 .001 4.001A2 2 0 0 0 7 8zm0 6a2 2 0 1 0 .001 4.001A2 2 0 0 0 7 14zm6-8a2 2 0 1 0-.001-4.001A2 2 0 0 0 13 6zm0 2a2 2 0 1 0 .001 4.001A2 2 0 0 0 13 8zm0 6a2 2 0 1 0 .001 4.001A2 2 0 0 0 13 14z"></path>
          </svg>
        )}
      </Action>
    );
  },
);
