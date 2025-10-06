import React, {
  useMemo,
  useCallback,
  useRef,
  useImperativeHandle,
  forwardRef,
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
} from '@my-eb-app/shared/types/budget-tracker';
import { NumberUtils } from '@/core/utils/NumberUtils';
import { IonIcon, IonBadge } from '@ionic/react';
import { checkmark } from 'ionicons/icons';
import { parseItemName } from '@/utils/itemNameUtils';
import { DateUtils } from '@/core/utils/DateUtils';

interface PlannerCalendarProps {
  events: GridItemEvent[];
  selectedItemEvent?: ItemEvent;
  onSelect: (event: ItemEvent | null) => void;
  onDoubleClick: () => void;
  onReorder?: (eventId: string, targetDate: Date, insertAfterEventId: string | null) => void | Promise<void>;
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
  };
}

const PlannerCalendar = forwardRef<PlannerCalendarRef, PlannerCalendarProps>(
  (
    {
      events,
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
    const calendarRef = useRef<FullCalendar>(null);
    const draggedEventRef = useRef<ItemEvent | null>(null);
    const draggedHarnessRef = useRef<HTMLElement | null>(null);
    const cleanupDragRef = useRef<(() => void) | null>(null);
    const dropTargetDateRef = useRef<Date | null>(null);
    const dropInsertIndexRef = useRef<number>(0);
    const dropInsertAfterEventIdRef = useRef<string | null>(null); // Event ID to insert after (null = insert at start)

    // Local state for events - allows optimistic updates without waiting for props
    const [localEvents, setLocalEvents] = React.useState<GridItemEvent[]>(events);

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
          }
        }, 100);
      }
    }, [onTitleChange]);

    // Sync local events when props change (backend has responded)
    React.useEffect(() => {
      setLocalEvents(events);
    }, [events]);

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
    // Convert GridItemEvents to FullCalendar events
    const calendarEvents = useMemo((): CalendarEvent[] => {
      // Keep track of the original index in the events array
      const calEvents: CalendarEvent[] = [];

      localEvents.forEach((event, originalIndex) => {
        // Skip header events
        if ('header' in event && event.header === true) {
          return;
        }

        const itemEvent = event as ItemEvent;
        // Check if this is income based on category type
        const isIncome = itemEvent.item?.category?.typ === 'I';
        const amount = Math.abs(itemEvent.amt);

        // Use category colors if available, otherwise fallback to default colors
        const categoryBg = itemEvent.item?.category?.bg;
        const categoryClr = itemEvent.item?.category?.clr;

        // Fallback colors: green for income, blue for expenses
        const defaultBg = isIncome ? '#10b981' : '#3b82f6';
        const defaultClr = '#ffffff';

        const color = categoryBg || defaultBg;
        const textColor = categoryClr || defaultClr;
        const borderColor =
          itemEvent.id === selectedItemEvent?.id ? '#fbbf24' : color;

        // Convert Timestamp to Date
        const payOn = DateUtils.toDateAtNoonUTC(itemEvent.payOn);

        const calEvent: CalendarEvent = {
          id: itemEvent.id,
          title: `${NumberUtils.formatCurrency(itemEvent.amt, currency)} - ${itemEvent.displayName}`,
          start: payOn,
          allDay: true, // Treat as all-day events since we don't have specific times
          color: color,
          borderColor: borderColor,
          textColor: textColor,
          order: itemEvent.sort, // Use the sort value for FullCalendar's eventOrder
          extendedProps: {
            originalEvent: itemEvent,
            originalIndex: originalIndex, // Store the index from the events array
            amount: amount,
            isIncome: isIncome,
            isPaid: itemEvent.sts === ItemEventStatus.Paid,
            categoryName: itemEvent.item?.category?.nm,
            accountName: itemEvent.item?.account?.nm,
          },
        };

        calEvents.push(calEvent);
      });

      // Sort by date first, then by order (sort value) within each date
      calEvents.sort((a, b) => {
        const dateCompare = a.start.getTime() - b.start.getTime();
        if (dateCompare !== 0) return dateCompare;
        return a.order - b.order; // Sort by order within same date
      });

      console.log('!!! CREATED CALENDAR EVENTS:', JSON.stringify(
        calEvents
          .filter(e => e.start.toISOString().split('T')[0] === '2025-10-10') // Only events on Oct 10
          .map(e => ({
            id: e.id.split('-').slice(0, 2).join('-'), // Shorten ID
            title: e.title.substring(0, 20),
            order: e.order,
          }))
      ));

      return calEvents;
    }, [localEvents, currency, selectedItemEvent]);

    // Debug: Log when calendarEvents changes (this triggers FullCalendar re-render)
    React.useEffect(() => {
      console.log('🟣 [RENDER] calendarEvents changed, FullCalendar will re-render');
      console.log('🟣 [RENDER] Checking gap state at render time');
      const gaps = document.querySelectorAll('.fc-daygrid-event-harness.fc-event-shift-down');
      console.log('🟣 [RENDER] Gaps at render time:', gaps.length);
      if (gaps.length > 0) {
        gaps.forEach((gap, idx) => {
          const harness = gap as HTMLElement;
          console.log(`🟣 [RENDER] Gap ${idx}: marginTop=${harness.style.marginTop}, marginBottom=${harness.style.marginBottom}`);
        });
      }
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
      const { isIncome, amount, originalEvent, isPaid } =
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
              <div style={{ display: 'flex' }}>
                {/* Green dot for income events */}
                {isIncome && (
                  <div
                    style={{
                      width: '7px',
                      height: '7px',
                      border: '0.5px solid #606060',
                      borderRadius: '50%',
                      backgroundColor: 'var(--ion-color-success)',
                      marginRight: '6px',
                      marginTop: '5px',
                      flexShrink: 0,
                    }}
                  />
                )}
                <div className="fc-event-amount">
                  {isIncome ? '+' : ''}
                  {formattedAmount}
                </div>
              </div>
              <div className="fc-event-title">
                <span>{name}</span>
                {number && (
                  <IonBadge
                    className="planner-badge"
                    style={{
                      marginLeft: '6px',
                      fontSize: '0.75em',
                      padding: '2px 6px',
                      verticalAlign: 'middle',
                    }}
                  >
                    {number}
                  </IonBadge>
                )}
              </div>
            </div>
          </div>
          {isPaid && (
            <IonIcon
              icon={checkmark}
              style={{
                flexShrink: 0,
                marginLeft: '4px',
                fontSize: '14px',
                color: textColor,
              }}
            />
          )}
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

      // Get the dragged event's height for creating proper gap
      const draggedElement = info.el as HTMLElement;
      const draggedHeight = draggedElement.offsetHeight;

      // Store the dragged harness to exclude it from animations
      const draggedHarness = draggedElement.closest('.fc-daygrid-event-harness') as HTMLElement;
      draggedHarnessRef.current = draggedHarness;

      // Collapse the dragged element to remove the gap
      if (draggedHarness) {
        const computedStyle = window.getComputedStyle(draggedHarness);
        draggedHarness.dataset.originalHeight = computedStyle.height;
        draggedHarness.dataset.originalMarginTop = computedStyle.marginTop;
        draggedHarness.dataset.originalMarginBottom = computedStyle.marginBottom;
        draggedHarness.dataset.originalOpacity = computedStyle.opacity;

        // Collapse to zero height to remove the gap
        draggedHarness.style.setProperty('height', '0', 'important');
        draggedHarness.style.setProperty('margin-top', '0', 'important');
        draggedHarness.style.setProperty('margin-bottom', '0', 'important');
        draggedHarness.style.setProperty('overflow', 'hidden', 'important');
        draggedHarness.style.setProperty('opacity', '0', 'important');
      }

      // Get the original index of the dragged harness in its container (day cell or popover)
      const dayCell = draggedElement.closest('.fc-daygrid-day') as HTMLElement;
      const popoverBody = draggedElement.closest('.fc-popover-body') as HTMLElement;
      const containerEl = popoverBody || dayCell;

      const allHarnessesInOriginDay = Array.from(containerEl.querySelectorAll('.fc-daygrid-event-harness:not(.fc-daygrid-event-harness-abs)')) as HTMLElement[];
      const draggedOriginalIndex = allHarnessesInOriginDay.indexOf(draggedHarness);

      // Track last insertion state to prevent unnecessary updates
      let lastDayCell: HTMLElement | null = null;
      let lastInsertIndex = -1;
      let isDragging = true;

      // Add global mouse move listener to track position and animate events
      const handleMouseMove = (e: MouseEvent) => {
        // Early exit if not dragging
        if (!isDragging) return;
        // Update mirror position
        const mirror = document.querySelector('.fc-event-dragging.fc-event-mirror') as HTMLElement;
        if (mirror) {
          mirror.style.left = `${e.clientX}px`;
          mirror.style.top = `${e.clientY}px`;
          mirror.style.transform = 'translate(-50%, -50%)';
          mirror.style.position = 'fixed';
        }

        // Find which container (day cell or popover) the mouse is over
        const elementsUnderCursor = document.elementsFromPoint(e.clientX, e.clientY);
        const dayCell = elementsUnderCursor.find(el => el.classList.contains('fc-daygrid-day')) as HTMLElement;
        const popoverBody = elementsUnderCursor.find(el => el.classList.contains('fc-popover-body')) as HTMLElement;
        const dropContainer = popoverBody || dayCell;


        // If we moved to a different container, clear all animations globally
        if (dropContainer !== lastDayCell) {
          // Remove highlight from previous container
          document.querySelectorAll('.fc-day-drop-target, .fc-popover-drop-target').forEach(el => {
            el.classList.remove('fc-day-drop-target', 'fc-popover-drop-target');
          });

          document.querySelectorAll('.fc-daygrid-event-harness.fc-event-shift-down').forEach(el => {
            const harness = el as HTMLElement;
            if (harness.dataset.originalMarginTop) {
              harness.style.setProperty('margin-top', harness.dataset.originalMarginTop, 'important');
              delete harness.dataset.originalMarginTop;
            }
            if (harness.dataset.originalMarginBottom) {
              harness.style.setProperty('margin-bottom', harness.dataset.originalMarginBottom, 'important');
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

        if (dropContainer) {
          // Get all event harnesses in this container (not the hidden ones)
          const allHarnesses = Array.from(dropContainer.querySelectorAll('.fc-daygrid-event-harness:not(.fc-daygrid-event-harness-abs)')) as HTMLElement[];

          // Filter out the dragged harness by direct reference
          const harnesses = allHarnesses.filter(harness => harness !== draggedHarnessRef.current);

          // Log all harnesses for debugging (only when container changes to avoid spam)
          if (dropContainer !== lastDayCell) {
            console.log('!!! HARNESSES IN CONTAINER:', JSON.stringify(harnesses.map((h, idx) => {
              const fcEventEl = h?.querySelector('.fc-event') as HTMLElement;
              const fcSeg = (fcEventEl as any)?.fcSeg;
              const fcEvent = fcSeg?.eventRange?.def;
              return {
                index: idx,
                eventId: fcEvent?.publicId,
                title: fcEventEl?.textContent?.trim(),
                order: fcEvent?.extendedProps?.originalEvent?.sort,
                fullOrder: fcEvent?.ui?.order,
              };
            })));
          }

          if (harnesses.length > 0) {
            // Calculate insertion index based on mouse Y position with hysteresis
            const containerRect = dropContainer.getBoundingClientRect();
            const relativeY = e.clientY - containerRect.top;

            let insertIndex = harnesses.length; // Default to end

            // Find which harness the mouse is over - use middle of harness as threshold for stability
            for (let i = 0; i < harnesses.length; i++) {
              const harness = harnesses[i];
              const harnessRect = harness.getBoundingClientRect();
              // Use the middle of the harness as the threshold point
              const harnessMiddle = harnessRect.top - containerRect.top + (harnessRect.height / 2);

              if (relativeY < harnessMiddle) {
                insertIndex = i;
                break;
              }
            }

            // Check if we're dragging within the same container (day or popover)
            const draggedHarnessInThisContainer = allHarnesses.includes(draggedHarnessRef.current!);

            // Calculate the target position in the full array context
            // When dragging within the same container, we need to account for the dragged item's original position
            let targetPositionInFullArray = insertIndex;
            if (draggedHarnessInThisContainer && insertIndex > draggedOriginalIndex) {
              // If inserting after the original position, account for the removed item
              targetPositionInFullArray = insertIndex + 1;
            }

            // Store the target date and insertion index for use in drop handler
            // For popovers, get date from the first event; for day cells, use data-date attribute
            let dateAttr: string | undefined;
            if (popoverBody) {
              // Get date from the first event in the popover
              const firstEvent = harnesses[0]?.querySelector('.fc-event') as HTMLElement;
              const fcSeg = (firstEvent as any)?.fcSeg;
              const eventStart = fcSeg?.eventRange?.range?.start;
              if (eventStart) {
                dateAttr = eventStart.toISOString().split('T')[0]; // YYYY-MM-DD format
              }
            } else {
              dateAttr = dayCell?.dataset.date;
            }

            if (dateAttr) {
              const [yearStr, monthStr, dayOfMonthStr] = dateAttr.split('-');
              const year = parseInt(yearStr, 10);
              const month = parseInt(monthStr, 10) - 1;
              const dayOfMonth = parseInt(dayOfMonthStr, 10);
              dropTargetDateRef.current = DateUtils.toDateAtNoonUTC(new Date(year, month, dayOfMonth));

              // Store the event ID to insert after (or null if inserting at start)
              if (insertIndex === 0) {
                dropInsertAfterEventIdRef.current = null; // Insert at start
                console.log('!!! INSERT AT START (insertIndex === 0)');
              } else {
                // Get the event at insertIndex - 1 (the event we're inserting after)
                const insertAfterHarness = harnesses[insertIndex - 1];

                // Try multiple ways to find the event element and get its ID
                let insertAfterEventId: string | null = null;

                // Method 1: Look for fc-event element and try common ID attributes
                const fcEventEl = insertAfterHarness?.querySelector('.fc-event') as HTMLElement;
                if (fcEventEl) {
                  // FullCalendar stores the event ID in the element's fcSeg property
                  const fcSeg = (fcEventEl as any).fcSeg;
                  if (fcSeg?.eventRange?.def?.publicId) {
                    insertAfterEventId = fcSeg.eventRange.def.publicId;
                  }
                }

                console.log('!!! INSERT AFTER:', JSON.stringify({
                  insertIndex,
                  harnessIndex: insertIndex - 1,
                  extractedEventId: insertAfterEventId,
                  harnessTitle: fcEventEl?.textContent?.trim(),
                }));

                dropInsertAfterEventIdRef.current = insertAfterEventId;
              }

            } else {
              console.warn('No data-date attribute found on dayCell');
            }

            // Only update if insertion index changed
            if (insertIndex !== lastInsertIndex) {
              lastInsertIndex = insertIndex;

              console.log('!!! MARGIN UPDATE:', JSON.stringify({
                insertIndex,
                harnessCount: harnesses.length,
                draggedInThisContainer: draggedHarnessInThisContainer,
                targetPosInFullArray: targetPositionInFullArray,
                draggedOriginalIndex,
              }));

              // First, reset ALL harnesses in this container to original state
              harnesses.forEach((harness) => {
                if (harness.dataset.originalMarginTop) {
                  harness.style.setProperty('margin-top', harness.dataset.originalMarginTop, 'important');
                  delete harness.dataset.originalMarginTop;
                }
                if (harness.dataset.originalMarginBottom) {
                  harness.style.setProperty('margin-bottom', harness.dataset.originalMarginBottom, 'important');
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
                  console.log('!!! APPLY margin-top to first harness (index 0)');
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
                console.log(`!!! APPLY margin-bottom to last harness (index ${lastIndex})`);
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
                console.log(`!!! APPLY margin-bottom to harness (index ${eventBeforeIndex})`);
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
        console.log('🔴 [CLEANUP] Starting cleanup');
        isDragging = false;
        document.removeEventListener('mousemove', handleMouseMove);

        // Remove drop target highlight
        document.querySelectorAll('.fc-day-drop-target').forEach(el => {
          el.classList.remove('fc-day-drop-target');
        });

        // Remove all gap margin animations IMMEDIATELY
        // This must happen BEFORE the optimistic update triggers a re-render
        // Otherwise FullCalendar will render the event below the gap
        const gapsToClean = document.querySelectorAll('.fc-daygrid-event-harness.fc-event-shift-down');
        console.log('🔴 [CLEANUP] Found', gapsToClean.length, 'gaps to clean');

        gapsToClean.forEach((el, idx) => {
          const harness = el as HTMLElement;
          const beforeMarginTop = harness.style.marginTop;
          const beforeMarginBottom = harness.style.marginBottom;

          // CRITICAL: Disable CSS transitions before removing margins
          // Otherwise the 0.2s margin transition causes the event to appear below the gap and slide up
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

          // Re-enable transitions after a frame (margins are now set)
          requestAnimationFrame(() => {
            harness.style.removeProperty('transition');
          });

          console.log(`🔴 [CLEANUP] Gap ${idx}: ${beforeMarginTop}/${beforeMarginBottom} → ${harness.style.marginTop}/${harness.style.marginBottom}`);
        });

        console.log('🔴 [CLEANUP] Cleanup complete');

        // DON'T restore the dragged harness opacity
        // It stays invisible (opacity: 0) until React re-renders with the correct position
        // This prevents showing the event in the old position during the transition
      };

      cleanupDragRef.current = cleanup;
    }, []);

    // Handle event drop - reorder the event
    const handleEventDrop = useCallback(
      async (info: EventDropArg) => {
        console.log('🟠 [DROP] FullCalendar eventDrop fired');
        console.log('!!! DROP:', JSON.stringify({
          event: info.event.title,
          fcDate: info.event.start?.toISOString(),
          trackedDate: dropTargetDateRef.current?.toISOString(),
          insertAfter: dropInsertAfterEventIdRef.current,
        }));

        // DON'T call info.revert() - it causes flicker
        // DON'T try to hide elements - FullCalendar manages its own DOM
        // Instead: Our optimistic update will override FullCalendar's state immediately
        // FullCalendar will re-render based on our events prop with the correct sort order

        if (!onReorder) {
          console.error('!!! [PlannerCalendar] No onReorder handler provided');
          return;
        }

        // Get the event from the drop info
        const originalEvent = info.event.extendedProps
          .originalEvent as ItemEvent;

        if (!originalEvent) {
          console.error('No original event found in drop info');
          return;
        }

        // Use the date we tracked during mousemove - this is where we showed the visual animation
        // This is more accurate than FullCalendar's drop date, especially when dropping below
        // the last event where the margin-bottom creates visual space but mouse might be in next cell
        let normalizedDate = dropTargetDateRef.current;
        let insertAfterEventId = dropInsertAfterEventIdRef.current;

        // Get FullCalendar's drop date for comparison
        const fcDate = info.event.start ? DateUtils.toDateAtNoonUTC(info.event.start) : null;

        // Only use FullCalendar's date if we didn't track a date during mousemove
        // The mousemove tracking is more accurate because it shows where we displayed the gap animation
        if (!normalizedDate) {
          // Fall back to FullCalendar's drop date
          if (!info.event.start) {
            console.error('!!! No target date available from FullCalendar or mousemove tracking');
            return;
          }
          normalizedDate = DateUtils.toDateAtNoonUTC(info.event.start);
          console.log('!!! FALLBACK TO FC DATE:', normalizedDate.toISOString());
        } else if (fcDate && normalizedDate.getTime() !== fcDate.getTime()) {
          // Log when dates differ but trust our mousemove tracking
          console.log('!!! DATES DIFFER (trusting mousemove):', JSON.stringify({
            tracked: normalizedDate.toISOString(),
            fc: fcDate.toISOString(),
          }));
        }

        // Always validate insertAfterEventId is on the target date
        // (mousemove might have tracked wrong date or event from different date)
        const eventsOnTargetDate = calendarEvents
          .filter(e => {
            const eventDate = DateUtils.toDateAtNoonUTC(e.start);
            return eventDate.getTime() === normalizedDate!.getTime() && e.id !== originalEvent.id;
          })
          .sort((a, b) => a.order - b.order);

        console.log('!!! VALIDATE INSERT POSITION:', JSON.stringify({
          originalInsertAfter: insertAfterEventId,
          eventsOnTargetCount: eventsOnTargetDate.length,
          eventsOnTarget: eventsOnTargetDate.map(e => e.id.split('-').slice(0,2).join('-')),
        }));

        // Validate insertAfterEventId is on the target date
        // null is valid (means insert at start)
        if (insertAfterEventId !== null) {
          const isValidInsertAfter = eventsOnTargetDate.some(e => e.id === insertAfterEventId);

          if (!isValidInsertAfter) {
            // insertAfterEventId is not valid for target date, insert at end by default
            if (eventsOnTargetDate.length > 0) {
              insertAfterEventId = eventsOnTargetDate[eventsOnTargetDate.length - 1].id;
              console.log('!!! CORRECTED TO END:', insertAfterEventId.split('-').slice(0,2).join('-'));
            } else {
              insertAfterEventId = null; // Target date has no events, will insert at start
              console.log('!!! NO EVENTS ON TARGET, INSERT AT START');
            }
          } else {
            console.log('!!! INSERT AFTER IS VALID');
          }
        } else {
          console.log('!!! INSERT AT START (null is valid)');
        }

        // CRITICAL: Clean up gap margins BEFORE optimistic update
        // This ensures FullCalendar renders the event in the correct position (not below the gap)
        console.log('🔵 [DROP] BEFORE cleanup - checking gap state');
        const gapsBeforeCleanup = document.querySelectorAll('.fc-daygrid-event-harness.fc-event-shift-down');
        console.log('🔵 [DROP] Gaps before cleanup:', gapsBeforeCleanup.length);

        if (cleanupDragRef.current) {
          cleanupDragRef.current();
          cleanupDragRef.current = null;
        }

        const gapsAfterCleanup = document.querySelectorAll('.fc-daygrid-event-harness.fc-event-shift-down');
        console.log('🔵 [DROP] Gaps after cleanup:', gapsAfterCleanup.length);
        console.log('🔵 [DROP] Calling setLocalEvents with flushSync (forces IMMEDIATE React re-render)');

        // CRITICAL: Use flushSync to force React to update SYNCHRONOUSLY
        // This ensures FullCalendar re-renders with correct data BEFORE it can show stale state
        flushSync(() => {
          setLocalEvents(prevEvents => {
          console.log('🟢 [DROP] Inside setLocalEvents callback');
          // Update the dragged event's date
          const newEvents = prevEvents.map(e => {
            if ('header' in e && e.header === true) return e;
            const itemEvent = e as ItemEvent;

            if (itemEvent.id === originalEvent.id) {
              return {
                ...itemEvent,
                payOn: normalizedDate,
              };
            }
            return itemEvent;
          });

          // Get events on the target date (including dragged event)
          const allEventsOnTargetDate = newEvents.filter(e => {
            if ('header' in e && e.header === true) return false;
            const itemEvent = e as ItemEvent;
            const eventDate = DateUtils.toDateAtNoonUTC(itemEvent.payOn);
            return eventDate.getTime() === normalizedDate.getTime();
          }) as ItemEvent[];

          // Sort by current sort order
          allEventsOnTargetDate.sort((a, b) => a.sort - b.sort);

          // Remove dragged event from list for calculation
          const eventsExcludingDragged = allEventsOnTargetDate.filter(e => e.id !== originalEvent.id);

          // Calculate new sort value using same logic as backend
          let newSort: number;

          if (eventsExcludingDragged.length === 0) {
            // No other events on this date - use 1.0 as default
            newSort = 1.0;
          } else if (insertAfterEventId === null) {
            // Insert at start (before all events)
            newSort = eventsExcludingDragged[0].sort - 1.0;
          } else {
            // Find the event to insert after
            const insertAfterIndex = eventsExcludingDragged.findIndex(e => e.id === insertAfterEventId);

            if (insertAfterIndex === -1) {
              // Event not found - insert at end as fallback
              const lastEvent = eventsExcludingDragged[eventsExcludingDragged.length - 1];
              newSort = lastEvent.sort + 1.0;
            } else if (insertAfterIndex === eventsExcludingDragged.length - 1) {
              // Inserting after the last event
              const lastEvent = eventsExcludingDragged[insertAfterIndex];
              newSort = lastEvent.sort + 1.0;
            } else {
              // Insert between two events - use midpoint
              const prevEvent = eventsExcludingDragged[insertAfterIndex];
              const nextEvent = eventsExcludingDragged[insertAfterIndex + 1];

              if (!nextEvent) {
                // Defensive check
                newSort = prevEvent.sort + 1.0;
              } else {
                newSort = (prevEvent.sort + nextEvent.sort) / 2;
              }
            }
          }

          // Return updated events with new sort value for dragged event only
          const finalEvents = newEvents.map(e => {
            if ('header' in e && e.header === true) return e;
            const itemEvent = e as ItemEvent;

            if (itemEvent.id === originalEvent.id) {
              return {
                ...itemEvent,
                sort: newSort,
              };
            }
            return itemEvent;
          });
          console.log('🟢 [DROP] Returning updated events from setLocalEvents, newSort:', newSort);
          return finalEvents;
          });
        });

        console.log('🔵 [DROP] flushSync completed - React has rendered synchronously');

        // Clean up the force-hidden class after React renders
        requestAnimationFrame(() => {
          if (draggedHarnessRef.current) {
            console.log('🟠 [DROP] Removing force-hidden class after React render');
            draggedHarnessRef.current.classList.remove('force-hidden-harness');
            draggedHarnessRef.current.style.removeProperty('visibility');
            // Keep opacity: 0 for now - FullCalendar will handle it when it re-renders
          }
        });

        try {
          // Call the reorder handler with the target date and event ID to insert after
          // The optimistic update above provides immediate visual feedback
          // When the backend responds with updated events, the effect below will clear the optimistic state
          await onReorder(originalEvent.id, normalizedDate, insertAfterEventId);

          // Clear the dragged event reference and drop state
          draggedEventRef.current = null;
          dropTargetDateRef.current = null;
          dropInsertIndexRef.current = 0;
          dropInsertAfterEventIdRef.current = null;
        } catch (error) {
          console.error('Error during reorder:', error);
          // On error, revert to original events from props
          setLocalEvents(events);
        }
      },
      [onReorder, calendarEvents, events],
    );

    // Handle drag stop - cleanup and handle same-date reordering
    const handleEventDragStop = useCallback(async (info: any) => {
      console.log('!!! DRAG STOP:', JSON.stringify({
        event: info.event.title,
        fcDate: info.event.start?.toISOString(),
        trackedDate: dropTargetDateRef.current?.toISOString(),
        insertAfter: dropInsertAfterEventIdRef.current,
      }));

      const originalEvent = info.event.extendedProps.originalEvent as ItemEvent;
      const originalDate = DateUtils.toDateAtNoonUTC(originalEvent.payOn);
      const trackedDate = dropTargetDateRef.current;

      // Check if we tracked a valid drop target during mousemove
      if (trackedDate) {
        const isSameDate = originalDate.getTime() === trackedDate.getTime();

        if (isSameDate) {
        // Same-date drag - eventDrop won't fire, so handle it here
        const insertAfterEventId = dropInsertAfterEventIdRef.current;
        console.log('!!! SAME-DATE DRAG:', JSON.stringify({
          event: originalEvent.displayName,
          date: trackedDate.toISOString(),
          insertAfter: insertAfterEventId,
        }));

        if (onReorder) {
          // CRITICAL: Clean up gap margins BEFORE optimistic update
          // This ensures FullCalendar renders the event in the correct position (not below the gap)
          if (cleanupDragRef.current) {
            cleanupDragRef.current();
            cleanupDragRef.current = null;
          }

          // CRITICAL: For same-date drags, restore the collapsed harness dimensions
          // Otherwise FullCalendar can't properly render the event at its new position
          if (draggedHarnessRef.current && draggedHarnessRef.current.parentElement) {
            console.log('🔵 [DRAG STOP] Restoring dragged harness for same-date reorder');
            const harness = draggedHarnessRef.current;

            // Restore dimensions (but keep transition disabled for instant change)
            harness.style.setProperty('transition', 'none', 'important');

            if (harness.dataset.originalHeight) {
              harness.style.setProperty('height', harness.dataset.originalHeight, 'important');
              delete harness.dataset.originalHeight;
            }
            if (harness.dataset.originalMarginTop) {
              harness.style.setProperty('margin-top', harness.dataset.originalMarginTop, 'important');
              delete harness.dataset.originalMarginTop;
            }
            if (harness.dataset.originalMarginBottom) {
              harness.style.setProperty('margin-bottom', harness.dataset.originalMarginBottom, 'important');
              delete harness.dataset.originalMarginBottom;
            }
            harness.style.removeProperty('overflow');
            harness.style.removeProperty('opacity');

            // Re-enable transitions after a frame
            requestAnimationFrame(() => {
              harness.style.removeProperty('transition');
            });
          }

          // Apply optimistic update with flushSync for immediate synchronous render
          flushSync(() => {
            setLocalEvents(prevEvents => {
            // Get all events on the target date (including dragged event since same date)
            const allEventsOnTargetDate = prevEvents.filter(e => {
              if ('header' in e && e.header === true) return false;
              const itemEvent = e as ItemEvent;
              const eventDate = DateUtils.toDateAtNoonUTC(itemEvent.payOn);
              return eventDate.getTime() === trackedDate.getTime();
            }) as ItemEvent[];

            // Sort by current sort order
            allEventsOnTargetDate.sort((a, b) => a.sort - b.sort);

            // Remove dragged event from list for calculation
            const eventsExcludingDragged = allEventsOnTargetDate.filter(e => e.id !== originalEvent.id);

            // Calculate new sort value using same logic as backend
            let newSort: number;

            if (eventsExcludingDragged.length === 0) {
              // No other events on this date - use 1.0 as default
              newSort = 1.0;
            } else if (insertAfterEventId === null) {
              // Insert at start (before all events)
              newSort = eventsExcludingDragged[0].sort - 1.0;
            } else {
              // Find the event to insert after
              const insertAfterIndex = eventsExcludingDragged.findIndex(e => e.id === insertAfterEventId);

              if (insertAfterIndex === -1) {
                // Event not found - insert at end as fallback
                const lastEvent = eventsExcludingDragged[eventsExcludingDragged.length - 1];
                newSort = lastEvent.sort + 1.0;
              } else if (insertAfterIndex === eventsExcludingDragged.length - 1) {
                // Inserting after the last event
                const lastEvent = eventsExcludingDragged[insertAfterIndex];
                newSort = lastEvent.sort + 1.0;
              } else {
                // Insert between two events - use midpoint
                const prevEvent = eventsExcludingDragged[insertAfterIndex];
                const nextEvent = eventsExcludingDragged[insertAfterIndex + 1];

                if (!nextEvent) {
                  // Defensive check
                  newSort = prevEvent.sort + 1.0;
                } else {
                  newSort = (prevEvent.sort + nextEvent.sort) / 2;
                }
              }
            }

            // Return updated events with new sort value for dragged event only
            return prevEvents.map(e => {
              if ('header' in e && e.header === true) return e;
              const itemEvent = e as ItemEvent;

              if (itemEvent.id === originalEvent.id) {
                return {
                  ...itemEvent,
                  sort: newSort,
                };
              }
              return itemEvent;
            });
            });
          });

          try {
            await onReorder(originalEvent.id, trackedDate, insertAfterEventId);
          } catch (error) {
            console.error('Error during same-date reorder:', error);
            // On error, revert to original events from props
            setLocalEvents(events);
          }
        }
      } else {
        // Different-date drag where eventDrop didn't fire
        // This happens when dragging upward/downward between vertically aligned dates
        // FullCalendar doesn't always register the drop, but we tracked it in mousemove
        console.log('!!! CROSS-DATE DRAG (no eventDrop):', JSON.stringify({
          event: originalEvent.displayName,
          from: originalDate.toISOString(),
          to: trackedDate.toISOString(),
          insertAfter: dropInsertAfterEventIdRef.current,
        }));

        // Trigger handleEventDrop manually with a synthetic event
        if (onReorder) {
          await handleEventDrop({
            event: info.event,
            oldEvent: info.event,
            delta: { years: 0, months: 0, days: 0, milliseconds: 0 },
            revert: () => {}, // no-op since we handle revert ourselves
            view: info.view,
          } as any);
        }
      }
    }

      draggedEventRef.current = null;
      draggedHarnessRef.current = null;

      // Clean up if not already done (e.g., if drag was cancelled)
      if (cleanupDragRef.current) {
        cleanupDragRef.current();
        cleanupDragRef.current = null;
      }
    }, [onReorder, events, handleEventDrop]);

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
      <div className="planner-calendar">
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
          editable={true}
          droppable={true}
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
            },
            dayGridWeek: {
              dayMaxEvents: 30,
              moreLinkClick: handleMoreLinkClick,
            },
            dayGridDay: {
              dayMaxEvents: false,
            },
          }}
        />
      </div>
    );
  },
);

PlannerCalendar.displayName = 'PlannerCalendar';

export default PlannerCalendar;
