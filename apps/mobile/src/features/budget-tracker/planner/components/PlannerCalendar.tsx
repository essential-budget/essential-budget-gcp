import React, {
  useMemo,
  useCallback,
  useRef,
  useImperativeHandle,
  forwardRef,
  useState,
} from 'react';
import { flushSync } from 'react-dom';
import FullCalendar from '@fullcalendar/react';
import dayGridPlugin from '@fullcalendar/daygrid';
import interactionPlugin from '@fullcalendar/interaction';
import type {
  EventClickArg,
  EventContentArg,
  DatesSetArg,
  EventDropArg,
} from '@fullcalendar/core';
import {
  GridItemEvent,
  ItemEvent,
  ItemEventStatus,
  Category,
} from '@my-eb-app/shared/types/budget-tracker';
import { NumberUtils } from '@/core/utils/NumberUtils';
import { IonBadge } from '@ionic/react';
import { checkmarkOutline } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import { parseItemName } from '@/utils/itemNameUtils';
import {
  DateUtils,
  getCategoryColor,
  isLightBackground,
  type CategoryForColor,
} from '@my-eb-app/shared';
import { useTheme } from '@/core/contexts/ThemeContext';

interface PlannerCalendarProps {
  events: GridItemEvent[];
  categories: Category[];
  selectedItemEvent?: ItemEvent;
  onSelect: (event: ItemEvent | null) => void;
  onDoubleClick: () => void;
  onReorder?: (
    eventId: string,
    targetDate: Date,
    insertAfterEventId: string | null,
  ) => void | Promise<void>;
  currency: string;
  onTitleChange?: (title: string) => void;
  hideTitle?: boolean;
  maxEventsPerDay?: number | null;
}

export interface PlannerCalendarRef {
  gotoDate: (date: Date) => void;
  next: () => void;
  prev: () => void;
  today: () => void;
  changeView: (viewName: string) => void;
  getCurrentView: () => string;
}

interface CalendarEvent {
  id: string;
  title: string;
  start: Date;
  allDay: boolean;
  color: string;
  borderColor: string;
  textColor: string;
  order: number; // Sort order for FullCalendar's eventOrder
  extendedProps: {
    originalEvent: ItemEvent;
    originalIndex: number;
    amount: number;
    isIncome: boolean;
    isPaid: boolean;
    categoryName?: string;
    accountName?: string;
    periodDays?: number; // Number of days in period for tracking items
  };
}

const PlannerCalendar = forwardRef<PlannerCalendarRef, PlannerCalendarProps>(
  (
    {
      events,
      categories,
      selectedItemEvent,
      onSelect,
      onDoubleClick,
      onReorder,
      currency,
      onTitleChange,
      hideTitle = false,
      maxEventsPerDay = 5,
    },
    ref,
  ) => {
    const { palette, backgroundColor } = useTheme();
    const calendarRef = useRef<FullCalendar>(null);
    const draggedEventRef = useRef<ItemEvent | null>(null);
    const draggedHarnessRef = useRef<HTMLElement | null>(null);
    const cleanupDragRef = useRef<(() => void) | null>(null);
    const dropTargetDateRef = useRef<Date | null>(null);
    const dropInsertAfterEventIdRef = useRef<string | null>(null); // Event ID to insert after (null = insert at start)
    const dropHandledRef = useRef<boolean>(false); // Prevent duplicate onReorder calls
    const optimisticUpdateTimeRef = useRef<number>(0); // Timestamp of last optimistic update
    const edgeScrollIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null); // For edge scroll auto-repeat
    const [isCalendarReady, setIsCalendarReady] = React.useState(false);

    // Local state for immediate optimistic updates
    // This prevents the "revert flash" when FullCalendar snaps back to the events prop
    const [localEvents, setLocalEvents] = useState<GridItemEvent[]>(events);

    // Sync local state from props when props change
    // Skip for 500ms after an optimistic update to prevent overwriting it
    React.useEffect(() => {
      const timeSinceOptimisticUpdate = Date.now() - optimisticUpdateTimeRef.current;
      if (timeSinceOptimisticUpdate < 500) {
        // Skip sync - we recently did an optimistic update
        return;
      }
      setLocalEvents(events);
    }, [events]);

    // Set initial title when calendar mounts or view changes
    React.useEffect(() => {
      if (onTitleChange && calendarRef.current) {
        // Small delay to ensure calendar is fully rendered
        setTimeout(() => {
          if (calendarRef.current) {
            const calendarApi = calendarRef.current.getApi();
            const title = calendarApi.view.title;
            console.log('PlannerCalendar - Initial title:', title);
            if (title) {
              onTitleChange(title);
            }
            // Mark calendar as ready for fade-in
            setIsCalendarReady(true);
          }
        }, 100);
      } else if (calendarRef.current) {
        // No title change handler, but calendar is still ready
        setTimeout(() => {
          setIsCalendarReady(true);
        }, 100);
      }
    }, [onTitleChange]);

    // Expose methods to parent component
    useImperativeHandle(
      ref,
      () => ({
        gotoDate: (date: Date) => {
          if (calendarRef.current) {
            const calendarApi = calendarRef.current.getApi();
            calendarApi.gotoDate(date);
          }
        },
        next: () => {
          if (calendarRef.current) {
            const calendarApi = calendarRef.current.getApi();
            calendarApi.next();
            // Update title after navigation
            if (onTitleChange) {
              const title = calendarApi.view.title;
              onTitleChange(title);
            }
          }
        },
        prev: () => {
          if (calendarRef.current) {
            const calendarApi = calendarRef.current.getApi();
            calendarApi.prev();
            // Update title after navigation
            if (onTitleChange) {
              const title = calendarApi.view.title;
              onTitleChange(title);
            }
          }
        },
        today: () => {
          if (calendarRef.current) {
            const calendarApi = calendarRef.current.getApi();
            calendarApi.today();
            // Update title after navigation
            if (onTitleChange) {
              const title = calendarApi.view.title;
              onTitleChange(title);
            }
          }
        },
        changeView: (viewName: string) => {
          if (calendarRef.current) {
            const calendarApi = calendarRef.current.getApi();
            calendarApi.changeView(viewName);
            // Update title after view change
            setTimeout(() => {
              if (calendarRef.current && onTitleChange) {
                const title = calendarRef.current.getApi().view.title;
                onTitleChange(title);
              }
            }, 50);
          }
        },
        getCurrentView: () => {
          if (calendarRef.current) {
            const calendarApi = calendarRef.current.getApi();
            return calendarApi.view.type;
          }
          return 'dayGridMonth';
        },
      }),
      [onTitleChange],
    );
    // Convert categories to CategoryForColor format for color resolution
    const categoriesForColor = useMemo(
      () =>
        categories.map((c) => ({
          id: c.id,
          typ: c.typ,
          sort: c.sort,
          par: c.par,
        })) as (CategoryForColor & { id: string })[],
      [categories],
    );

    // Convert GridItemEvents to FullCalendar events
    // Uses localEvents for immediate optimistic updates
    const calendarEvents = useMemo((): CalendarEvent[] => {
      // Keep track of the original index in the events array
      const calEvents: CalendarEvent[] = [];
      const context = { palette, backgroundColor };

      localEvents.forEach((event, originalIndex) => {
        // Skip header events
        if ('header' in event && event.header === true) {
          return;
        }

        const itemEvent = event as ItemEvent;
        // Check if this is income based on category type
        const isIncome = itemEvent.item?.category?.typ === 'I';
        const amount = Math.abs(itemEvent.amt);

        // Get dynamic color from theme palette
        const category = itemEvent.item?.category;
        let color = palette.pal[0]; // Default fallback
        if (category) {
          const categoryForColor: CategoryForColor & { id: string } = {
            id: category.id,
            typ: category.typ,
            sort: category.sort,
            ...(category.par !== undefined && { par: category.par }),
          };
          color = getCategoryColor(
            categoryForColor,
            categoriesForColor,
            context,
          );
        }

        // Calculate text color based on background luminance for accessibility
        const textColor = isLightBackground(color) ? '#000000' : '#ffffff';
        const borderColor =
          itemEvent.id === selectedItemEvent?.id ? '#fbbf24' : color;

        // Convert Timestamp to Date
        const payOn = DateUtils.toDateAtNoon(itemEvent.payOn);

        // Calculate period days for tracking items
        let periodDays: number | undefined;
        if (itemEvent.periodStart && itemEvent.periodEnd) {
          const startDate = DateUtils.toDateAtNoon(new Date(itemEvent.periodStart));
          const endDate = DateUtils.toDateAtNoon(new Date(itemEvent.periodEnd));
          periodDays = Math.round((endDate.getTime() - startDate.getTime()) / (1000 * 60 * 60 * 24)) + 1;
        }

        const calEvent: CalendarEvent = {
          id: itemEvent.id,
          title: `${NumberUtils.formatCurrency(itemEvent.amt, currency)} - ${itemEvent.displayName}`,
          start: payOn,
          allDay: true, // Treat as all-day events since we don't have specific times
          color: color,
          borderColor: borderColor,
          textColor: textColor,
          order: originalIndex, // Use original array index to preserve ItemEventCalculator's sort order
          extendedProps: {
            originalEvent: itemEvent,
            originalIndex: originalIndex, // Store the index from the events array
            amount: amount,
            isIncome: isIncome,
            isPaid: itemEvent.sts === ItemEventStatus.Paid,
            categoryName: itemEvent.item?.category?.nm,
            accountName: itemEvent.item?.account?.nm,
            periodDays,
          },
        };

        calEvents.push(calEvent);
      });

      // Events are already sorted correctly in localEvents (by date, then by category type/sort)
      // Just ensure stable order by sorting within date using originalIndex to preserve source order
      calEvents.sort((a, b) => {
        const dateCompare = a.start.getTime() - b.start.getTime();
        if (dateCompare !== 0) return dateCompare;
        // Preserve the original order from the events array within same date
        return a.extendedProps.originalIndex - b.extendedProps.originalIndex;
      });

      // console.log('!!! CREATED CALENDAR EVENTS:', JSON.stringify(
      //   calEvents
      //     .filter(e => e.start.toISOString().split('T')[0] === '2025-10-10') // Only events on Oct 10
      //     .map(e => ({
      //       id: e.id.split('-').slice(0, 2).join('-'), // Shorten ID
      //       title: e.title.substring(0, 20),
      //       order: e.order,
      //     }))
      // ));

      return calEvents;
    }, [localEvents, currency, selectedItemEvent, categoriesForColor, palette, backgroundColor]);

    // When calendarEvents changes, clean up any stale drag state immediately
    // This handles the case where FullCalendar reuses the same harness element
    // after a same-day reorder
    React.useLayoutEffect(() => {
      // Reset any harnesses that still have collapsed styling
      // Do this synchronously before the browser paints
      // Look for harnesses with our data attribute markers
      const styledHarnesses = document.querySelectorAll(
        '.fc-daygrid-event-harness[data-original-height]',
      );
      styledHarnesses.forEach((el) => {
        const harness = el as HTMLElement;
        // Remove inline styles entirely - let CSS/FullCalendar handle sizing
        // Don't restore to "original" values as the harness may be at a different position
        harness.style.removeProperty('height');
        harness.style.removeProperty('margin-top');
        harness.style.removeProperty('margin-bottom');
        harness.style.removeProperty('overflow');
        // Clean up data attributes
        delete harness.dataset.originalHeight;
        delete harness.dataset.originalMarginTop;
        delete harness.dataset.originalMarginBottom;
      });
    }, [calendarEvents]);

    // Handle event click (selection)
    const handleEventClick = useCallback(
      (clickInfo: EventClickArg) => {
        const originalEvent = clickInfo.event.extendedProps
          .originalEvent as ItemEvent;
        onSelect(originalEvent);

        // Check if this is a double-click
        const lastClick = (window as any).__lastCalendarClick;
        const now = Date.now();

        if (
          lastClick &&
          lastClick.id === originalEvent.id &&
          now - lastClick.time < 500
        ) {
          onDoubleClick();
          delete (window as any).__lastCalendarClick;
        } else {
          (window as any).__lastCalendarClick = {
            id: originalEvent.id,
            time: now,
          };
        }
      },
      [onSelect, onDoubleClick],
    );

    // Custom event rendering
    const renderEventContent = (eventInfo: EventContentArg) => {
      const { isIncome, amount, originalEvent, isPaid, periodDays } =
        eventInfo.event.extendedProps;
      const formattedAmount = NumberUtils.formatCurrency(amount, currency);
      const { name, number } = parseItemName(originalEvent.displayName);
      const textColor = eventInfo.event.textColor || '#ffffff';

      return (
        <div
          className="fc-event-content"
          style={{
            position: 'relative',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            width: '100%',
            color: textColor,
          }}
        >
          <div
            style={{
              flex: 1,
              minWidth: 0,
              display: 'flex',
              alignItems: 'flex-start',
            }}
          >
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="fc-event-amount">
                {isIncome ? '+' : ''}
                {formattedAmount}
              </div>
              <div className="fc-event-title">
                <span>{name}</span>
              </div>
            </div>
          </div>
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'flex-end',
              gap: '0.125rem',
              marginLeft: '0.25rem',
              flexShrink: 0,
            }}
          >
            {periodDays && periodDays > 1 && (
              <span
                className="planner-days-indicator"
                style={{
                  fontSize: '0.6em',
                  padding: '0.05rem 0.25rem',
                  borderRadius: '0.25rem',
                  backgroundColor: 'transparent',
                  border: `1px solid ${textColor}`,
                  color: textColor,
                  fontWeight: 500,
                  lineHeight: 1.2,
                }}
              >
                {periodDays}d
              </span>
            )}
            {number && (
              <IonBadge
                className="planner-badge"
                style={{
                  fontSize: '0.65em',
                  padding: '0.1rem 0.3rem',
                }}
              >
                {number}
              </IonBadge>
            )}
            {isPaid && (
              <Icon
                ionIcon={checkmarkOutline}
                style={{
                  fontSize: '0.75rem',
                  color: textColor,
                }}
              />
            )}
          </div>
        </div>
      );
    };

    // Handle date navigation
    const handleDatesSet = useCallback(
      (dateInfo: DatesSetArg) => {
        // Extract and emit the calendar title
        if (onTitleChange && calendarRef.current) {
          const calendarApi = calendarRef.current.getApi();
          const title = calendarApi.view.title;
          console.log('PlannerCalendar - handleDatesSet title:', title);
          onTitleChange(title);
        }
        // Could be used to store view preferences
        console.log(
          'Calendar view changed:',
          dateInfo.view.type,
          dateInfo.start,
          dateInfo.end,
        );
      },
      [onTitleChange],
    );

    // Handle drag start - store the dragged event and track mouse position
    const handleEventDragStart = useCallback((info: any) => {
      // Clean up any existing drag state first (in case of rapid drags)
      if (cleanupDragRef.current) {
        cleanupDragRef.current();
        cleanupDragRef.current = null;
      }

      const originalEvent = info.event.extendedProps.originalEvent as ItemEvent;
      draggedEventRef.current = originalEvent;
      dropHandledRef.current = false; // Reset for new drag operation

      const draggedElement = info.el as HTMLElement;
      const draggedHeight = draggedElement.offsetHeight;

      // Store the dragged harness to exclude it from gap calculations
      const draggedHarness = draggedElement.closest(
        '.fc-daygrid-event-harness',
      ) as HTMLElement;
      draggedHarnessRef.current = draggedHarness;

      // Collapse the dragged element to remove it from the layout
      // This allows the gap indicator to work correctly
      // Note: We don't set opacity because with height:0 it's already invisible,
      // and avoiding opacity changes prevents flash when restoring
      if (draggedHarness) {
        const computedStyle = window.getComputedStyle(draggedHarness);
        draggedHarness.dataset.originalHeight = computedStyle.height;
        draggedHarness.dataset.originalMarginTop = computedStyle.marginTop;
        draggedHarness.dataset.originalMarginBottom = computedStyle.marginBottom;

        // Collapse to zero height to remove from layout
        draggedHarness.style.setProperty('height', '0', 'important');
        draggedHarness.style.setProperty('margin-top', '0', 'important');
        draggedHarness.style.setProperty('margin-bottom', '0', 'important');
        draggedHarness.style.setProperty('overflow', 'hidden', 'important');
      }

      // Track last insertion state to prevent unnecessary updates
      let lastDayCell: HTMLElement | null = null;
      let lastInsertIndex = -1;
      let isDragging = true;

      // Edge scroll configuration
      const EDGE_SCROLL_THRESHOLD = 50; // pixels from edge
      const EDGE_SCROLL_INTERVAL = 500; // ms between scrolls
      let lastEdgeScrollTime = 0;

      // Add global mouse move listener to track position and animate events
      const handleMouseMove = (e: MouseEvent) => {
        // Early exit if not dragging
        if (!isDragging) return;

        // Edge scroll detection - trigger calendar navigation when near screen edges
        const calendarEl = document.querySelector('.planner-calendar') as HTMLElement | null;
        if (calendarEl) {
          const calendarRect = calendarEl.getBoundingClientRect();
          const now = Date.now();

          // Check if near left or right edge of calendar
          const nearLeftEdge = e.clientX < calendarRect.left + EDGE_SCROLL_THRESHOLD;
          const nearRightEdge = e.clientX > calendarRect.right - EDGE_SCROLL_THRESHOLD;

          if ((nearLeftEdge || nearRightEdge) && now - lastEdgeScrollTime > EDGE_SCROLL_INTERVAL) {
            lastEdgeScrollTime = now;

            // Clear any existing scroll interval
            if (edgeScrollIntervalRef.current) {
              clearInterval(edgeScrollIntervalRef.current);
              edgeScrollIntervalRef.current = null;
            }

            // Trigger immediate scroll
            if (nearLeftEdge && calendarRef.current) {
              calendarRef.current.getApi().prev();
              if (onTitleChange) {
                onTitleChange(calendarRef.current.getApi().view.title);
              }
            } else if (nearRightEdge && calendarRef.current) {
              calendarRef.current.getApi().next();
              if (onTitleChange) {
                onTitleChange(calendarRef.current.getApi().view.title);
              }
            }

            // Set up interval for continued scrolling while at edge
            edgeScrollIntervalRef.current = setInterval(() => {
              if (!isDragging) {
                if (edgeScrollIntervalRef.current) {
                  clearInterval(edgeScrollIntervalRef.current);
                  edgeScrollIntervalRef.current = null;
                }
                return;
              }

              if (nearLeftEdge && calendarRef.current) {
                calendarRef.current.getApi().prev();
                if (onTitleChange) {
                  onTitleChange(calendarRef.current.getApi().view.title);
                }
              } else if (nearRightEdge && calendarRef.current) {
                calendarRef.current.getApi().next();
                if (onTitleChange) {
                  onTitleChange(calendarRef.current.getApi().view.title);
                }
              }
            }, EDGE_SCROLL_INTERVAL);
          } else if (!nearLeftEdge && !nearRightEdge && edgeScrollIntervalRef.current) {
            // Clear interval when moving away from edge
            clearInterval(edgeScrollIntervalRef.current);
            edgeScrollIntervalRef.current = null;
          }
        }

        // Find FullCalendar's native drop target by looking for the highlight element
        // FullCalendar adds a highlight div inside the target day cell
        const fcHighlight = document.querySelector('.fc-highlight') as HTMLElement;
        let dropContainer: HTMLElement | null = null;
        let dayCell: HTMLElement | null = null;
        let popoverBody: HTMLElement | null = null;

        if (fcHighlight) {
          // Find the day cell that contains the highlight
          dayCell = fcHighlight.closest('.fc-daygrid-day') as HTMLElement;
          dropContainer = dayCell;
        }

        // Fallback to mouse position if no highlight found (e.g., in popovers)
        if (!dropContainer) {
          const elementsUnderCursor = document.elementsFromPoint(
            e.clientX,
            e.clientY,
          );
          dayCell = elementsUnderCursor.find((el) =>
            el.classList.contains('fc-daygrid-day'),
          ) as HTMLElement;
          popoverBody = elementsUnderCursor.find((el) =>
            el.classList.contains('fc-popover-body'),
          ) as HTMLElement;
          dropContainer = popoverBody || dayCell;
        }

        // If we moved to a different container, clean up previous and update highlight
        if (dropContainer !== lastDayCell) {
          // Remove highlight from previous container
          document
            .querySelectorAll('.fc-day-drop-target, .fc-popover-drop-target')
            .forEach((el) => {
              el.classList.remove(
                'fc-day-drop-target',
                'fc-popover-drop-target',
              );
            });

          // CRITICAL: Reset all gap margins globally when changing containers
          // Without this, gaps accumulate when dragging between days
          document
            .querySelectorAll('.fc-daygrid-event-harness.fc-event-shift-down')
            .forEach((el) => {
              const harness = el as HTMLElement;
              if (harness.dataset.originalMarginTop) {
                harness.style.setProperty(
                  'margin-top',
                  harness.dataset.originalMarginTop,
                  'important',
                );
                delete harness.dataset.originalMarginTop;
              }
              if (harness.dataset.originalMarginBottom) {
                harness.style.setProperty(
                  'margin-bottom',
                  harness.dataset.originalMarginBottom,
                  'important',
                );
                delete harness.dataset.originalMarginBottom;
              }
              harness.classList.remove('fc-event-shift-down');
            });

          // Add highlight to new container
          if (dropContainer) {
            if (popoverBody) {
              popoverBody.classList.add('fc-popover-drop-target');
            } else if (dayCell) {
              dayCell.classList.add('fc-day-drop-target');
            }
          }

          lastDayCell = dropContainer;
          lastInsertIndex = -1;
        }

        if (!dropContainer) {
          // Mouse is not over any valid day cell - log this for debugging
          // This can happen when mouse is in gaps between days or outside calendar
          console.log('>>> MOUSE NOT OVER VALID CONTAINER');
        }

        if (dropContainer) {
          // Get all event harnesses in this container (not the hidden ones)
          const allHarnesses = Array.from(
            dropContainer.querySelectorAll(
              '.fc-daygrid-event-harness:not(.fc-daygrid-event-harness-abs)',
            ),
          ) as HTMLElement[];

          // Filter out the dragged harness by direct reference
          const harnesses = allHarnesses.filter(
            (harness) => harness !== draggedHarnessRef.current,
          );

          // ALWAYS update the target date when over a valid container, even if empty
          // This fixes the bug where dragging to an empty day wouldn't update the target date
          let dateAttr: string | undefined;
          if (popoverBody) {
            // Get date from the first event in the popover
            const firstEvent = harnesses[0]?.querySelector(
              '.fc-event',
            ) as HTMLElement;
            const fcSeg = (firstEvent as any)?.fcSeg;
            const eventStart = fcSeg?.eventRange?.range?.start;
            if (eventStart) {
              dateAttr = eventStart.toISOString().split('T')[0];
            }
          } else {
            dateAttr = dayCell?.dataset.date;
          }

          if (dateAttr) {
            const [yearStr, monthStr, dayOfMonthStr] = dateAttr.split('-');
            const year = parseInt(yearStr, 10);
            const month = parseInt(monthStr, 10) - 1;
            const dayOfMonth = parseInt(dayOfMonthStr, 10);
            const newTargetDate = DateUtils.toDateAtNoon(
              new Date(year, month, dayOfMonth),
            );

            // Log when target date changes
            if (!dropTargetDateRef.current || dropTargetDateRef.current.getTime() !== newTargetDate.getTime()) {
              console.log('>>> TARGET DATE CHANGED:', {
                from: dropTargetDateRef.current?.toISOString(),
                to: newTargetDate.toISOString(),
                dateAttr,
                harnessCount: harnesses.length,
              });
            }

            dropTargetDateRef.current = newTargetDate;
          }

          // Log all harnesses for debugging (only when container changes to avoid spam)
          if (dropContainer !== lastDayCell) {
            console.log(
              '>>> CONTAINER CHANGED:',
              JSON.stringify({
                dateAttr,
                harnessCount: harnesses.length,
                harnesses: harnesses.map((h, idx) => {
                  const fcEventEl = h?.querySelector(
                    '.fc-event',
                  ) as HTMLElement;
                  const fcSeg = (fcEventEl as any)?.fcSeg;
                  const fcEvent = fcSeg?.eventRange?.def;
                  return {
                    index: idx,
                    eventId: fcEvent?.publicId,
                    title: fcEventEl?.textContent?.trim().substring(0, 30),
                  };
                }),
              }),
            );
          }

          if (harnesses.length === 0) {
            // Empty day - insert at start
            dropInsertAfterEventIdRef.current = null;
            console.log('>>> EMPTY DAY - insert at start, date:', dateAttr);
          } else {
            // Calculate insertion index based on mouse Y position with hysteresis
            const containerRect = dropContainer.getBoundingClientRect();
            const relativeY = e.clientY - containerRect.top;

            let insertIndex = harnesses.length; // Default to end

            // Find which harness the mouse is over - use middle of harness as threshold for stability
            for (let i = 0; i < harnesses.length; i++) {
              const harness = harnesses[i];
              const harnessRect = harness.getBoundingClientRect();
              // Use the middle of the harness as the threshold point
              const harnessMiddle =
                harnessRect.top - containerRect.top + harnessRect.height / 2;

              if (relativeY < harnessMiddle) {
                insertIndex = i;
                break;
              }
            }

            // Store the event ID to insert after (or null if inserting at start)
            if (insertIndex === 0) {
              dropInsertAfterEventIdRef.current = null; // Insert at start
            } else {
              // Get the event at insertIndex - 1 (the event we're inserting after)
              const insertAfterHarness = harnesses[insertIndex - 1];

              // Try multiple ways to find the event element and get its ID
              let insertAfterEventId: string | null = null;

              // Method 1: Look for fc-event element and try common ID attributes
              const fcEventEl = insertAfterHarness?.querySelector(
                '.fc-event',
              ) as HTMLElement;
              if (fcEventEl) {
                // FullCalendar stores the event ID in the element's fcSeg property
                const fcSeg = (fcEventEl as any).fcSeg;
                if (fcSeg?.eventRange?.def?.publicId) {
                  insertAfterEventId = fcSeg.eventRange.def.publicId;
                }
              }

              console.log(
                '>>> INSERT AFTER:',
                JSON.stringify({
                  insertIndex,
                  harnessIndex: insertIndex - 1,
                  extractedEventId: insertAfterEventId,
                  harnessTitle: fcEventEl?.textContent?.trim(),
                }),
              );

              dropInsertAfterEventIdRef.current = insertAfterEventId;
            }

            // Only update gap visuals if insertion index changed
            if (insertIndex !== lastInsertIndex) {
              lastInsertIndex = insertIndex;

              // First, reset ALL harnesses in this container to original state
              harnesses.forEach((harness) => {
                if (harness.dataset.originalMarginTop) {
                  harness.style.setProperty(
                    'margin-top',
                    harness.dataset.originalMarginTop,
                    'important',
                  );
                  delete harness.dataset.originalMarginTop;
                }
                if (harness.dataset.originalMarginBottom) {
                  harness.style.setProperty(
                    'margin-bottom',
                    harness.dataset.originalMarginBottom,
                    'important',
                  );
                  delete harness.dataset.originalMarginBottom;
                }
                harness.classList.remove('fc-event-shift-down');
              });

              // Apply margin to create a single gap at the insertion point
              const gapSize = draggedHeight + 4; // 4px extra margin

              if (insertIndex === 0) {
                // Inserting at the very start - add margin-top to the first event
                if (harnesses.length > 0) {
                  const firstHarness = harnesses[0];
                  const computedStyle = window.getComputedStyle(firstHarness);
                  firstHarness.dataset.originalMarginTop = computedStyle.marginTop;
                  const currentMargin = parseFloat(firstHarness.dataset.originalMarginTop) || 0;
                  const newMargin = currentMargin + gapSize;
                  firstHarness.style.setProperty('margin-top', `${newMargin}px`, 'important');
                  firstHarness.classList.add('fc-event-shift-down');
                }
              } else if (insertIndex === harnesses.length) {
                // Inserting at the end - add margin-bottom to the last event
                const lastIndex = harnesses.length - 1;
                const lastHarness = harnesses[lastIndex];
                const computedStyle = window.getComputedStyle(lastHarness);
                lastHarness.dataset.originalMarginBottom = computedStyle.marginBottom;
                const currentMargin = parseFloat(lastHarness.dataset.originalMarginBottom) || 0;
                const newMargin = currentMargin + gapSize;
                lastHarness.style.setProperty('margin-bottom', `${newMargin}px`, 'important');
                lastHarness.classList.add('fc-event-shift-down');
              } else {
                // Inserting in the middle - add margin-bottom to the event before the insertion point
                const eventBeforeIndex = insertIndex - 1;
                const eventBefore = harnesses[eventBeforeIndex];
                const computedStyle = window.getComputedStyle(eventBefore);
                eventBefore.dataset.originalMarginBottom = computedStyle.marginBottom;
                const currentMargin = parseFloat(eventBefore.dataset.originalMarginBottom) || 0;
                const newMargin = currentMargin + gapSize;
                eventBefore.style.setProperty('margin-bottom', `${newMargin}px`, 'important');
                eventBefore.classList.add('fc-event-shift-down');
              }
            }
          }
        }
      };

      document.addEventListener('mousemove', handleMouseMove);

      // Store cleanup function in ref so it can be called from drop or drag stop
      const cleanup = () => {
        isDragging = false;
        document.removeEventListener('mousemove', handleMouseMove);

        // Clear edge scroll interval
        if (edgeScrollIntervalRef.current) {
          clearInterval(edgeScrollIntervalRef.current);
          edgeScrollIntervalRef.current = null;
        }

        // Remove drop target highlight
        document.querySelectorAll('.fc-day-drop-target').forEach((el) => {
          el.classList.remove('fc-day-drop-target');
        });
        document.querySelectorAll('.fc-popover-drop-target').forEach((el) => {
          el.classList.remove('fc-popover-drop-target');
        });

        // Remove all gap margins
        document
          .querySelectorAll('.fc-daygrid-event-harness.fc-event-shift-down')
          .forEach((el) => {
            const harness = el as HTMLElement;
            harness.style.setProperty('transition', 'none', 'important');
            if (harness.dataset.originalMarginTop) {
              harness.style.setProperty('margin-top', harness.dataset.originalMarginTop, 'important');
              delete harness.dataset.originalMarginTop;
            }
            if (harness.dataset.originalMarginBottom) {
              harness.style.setProperty('margin-bottom', harness.dataset.originalMarginBottom, 'important');
              delete harness.dataset.originalMarginBottom;
            }
            harness.classList.remove('fc-event-shift-down');
            requestAnimationFrame(() => {
              harness.style.removeProperty('transition');
            });
          });
      };

      cleanupDragRef.current = cleanup;
    }, []);

    // Shared reorder logic - used by both eventDrop and eventDragStop
    // Uses flushSync to update local state immediately, preventing FullCalendar's revert flash
    const performReorder = useCallback(
      async (
        originalEvent: ItemEvent,
        targetDate: Date,
        insertAfterEventId: string | null,
      ) => {
        // Clean up gap margins and drop highlights
        if (cleanupDragRef.current) {
          cleanupDragRef.current();
          cleanupDragRef.current = null;
        }

        // Don't restore the collapsed harness - flushSync will cause React to re-render
        // immediately with the new position, replacing the DOM element

        // Calculate the new sort value locally for immediate optimistic update
        const targetDateNoon = DateUtils.toDateAtNoon(targetDate);
        const eventsOnTargetDate = localEvents
          .filter((e): e is ItemEvent => {
            if ('header' in e && e.header === true) return false;
            const eventDate = DateUtils.toDateAtNoon((e as ItemEvent).payOn);
            return eventDate.getTime() === targetDateNoon.getTime() && (e as ItemEvent).id !== originalEvent.id;
          })
          .sort((a, b) => a.sort - b.sort);

        let newSort: number;
        if (insertAfterEventId === null) {
          // Insert at start
          const firstEvent = eventsOnTargetDate[0];
          newSort = firstEvent ? firstEvent.sort - 10 : 0;
        } else {
          // Insert after the specified event
          const insertAfterIndex = eventsOnTargetDate.findIndex(e => e.id === insertAfterEventId);
          if (insertAfterIndex === -1) {
            // Fallback: insert at end
            const lastEvent = eventsOnTargetDate[eventsOnTargetDate.length - 1];
            newSort = lastEvent ? lastEvent.sort + 10 : 0;
          } else {
            const insertAfterEvent = eventsOnTargetDate[insertAfterIndex];
            const nextEvent = eventsOnTargetDate[insertAfterIndex + 1];
            if (nextEvent) {
              // Insert between
              newSort = (insertAfterEvent.sort + nextEvent.sort) / 2;
            } else {
              // Insert at end
              newSort = insertAfterEvent.sort + 10;
            }
          }
        }

        // Mark timestamp to skip syncing from props for a short window
        optimisticUpdateTimeRef.current = Date.now();

        // Update local state immediately with flushSync to prevent revert flash
        // This forces React to re-render synchronously before FullCalendar reverts
        flushSync(() => {
          setLocalEvents(prev => {
            return prev.map(e => {
              if ('header' in e && e.header === true) return e;
              const itemEvent = e as ItemEvent;
              if (itemEvent.id === originalEvent.id) {
                return {
                  ...itemEvent,
                  sort: newSort,
                  payOn: targetDate,
                };
              }
              return e;
            });
          });
        });

        // Don't restore harnesses here - let useLayoutEffect handle it after FullCalendar updates
        draggedHarnessRef.current = null;

        // Call onReorder - service handles the persistent state update
        try {
          if (onReorder) {
            await onReorder(originalEvent.id, targetDate, insertAfterEventId);
          }
        } catch (error) {
          console.error('Error during reorder:', error);
          // Revert optimistic update on error by syncing from events prop
          setLocalEvents(events);
        } finally {
          draggedEventRef.current = null;
          dropTargetDateRef.current = null;
          dropInsertAfterEventIdRef.current = null;
        }
      },
      [onReorder, localEvents, events],
    );

    // Handle event drop - reorder the event
    const handleEventDrop = useCallback(
      async (info: EventDropArg) => {
        console.log('>>> EVENT DROP fired');

        // Check if drag was already handled by handleEventDragStop (for same-date drags)
        if (dropHandledRef.current) {
          console.log('>>> EVENT DROP - already handled by dragStop, skipping');
          return;
        }

        dropHandledRef.current = true;

        if (!onReorder) return;

        const originalEvent = info.event.extendedProps
          .originalEvent as ItemEvent;
        if (!originalEvent) return;

        const fcDate = info.event.start
          ? DateUtils.toDateAtNoon(info.event.start)
          : null;
        if (!fcDate) return;

        let insertAfterEventId = dropInsertAfterEventIdRef.current;
        const trackedDate = dropTargetDateRef.current;

        console.log('>>> EVENT DROP - processing:', JSON.stringify({
          event: originalEvent.displayName,
          fcDate: fcDate.toISOString(),
          trackedDate: trackedDate?.toISOString(),
          insertAfterEventId,
        }));

        // If tracked date differs from FC date, use tracked insertAfterEventId only if dates match
        if (trackedDate && trackedDate.getTime() !== fcDate.getTime()) {
          console.log('>>> EVENT DROP - tracked date differs from FC date, resetting insertAfterEventId');
          insertAfterEventId = null;
        }

        // Validate insertAfterEventId is on the target date
        const eventsOnTargetDate = calendarEvents
          .filter((e) => {
            const eventDate = DateUtils.toDateAtNoon(e.start);
            return (
              eventDate.getTime() === fcDate.getTime() &&
              e.id !== originalEvent.id
            );
          })
          .sort((a, b) => a.order - b.order);

        if (insertAfterEventId !== null) {
          const isValid = eventsOnTargetDate.some(
            (e) => e.id === insertAfterEventId,
          );
          if (!isValid) {
            insertAfterEventId =
              eventsOnTargetDate.length > 0
                ? eventsOnTargetDate[eventsOnTargetDate.length - 1].id
                : null;
            console.log('>>> EVENT DROP - insertAfterEventId not valid, using fallback:', insertAfterEventId);
          }
        }

        console.log('>>> EVENT DROP - calling performReorder:', JSON.stringify({
          event: originalEvent.displayName,
          targetDate: fcDate.toISOString(),
          insertAfterEventId,
        }));

        await performReorder(originalEvent, fcDate, insertAfterEventId);
      },
      [onReorder, calendarEvents, performReorder],
    );

    // Handle drag stop - cleanup and handle same-date reordering
    const handleEventDragStop = useCallback(
      async (info: any) => {
        // Check if this was a same-date drag (eventDrop won't fire for these)
        const originalEvent = info.event.extendedProps
          .originalEvent as ItemEvent;
        const originalDate = DateUtils.toDateAtNoon(originalEvent.payOn);
        const trackedDate = dropTargetDateRef.current;

        console.log(
          '>>> DRAG STOP:',
          JSON.stringify({
            event: info.event.title,
            originalDate: originalDate.toISOString(),
            trackedDate: trackedDate?.toISOString(),
            isSameDate: trackedDate ? originalDate.getTime() === trackedDate.getTime() : false,
            insertAfter: dropInsertAfterEventIdRef.current,
          }),
        );

        if (trackedDate && originalDate.getTime() === trackedDate.getTime()) {
          // Same-date drag - mark as handled to prevent eventDrop from also firing
          dropHandledRef.current = true;

          const insertAfterEventId = dropInsertAfterEventIdRef.current;
          console.log(
            '>>> SAME-DATE DRAG - calling performReorder:',
            JSON.stringify({
              event: originalEvent.displayName,
              date: trackedDate.toISOString(),
              insertAfter: insertAfterEventId,
            }),
          );

          if (onReorder) {
            await performReorder(
              originalEvent,
              trackedDate,
              insertAfterEventId,
            );
          }
        } else if (trackedDate && originalDate.getTime() !== trackedDate.getTime()) {
          // Cross-date drag - let eventDrop handle it (it has the correct date from FullCalendar)
          console.log(
            '>>> CROSS-DATE DRAG - letting eventDrop handle:',
            JSON.stringify({
              event: originalEvent.displayName,
              from: originalDate.toISOString(),
              to: trackedDate.toISOString(),
            }),
          );
          // Don't set dropHandledRef.current = true, so eventDrop will fire
        } else if (!trackedDate && draggedHarnessRef.current) {
          // Invalid drop location (e.g., between dates or outside calendar)
          // handleEventDrop won't fire, so restore the collapsed harness
          const harness = draggedHarnessRef.current;
          // Remove inline styles entirely - let CSS/FullCalendar handle sizing
          harness.style.removeProperty('height');
          harness.style.removeProperty('margin-top');
          harness.style.removeProperty('margin-bottom');
          harness.style.removeProperty('overflow');
          // Clean up data attributes
          delete harness.dataset.originalHeight;
          delete harness.dataset.originalMarginTop;
          delete harness.dataset.originalMarginBottom;
        }

        draggedEventRef.current = null;
        draggedHarnessRef.current = null;

        // Clean up if not already done (e.g., if drag was cancelled)
        if (cleanupDragRef.current) {
          cleanupDragRef.current();
          cleanupDragRef.current = null;
        }
      },
      [onReorder, performReorder],
    );

    // Handle more link click - attempt to make popover events draggable
    const handleMoreLinkClick = useCallback((info: any) => {
      console.log('More link clicked:', info);

      // Use default popover behavior but try to enhance it
      // Note: This is where we'd need to hook into the popover to make events draggable
      // Unfortunately, FullCalendar doesn't expose the popover DOM easily

      // For now, use the default popover
      return 'popover';
    }, []);

    return (
      <div
        className={`planner-calendar ${!onReorder ? 'drag-disabled' : ''}`}
        style={{
          opacity: isCalendarReady ? 1 : 0,
          transition: 'opacity 0.5s ease-in',
        }}
      >
        <FullCalendar
          ref={calendarRef}
          plugins={[dayGridPlugin, interactionPlugin]}
          initialView="dayGridMonth"
          headerToolbar={{
            left: '',
            center: hideTitle ? '' : 'title',
            right: '',
          }}
          events={calendarEvents}
          eventOrder="order" // Sort events by the order property (which uses itemEvent.sort)
          eventClick={handleEventClick}
          eventContent={renderEventContent}
          datesSet={handleDatesSet}
          editable={!!onReorder}
          eventDurationEditable={false}
          droppable={!!onReorder}
          eventClassNames={!onReorder ? 'fc-event-disabled' : ''}
          eventDragStart={handleEventDragStart}
          eventDrop={handleEventDrop}
          eventDragStop={handleEventDragStop}
          dragRevertDuration={0}
          dragScroll={false}
          fixedMirrorParent={document.body}
          height="100%"
          dayMaxEvents={maxEventsPerDay ?? false}
          moreLinkClick={handleMoreLinkClick}
          moreLinkClassNames="fc-more-link-custom"
          moreLinkContent={(args) => `+${args.num} more`}
          moreLinkHint={(eventCnt) =>
            `Show ${eventCnt} more event${eventCnt === 1 ? '' : 's'}`
          }
          eventDisplay="block"
          displayEventTime={false}
          displayEventEnd={false}
          weekends={true}
          firstDay={0}
          nowIndicator={true}
          dayHeaderFormat={{ weekday: 'short', day: 'numeric' }}
          dayPopoverFormat={{ month: 'long', day: 'numeric', year: 'numeric' }}
          views={{
            dayGridMonth: {
              dayMaxEvents: maxEventsPerDay ?? false,
              moreLinkClick: handleMoreLinkClick,
              titleFormat: { year: 'numeric', month: 'short' },
            },
            dayGridWeek: {
              dayMaxEvents: 30,
              moreLinkClick: handleMoreLinkClick,
              titleFormat: { year: 'numeric', month: 'short', day: 'numeric' },
            },
            dayGridDay: {
              dayMaxEvents: false,
              titleFormat: { year: 'numeric', month: 'short', day: 'numeric' },
            },
          }}
        />
      </div>
    );
  },
);

PlannerCalendar.displayName = 'PlannerCalendar';

export default PlannerCalendar;
