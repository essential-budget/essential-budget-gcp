import React, {
  useMemo,
  useCallback,
  useRef,
  useImperativeHandle,
  forwardRef,
} from 'react';
import FullCalendar from '@fullcalendar/react';
import dayGridPlugin from '@fullcalendar/daygrid';
import interactionPlugin from '@fullcalendar/interaction';
import type {
  EventClickArg,
  EventContentArg,
  EventDropArg,
} from '@fullcalendar/core';
import {
  GridFlowEvent,
  FlowEvent,
  FlowEventStatus,
  Category,
} from '@my-eb-app/shared/types/budget-tracker';
import { NumberUtils } from '@/core/utils/NumberUtils';
import { IonSpinner } from '@ionic/react';
import { checkmarkOutline } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import PositionBadge from '@/features/budget-tracker/components/PositionBadge';
import { parseItemName, formatBadgeText } from '@/utils/itemNameUtils';
import {
  DateUtils,
  getCategoryColor,
  isLightBackground,
  type CategoryForColor,
} from '@my-eb-app/shared';
import { useTheme } from '@/core/contexts/ThemeContext';

interface PlannerCalendarProps {
  events: GridFlowEvent[];
  categories: Category[];
  selectedFlowEvent?: FlowEvent;
  onSelect: (event: FlowEvent | null) => void;
  onDoubleClick: (flowEvent: FlowEvent) => void;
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
    originalEvent: FlowEvent;
    originalIndex: number;
    amount: number;
    strikeAmount?: boolean;
    isIncome: boolean;
    isPaid: boolean;
    categoryName?: string;
    accountName?: string;
    periodDays?: number; // Number of days in period for tracking flows
  };
}

const PlannerCalendar = forwardRef<PlannerCalendarRef, PlannerCalendarProps>(
  (
    {
      events,
      categories,
      selectedFlowEvent,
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
    const draggedEventRef = useRef<FlowEvent | null>(null);
    const draggedHarnessRef = useRef<HTMLElement | null>(null);
    const cleanupDragRef = useRef<(() => void) | null>(null);
    const dropTargetDateRef = useRef<Date | null>(null);
    const dropInsertAfterEventIdRef = useRef<string | null>(null); // Event ID to insert after (null = insert at start)
    const dropHandledRef = useRef<boolean>(false); // Prevent duplicate onReorder calls
    const edgeScrollTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(
      null,
    ); // Pending edge scroll (cancelled on drop)
    const [isCalendarReady, setIsCalendarReady] = React.useState(false);

    // Track event being saved - disables dragging and shows spinner until recalculation completes
    const [savingEventId, setSavingEventId] = React.useState<string | null>(
      null,
    );
    const skipNextEventsUpdateRef = useRef(false);
    // FLIP animation: store pre-recalculation position for smooth reorder animation
    const preRecalcPositionRef = useRef<{
      eventId: string;
      rect: DOMRect;
    } | null>(null);

    // Clear saving state when events prop updates from recalculation (not optimistic update)
    // Skip the first update (optimistic) and clear on the second (recalculation)
    React.useEffect(() => {
      if (savingEventId) {
        if (skipNextEventsUpdateRef.current) {
          // This is the optimistic update - capture position AFTER DOM updates
          // This is where the event appears at the DROP location
          skipNextEventsUpdateRef.current = false;

          // Wait for FullCalendar to render the event at its new position
          requestAnimationFrame(() => {
            const eventEl = document.querySelector(
              `[data-event-id="${savingEventId}"]`,
            ) as HTMLElement;
            if (eventEl) {
              preRecalcPositionRef.current = {
                eventId: savingEventId,
                rect: eventEl.getBoundingClientRect(),
              };
            }
          });
        } else {
          // This is the recalculation - clear saving state and trigger FLIP animation
          setSavingEventId(null);

          // FLIP animation: animate from drop position to final sorted position
          if (preRecalcPositionRef.current) {
            const { eventId, rect: oldRect } = preRecalcPositionRef.current;
            preRecalcPositionRef.current = null;

            // Use requestAnimationFrame to ensure DOM has updated
            requestAnimationFrame(() => {
              const eventEl = document.querySelector(
                `[data-event-id="${eventId}"]`,
              ) as HTMLElement;
              if (eventEl) {
                const newRect = eventEl.getBoundingClientRect();
                const deltaY = oldRect.top - newRect.top;

                // Only animate if position actually changed
                if (Math.abs(deltaY) > 5) {
                  // Elevate the event above others during animation
                  const harness = eventEl.closest(
                    '.fc-daygrid-event-harness',
                  ) as HTMLElement;
                  if (harness) {
                    harness.style.zIndex = '100';
                    harness.style.position = 'relative';
                  }

                  // Apply inverse transform (move to drop position)
                  eventEl.style.transform = `translateY(${deltaY}px)`;
                  eventEl.style.transition = 'none';

                  // Force reflow
                  void eventEl.offsetHeight;

                  // Animate to final sorted position (500ms to match AG Grid row animation)
                  eventEl.style.transition =
                    'transform 0.5s cubic-bezier(0.4, 0, 0.2, 1)';
                  eventEl.style.transform = '';

                  // Clean up after animation
                  const cleanup = () => {
                    eventEl.style.transition = '';
                    if (harness) {
                      harness.style.zIndex = '';
                      harness.style.position = '';
                    }
                    eventEl.removeEventListener('transitionend', cleanup);
                  };
                  eventEl.addEventListener('transitionend', cleanup);
                }
              }
            });
          }
        }
      }
    }, [events, savingEventId]);

    // Set initial title when calendar mounts or view changes
    React.useEffect(() => {
      if (onTitleChange && calendarRef.current) {
        // Small delay to ensure calendar is fully rendered
        setTimeout(() => {
          if (calendarRef.current) {
            const calendarApi = calendarRef.current.getApi();
            const title = calendarApi.view.title;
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

    // Pre-compute category colors map for O(1) lookup instead of O(n) per event
    const categoryColorMap = useMemo(() => {
      const context = { palette, backgroundColor };
      const colorMap = new Map<string, { color: string; textColor: string }>();

      categoriesForColor.forEach((cat) => {
        const color = getCategoryColor(cat, categoriesForColor, context);
        const textColor = isLightBackground(color) ? '#000000' : '#ffffff';
        colorMap.set(cat.id, { color, textColor });
      });

      return colorMap;
    }, [categoriesForColor, palette, backgroundColor]);

    // Cache for calendar events - keyed by event ID for O(1) lookup
    // This allows incremental updates instead of full recalculation
    const calendarEventsCacheRef = useRef<Map<string, CalendarEvent>>(
      new Map(),
    );
    const lastCategoryColorMapRef = useRef<typeof categoryColorMap | null>(
      null,
    );

    // Convert GridFlowEvents to FullCalendar events
    // Uses caching to avoid O(n) recalculation on every render
    const calendarEvents = useMemo((): CalendarEvent[] => {
      const cache = calendarEventsCacheRef.current;
      const defaultColor = palette.pal[0];
      const defaultTextColor = isLightBackground(defaultColor)
        ? '#000000'
        : '#ffffff';

      // Check if we need a full rebuild (category colors changed)
      const needsFullRebuild =
        lastCategoryColorMapRef.current !== categoryColorMap;
      if (needsFullRebuild) {
        cache.clear();
        lastCategoryColorMapRef.current = categoryColorMap;
      }

      // Track which IDs are still present (for cleanup)
      const currentIds = new Set<string>();

      // Build a map of event ID to event for quick lookup
      const eventsById = new Map<string, { event: FlowEvent; index: number }>();
      events.forEach((event, index) => {
        if ('header' in event && event.header === true) return;
        const flowEvent = event as FlowEvent;
        eventsById.set(flowEvent.id, { event: flowEvent, index });
      });

      // Process each event
      eventsById.forEach(
        ({ event: flowEvent, index: originalIndex }, eventId) => {
          currentIds.add(eventId);

          // Check if we can use cached version
          // CRITICAL: Must check ALL properties that affect the CalendarEvent output
          const cached = cache.get(eventId);
          const isSelected = eventId === selectedFlowEvent?.id;
          const wasSelected = cached?.borderColor === '#fbbf24';

          const needsUpdate =
            !cached ||
            needsFullRebuild ||
            // Core event properties
            cached.order !== originalIndex ||
            cached.start.getTime() !==
              new Date(flowEvent.payOn).setHours(12, 0, 0, 0) ||
            cached.extendedProps.amount !==
              ((flowEvent.txTotal ?? 0) > 0 && flowEvent.remAmt === 0
                ? Math.abs(flowEvent.amt)
                : Math.abs(flowEvent.remAmt)) ||
            cached.extendedProps.isPaid !==
              (flowEvent.sts === FlowEventStatus.Paid) ||
            // Display properties
            cached.extendedProps.originalEvent.displayName !==
              flowEvent.displayName ||
            // Category properties (affects color and isIncome)
            cached.extendedProps.originalEvent.item?.category?.id !==
              flowEvent.item?.category?.id ||
            cached.extendedProps.originalEvent.item?.category?.typ !==
              flowEvent.item?.category?.typ ||
            cached.extendedProps.categoryName !==
              flowEvent.item?.category?.nm ||
            // Account properties
            cached.extendedProps.accountName !== flowEvent.item?.account?.nm ||
            // Period properties
            cached.extendedProps.originalEvent.periodStart !==
              flowEvent.periodStart ||
            cached.extendedProps.originalEvent.periodEnd !==
              flowEvent.periodEnd ||
            // Selection state (affects border color)
            isSelected !== wasSelected ||
            // Original index changed (need new object for immutability)
            cached.extendedProps.originalIndex !== originalIndex;

          if (!needsUpdate && cached) {
            return;
          }

          // Build new calendar event
          const isIncome = flowEvent.item?.category?.typ === 'I';
          // Calendar shows the remaining-projection amount: the portion of
          // this event that the running balance still has to absorb. For
          // tracking events with transactions, this is `budget − Σ|tx|`
          // (zero if over-budget); for everything else it equals the
          // budgeted amount.
          const covered =
            (flowEvent.txTotal ?? 0) > 0 && flowEvent.remAmt === 0;
          const amount = covered
            ? Math.abs(flowEvent.amt)
            : Math.abs(flowEvent.remAmt);
          const categoryId = flowEvent.item?.category?.id;
          const colorData = categoryId
            ? categoryColorMap.get(categoryId)
            : null;
          const color = colorData?.color ?? defaultColor;
          const textColor = colorData?.textColor ?? defaultTextColor;
          const borderColor =
            flowEvent.id === selectedFlowEvent?.id ? '#fbbf24' : color;
          const payOn = DateUtils.toDateAtNoon(flowEvent.payOn);

          let periodDays: number | undefined;
          if (flowEvent.periodStart && flowEvent.periodEnd) {
            const startDate = DateUtils.toDateAtNoon(
              new Date(flowEvent.periodStart),
            );
            const endDate = DateUtils.toDateAtNoon(
              new Date(flowEvent.periodEnd),
            );
            periodDays =
              Math.round(
                (endDate.getTime() - startDate.getTime()) /
                  (1000 * 60 * 60 * 24),
              ) + 1;
          }

          const calEvent: CalendarEvent = {
            id: flowEvent.id,
            title: `${NumberUtils.formatCurrency(flowEvent.remAmt, currency)} - ${flowEvent.displayName}`,
            start: payOn,
            allDay: true,
            color: color,
            borderColor: borderColor,
            textColor: textColor,
            order: originalIndex, // Use array position from FlowEventCalculator (the single source of truth for sorting)
            extendedProps: {
              originalEvent: flowEvent,
              originalIndex: originalIndex,
              amount: amount,
              strikeAmount: covered,
              isIncome: isIncome,
              isPaid: flowEvent.sts === FlowEventStatus.Paid,
              categoryName: flowEvent.item?.category?.nm,
              accountName: flowEvent.item?.account?.nm,
              periodDays,
            },
          };

          cache.set(eventId, calEvent);
        },
      );

      // Remove stale entries from cache
      for (const cachedId of cache.keys()) {
        if (!currentIds.has(cachedId)) {
          cache.delete(cachedId);
        }
      }

      // Build result array in correct order - use eventsById iteration order (which matches events array order)
      // This is critical because cache.values() returns values in insertion order, which may not match
      // the current events array order after drag-and-drop reordering
      const calEvents: CalendarEvent[] = [];
      eventsById.forEach((_, eventId) => {
        const calEvent = cache.get(eventId);
        if (calEvent) {
          calEvents.push(calEvent);
        }
      });

      return calEvents;
    }, [events, currency, selectedFlowEvent, categoryColorMap, palette]);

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
          .originalEvent as FlowEvent;
        onSelect(originalEvent);

        // Check if this is a double-click
        const lastClick = (window as any).__lastCalendarClick;
        const now = Date.now();

        if (
          lastClick &&
          lastClick.id === originalEvent.id &&
          now - lastClick.time < 500
        ) {
          onDoubleClick(originalEvent);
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
      const {
        isIncome,
        amount,
        strikeAmount,
        originalEvent,
        isPaid,
        periodDays,
      } = eventInfo.event.extendedProps;
      const formattedAmount = NumberUtils.formatCurrency(amount, currency);
      const { name, number } = parseItemName(originalEvent.displayName);
      const textColor = eventInfo.event.textColor || '#ffffff';
      const isSaving = eventInfo.event.id === savingEventId;
      const badgeText = formatBadgeText(number, periodDays);

      return (
        <>
          {isSaving && (
            <div className="fc-event-saving-overlay">
              <IonSpinner name="crescent" />
            </div>
          )}
          <div
            className="fc-event-content"
            style={{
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
                <div
                  className="fc-event-amount"
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    gap: '8px',
                  }}
                >
                  <span
                    style={
                      strikeAmount
                        ? { textDecoration: 'line-through' }
                        : undefined
                    }
                  >
                    {isIncome ? '+' : ''}
                    {formattedAmount}
                  </span>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '4px',
                      flexShrink: 0,
                    }}
                  >
                    <PositionBadge
                      text={badgeText}
                      style={
                        {
                          '--background': 'transparent',
                          '--color': textColor,
                          border: `1px solid ${textColor}`,
                        } as React.CSSProperties
                      }
                    />
                    {/* Paid checkmark - in top right corner */}
                    {isPaid && (
                      <Icon
                        ionIcon={checkmarkOutline}
                        size="1rem"
                        style={{ color: textColor, flexShrink: 0 }}
                      />
                    )}
                  </div>
                </div>
                <div className="fc-event-title">
                  <span>{name}</span>
                </div>
              </div>
            </div>
          </div>
        </>
      );
    };

    // Add data-event-id attribute to event elements for FLIP animation targeting
    const handleEventDidMount = useCallback(
      (info: { event: { id: string }; el: HTMLElement }) => {
        info.el.setAttribute('data-event-id', info.event.id);
      },
      [],
    );

    // Handle date navigation
    const handleDatesSet = useCallback(() => {
      // Extract and emit the calendar title
      if (onTitleChange && calendarRef.current) {
        const calendarApi = calendarRef.current.getApi();
        const title = calendarApi.view.title;
        onTitleChange(title);
      }
    }, [onTitleChange]);

    // Handle drag start - store the dragged event and track mouse position
    const handleEventDragStart = useCallback((info: any) => {
      // Clean up any existing drag state first (in case of rapid drags)
      if (cleanupDragRef.current) {
        cleanupDragRef.current();
        cleanupDragRef.current = null;
      }

      const originalEvent = info.event.extendedProps.originalEvent as FlowEvent;
      draggedEventRef.current = originalEvent;
      dropHandledRef.current = false; // Reset for new drag operation

      const draggedElement = info.el as HTMLElement;
      const draggedHeight = draggedElement.offsetHeight;
      const draggedWidth = draggedElement.offsetWidth;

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
        draggedHarness.dataset.originalMarginBottom =
          computedStyle.marginBottom;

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
      const EDGE_SCROLL_OVERLAP_PERCENT = 0.33; // 33% of event must be past edge to trigger scroll
      const EDGE_SCROLL_DELAY = 800; // ms delay before allowing another page
      let lastEdgeScrollTime = 0;

      // Add global mouse move listener to track position and animate events
      const handleMouseMove = (e: MouseEvent) => {
        // Early exit if not dragging
        if (!isDragging) return;

        // Edge scroll detection - trigger calendar navigation when near screen edges
        const calendarEl = document.querySelector(
          '.planner-calendar',
        ) as HTMLElement | null;
        if (calendarEl) {
          const calendarRect = calendarEl.getBoundingClientRect();
          const now = Date.now();

          // Check if 33% of the event is past the left or right edge of calendar
          // Find the mirror element (the visual representation being dragged)
          const mirrorEl = document.querySelector(
            '.fc-event-mirror',
          ) as HTMLElement | null;
          let nearLeftEdge = false;
          let nearRightEdge = false;

          // Use the stored draggedWidth for consistent threshold calculation
          const overlapThreshold = draggedWidth * EDGE_SCROLL_OVERLAP_PERCENT;

          if (mirrorEl) {
            const mirrorRect = mirrorEl.getBoundingClientRect();

            // Calculate how much of the event is past each edge
            const pastLeftEdge = calendarRect.left - mirrorRect.left;
            const pastRightEdge = mirrorRect.right - calendarRect.right;

            nearLeftEdge = pastLeftEdge > overlapThreshold;
            nearRightEdge = pastRightEdge > overlapThreshold;
          } else {
            // Fallback: estimate event position from cursor (cursor is roughly centered on event)
            const estimatedEventLeft = e.clientX - draggedWidth / 2;
            const estimatedEventRight = e.clientX + draggedWidth / 2;

            const pastLeftEdge = calendarRect.left - estimatedEventLeft;
            const pastRightEdge = estimatedEventRight - calendarRect.right;

            nearLeftEdge = pastLeftEdge > overlapThreshold;
            nearRightEdge = pastRightEdge > overlapThreshold;
          }

          // Schedule page after delay (cancelled if user drops before timeout)
          if (
            (nearLeftEdge || nearRightEdge) &&
            !edgeScrollTimeoutRef.current &&
            now - lastEdgeScrollTime > EDGE_SCROLL_DELAY
          ) {
            const direction = nearLeftEdge ? 'left' : 'right';

            edgeScrollTimeoutRef.current = setTimeout(() => {
              edgeScrollTimeoutRef.current = null;

              // Don't page if drag has ended
              if (!isDragging) return;

              lastEdgeScrollTime = Date.now();

              if (direction === 'left' && calendarRef.current) {
                calendarRef.current.getApi().prev();
                if (onTitleChange) {
                  onTitleChange(calendarRef.current.getApi().view.title);
                }
              } else if (direction === 'right' && calendarRef.current) {
                calendarRef.current.getApi().next();
                if (onTitleChange) {
                  onTitleChange(calendarRef.current.getApi().view.title);
                }
              }
            }, 300); // Short delay to allow dropping before page
          } else if (
            !nearLeftEdge &&
            !nearRightEdge &&
            edgeScrollTimeoutRef.current
          ) {
            // Cancel pending page if moved away from edge
            clearTimeout(edgeScrollTimeoutRef.current);
            edgeScrollTimeoutRef.current = null;
          }
        }

        // Find drop target using cursor position (elementsFromPoint)
        // NOTE: We previously used FullCalendar's .fc-highlight element, but it becomes
        // stale after programmatic scroll (prev/next API calls) during drag. FullCalendar
        // doesn't update its internal drag tracking after API-triggered view changes.
        // Using elementsFromPoint is more reliable as it always reflects actual cursor position.
        const elementsUnderCursor = document.elementsFromPoint(
          e.clientX,
          e.clientY,
        );
        const dayCell = elementsUnderCursor.find((el) =>
          el.classList.contains('fc-daygrid-day'),
        ) as HTMLElement | undefined;
        const popoverBody = elementsUnderCursor.find((el) =>
          el.classList.contains('fc-popover-body'),
        ) as HTMLElement | undefined;
        const dropContainer: HTMLElement | null =
          popoverBody || dayCell || null;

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

            dropTargetDateRef.current = newTargetDate;
          }

          if (harnesses.length === 0) {
            // Empty day - insert at start
            dropInsertAfterEventIdRef.current = null;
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
                  firstHarness.dataset.originalMarginTop =
                    computedStyle.marginTop;
                  const currentMargin =
                    parseFloat(firstHarness.dataset.originalMarginTop) || 0;
                  const newMargin = currentMargin + gapSize;
                  firstHarness.style.setProperty(
                    'margin-top',
                    `${newMargin}px`,
                    'important',
                  );
                  firstHarness.classList.add('fc-event-shift-down');
                }
              } else if (insertIndex === harnesses.length) {
                // Inserting at the end - add margin-bottom to the last event
                const lastIndex = harnesses.length - 1;
                const lastHarness = harnesses[lastIndex];
                const computedStyle = window.getComputedStyle(lastHarness);
                lastHarness.dataset.originalMarginBottom =
                  computedStyle.marginBottom;
                const currentMargin =
                  parseFloat(lastHarness.dataset.originalMarginBottom) || 0;
                const newMargin = currentMargin + gapSize;
                lastHarness.style.setProperty(
                  'margin-bottom',
                  `${newMargin}px`,
                  'important',
                );
                lastHarness.classList.add('fc-event-shift-down');
              } else {
                // Inserting in the middle - add margin-bottom to the event before the insertion point
                const eventBeforeIndex = insertIndex - 1;
                const eventBefore = harnesses[eventBeforeIndex];
                const computedStyle = window.getComputedStyle(eventBefore);
                eventBefore.dataset.originalMarginBottom =
                  computedStyle.marginBottom;
                const currentMargin =
                  parseFloat(eventBefore.dataset.originalMarginBottom) || 0;
                const newMargin = currentMargin + gapSize;
                eventBefore.style.setProperty(
                  'margin-bottom',
                  `${newMargin}px`,
                  'important',
                );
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

        // Cancel any pending edge scroll (prevents page after drop)
        if (edgeScrollTimeoutRef.current) {
          clearTimeout(edgeScrollTimeoutRef.current);
          edgeScrollTimeoutRef.current = null;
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
            requestAnimationFrame(() => {
              harness.style.removeProperty('transition');
            });
          });
      };

      cleanupDragRef.current = cleanup;
    }, []);

    // Restore the collapsed harness to its original state
    // Must be called BEFORE flushSync to prevent visual flash
    const restoreCollapsedHarness = useCallback(() => {
      const harness = draggedHarnessRef.current;
      if (harness) {
        // Remove all inline styles - let FullCalendar handle sizing
        harness.style.removeProperty('height');
        harness.style.removeProperty('margin-top');
        harness.style.removeProperty('margin-bottom');
        harness.style.removeProperty('overflow');
        // Clean up data attributes
        delete harness.dataset.originalHeight;
        delete harness.dataset.originalMarginTop;
        delete harness.dataset.originalMarginBottom;
        draggedHarnessRef.current = null;
      }
    }, []);

    // Shared reorder logic - used by both eventDrop and eventDragStop
    // Optimistic updates now happen at service level via flowEvents$ BehaviorSubject
    const performReorder = useCallback(
      (
        originalEvent: FlowEvent,
        targetDate: Date,
        insertAfterEventId: string | null,
      ) => {
        // Clean up gap margins and drop highlights
        if (cleanupDragRef.current) {
          cleanupDragRef.current();
          cleanupDragRef.current = null;
        }

        // Restore the collapsed harness before triggering reorder
        restoreCollapsedHarness();

        // Clean up refs
        draggedEventRef.current = null;
        dropTargetDateRef.current = null;
        dropInsertAfterEventIdRef.current = null;

        // Call onReorder - optimistic update happens at service level
        // before the API call, triggering immediate re-render
        if (onReorder) {
          onReorder(originalEvent.id, targetDate, insertAfterEventId);

          // Disable dragging until recalculation completes
          // Skip the next events update (optimistic) - wait for recalculation
          skipNextEventsUpdateRef.current = true;
          setSavingEventId(originalEvent.id);
        }
      },
      [onReorder, restoreCollapsedHarness],
    );

    // Handle event drop - reorder the event
    // NOT async - performReorder handles optimistic updates synchronously
    const handleEventDrop = useCallback(
      (info: EventDropArg) => {
        // Check if drag was already handled by handleEventDragStop (for same-date drags)
        if (dropHandledRef.current) {
          return;
        }

        dropHandledRef.current = true;

        if (!onReorder) return;

        const originalEvent = info.event.extendedProps
          .originalEvent as FlowEvent;
        if (!originalEvent) return;

        const fcDate = info.event.start
          ? DateUtils.toDateAtNoon(info.event.start)
          : null;
        const trackedDate = dropTargetDateRef.current;

        // Use our tracked date (from elementsFromPoint) instead of FullCalendar's date
        // FullCalendar's internal tracking becomes stale after API-triggered scroll (prev/next)
        const targetDate = trackedDate || fcDate;
        if (!targetDate) return;

        // Use our tracked insertAfterEventId - it's tracked using elementsFromPoint
        // so it's consistent with trackedDate even after API scroll
        let insertAfterEventId = dropInsertAfterEventIdRef.current;

        // Validate insertAfterEventId is on the target date
        const eventsOnTargetDate = calendarEvents
          .filter((e) => {
            const eventDate = DateUtils.toDateAtNoon(e.start);
            return (
              eventDate.getTime() === targetDate.getTime() &&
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
          }
        }

        // Call synchronously - optimistic update happens immediately
        // flushSync in onReorder ensures React renders before this returns,
        // so FullCalendar will see the updated events. No need for info.revert().
        performReorder(originalEvent, targetDate, insertAfterEventId);
      },
      [onReorder, calendarEvents, performReorder],
    );

    // Handle drag stop - cleanup and handle same-date reordering
    // NOT async - performReorder handles optimistic updates synchronously
    const handleEventDragStop = useCallback(
      (info: any) => {
        // Check if this was a same-date drag (eventDrop won't fire for these)
        const originalEvent = info.event.extendedProps
          .originalEvent as FlowEvent;
        const originalDate = DateUtils.toDateAtNoon(originalEvent.payOn);
        const trackedDate = dropTargetDateRef.current;

        if (trackedDate && originalDate.getTime() === trackedDate.getTime()) {
          // Same-date drag - mark as handled to prevent eventDrop from also firing
          dropHandledRef.current = true;

          const insertAfterEventId = dropInsertAfterEventIdRef.current;

          if (onReorder) {
            // Call synchronously - optimistic update happens immediately
            performReorder(originalEvent, trackedDate, insertAfterEventId);
          }
        } else if (
          trackedDate &&
          originalDate.getTime() !== trackedDate.getTime()
        ) {
          // Cross-date drag - let eventDrop handle it (uses our tracked date, not FullCalendar's)
          // Don't set dropHandledRef.current = true, so eventDrop will fire
        }

        draggedEventRef.current = null;

        // Clean up if not already done (e.g., if drag was cancelled)
        if (cleanupDragRef.current) {
          cleanupDragRef.current();
          cleanupDragRef.current = null;
        }

        // Always restore harness if it wasn't restored by performReorder
        // This handles cases where user drops outside calendar (handleEventDrop won't fire)
        restoreCollapsedHarness();
      },
      [onReorder, performReorder, restoreCollapsedHarness],
    );

    // Handle more link click - use default popover behavior
    const handleMoreLinkClick = useCallback(() => {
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
          eventOrder="order" // Sort by originalIndex (array position from FlowEventCalculator)
          eventOrderStrict={true} // Strictly follow eventOrder (don't reorder for compactness)
          eventClick={handleEventClick}
          eventContent={renderEventContent}
          eventDidMount={handleEventDidMount}
          datesSet={handleDatesSet}
          editable={!!onReorder && !savingEventId}
          eventDurationEditable={false}
          droppable={!!onReorder && !savingEventId}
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
